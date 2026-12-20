variable "aws_region" {
  description = "AWS region"
  type        = string
  default     = "ap-south-1"
}

variable "bucket_name" {
  description = "S3 bucket name for frontend (must be globally unique)"
  type        = string
  default     = "expense-tracker-frontend-personal" # Change this to something unique
}

variable "user_id" {
  description = "User ID for expense tracking"
  type        = string
  default     = "user001" # Your personal user ID
}

variable "cognito_domain_prefix" {
  description = "Globally unique Cognito hosted login domain prefix"
  type        = string
  default     = "shri-expense-tracker-841611145026"
}

variable "todo_reward_per_day" {
  description = "Base reward amount used to calculate household todo rewards"
  type        = number
  default     = 300
}

variable "todo_override_pin" {
  description = "PIN used to override the 11 AM same-day todo cutoff"
  type        = string
  default     = "4146"
  sensitive   = true
}

variable "balanced_life_pin_parameter_name" {
  description = "SSM SecureString parameter name containing the Balanced Life six-digit password"
  type        = string
  default     = "/expense-tracker/balanced-life-pin"
}
