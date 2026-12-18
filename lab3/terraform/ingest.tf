# Приймання даних (лабораторна 3, завдання 2):
#   емулятор --POST--> API Gateway (HTTP API) --> Lambda-приймач --> черга SQS

# --- Ключ доступу ---
# Якщо var.api_key не задано, генеруємо випадковий. Ні в коді, ні в репозиторії ключа немає:
# він лежить у стані Terraform (тому tfstate не комітять) і доступний командою
#   terraform output -raw api_key
resource "random_password" "api_key" {
  length  = 32
  special = false
}

locals {
  api_key = var.api_key != "" ? var.api_key : random_password.api_key.result
}

# --- Черга ---
resource "aws_sqs_queue" "measurements" {
  name = "${var.project}-measurements"

  # Скільки черга ховає повідомлення від інших споживачів, поки функція його обробляє.
  # Правило: не менше ніж у 6 разів більше за таймаут функції-обробника (завдання 3).
  visibility_timeout_seconds = 60

  message_retention_seconds = 345600 # 4 доби: стільки повідомлення чекає обробки
  sqs_managed_sse_enabled   = true   # шифрування даних у черзі
}

# --- Функція-приймач ---
data "archive_file" "ingest" {
  type        = "zip"
  source_dir  = "${path.module}/../functions/ingest"
  excludes    = ["ingest.test.mjs"] # тести в пакет не потрапляють
  output_path = "${path.module}/.build/ingest.zip"
}

# Групу журналу створюємо самі, щоб задати строк зберігання (інакше Lambda створить її з вічним зберіганням)
resource "aws_cloudwatch_log_group" "ingest" {
  name              = "/aws/lambda/${var.project}-ingest"
  retention_in_days = 7
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "ingest" {
  name               = "${var.project}-ingest"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

# Записувати журнали в CloudWatch
resource "aws_iam_role_policy_attachment" "ingest_logs" {
  role       = aws_iam_role.ingest.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Принцип найменших привілеїв: приймач може лише ДОДАВАТИ повідомлення в одну конкретну чергу
data "aws_iam_policy_document" "ingest_send" {
  statement {
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.measurements.arn]
  }
}

resource "aws_iam_role_policy" "ingest_send" {
  name   = "send-to-measurements-queue"
  role   = aws_iam_role.ingest.id
  policy = data.aws_iam_policy_document.ingest_send.json
}

resource "aws_lambda_function" "ingest" {
  function_name = "${var.project}-ingest"
  role          = aws_iam_role.ingest.arn

  runtime       = "nodejs22.x"
  handler       = "index.handler"
  architectures = ["arm64"] # дешевше за x86 за тієї самої продуктивності
  memory_size   = 256
  timeout       = 5

  filename         = data.archive_file.ingest.output_path
  source_code_hash = data.archive_file.ingest.output_base64sha256

  environment {
    variables = {
      QUEUE_URL = aws_sqs_queue.measurements.url
      API_KEY   = local.api_key
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.ingest,
    aws_iam_role_policy_attachment.ingest_logs,
  ]
}

# --- Публічний HTTP-шлюз ---
resource "aws_apigatewayv2_api" "ingest" {
  name          = "${var.project}-ingest"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_integration" "ingest" {
  api_id                 = aws_apigatewayv2_api.ingest.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.ingest.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "post_measurements" {
  api_id    = aws_apigatewayv2_api.ingest.id
  route_key = "POST /measurements"
  target    = "integrations/${aws_apigatewayv2_integration.ingest.id}"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.ingest.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_rate_limit  = var.throttle_rate
    throttling_burst_limit = var.throttle_burst
  }
}

# Дозвіл шлюзу викликати функцію
resource "aws_lambda_permission" "apigw_invoke" {
  statement_id  = "AllowHttpApiInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.ingest.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.ingest.execution_arn}/*/*"
}
