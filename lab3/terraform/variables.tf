variable "region" {
  description = "Регіон AWS"
  type        = string
  default     = "eu-north-1"
}

variable "project" {
  description = "Префікс імен усіх ресурсів лабораторної 3"
  type        = string
  default     = "iot-pipeline"
}

variable "api_key" {
  description = "Ключ доступу до приймача (заголовок x-api-key). Якщо порожній, Terraform згенерує випадковий."
  type        = string
  default     = ""
  sensitive   = true
}

variable "throttle_rate" {
  description = "Ліміт запитів на секунду для шлюзу (захист від випадкового шквалу і зайвих витрат)"
  type        = number
  default     = 300
}

variable "throttle_burst" {
  description = "Короткочасний сплеск запитів, який шлюз ще пропускає"
  type        = number
  default     = 600
}

variable "alert_email" {
  description = "Email для сповіщень бюджету. Якщо порожній, бюджет не створюється."
  type        = string
  default     = ""
}

variable "budget_limit" {
  description = "Місячний ліміт бюджету, USD"
  type        = number
  default     = 10
}
