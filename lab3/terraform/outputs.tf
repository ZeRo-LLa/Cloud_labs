output "ingest_url" {
  description = "Публічна адреса приймача (сюди емулятор надсилає POST)"
  value       = "${aws_apigatewayv2_api.ingest.api_endpoint}/measurements"
}

output "api_key" {
  description = "Ключ доступу для заголовка x-api-key"
  value       = local.api_key
  sensitive   = true
}

output "queue_url" {
  description = "Адреса черги вимірювань"
  value       = aws_sqs_queue.measurements.url
}

output "queue_arn" {
  value = aws_sqs_queue.measurements.arn
}

output "ingest_function" {
  value = aws_lambda_function.ingest.function_name
}
