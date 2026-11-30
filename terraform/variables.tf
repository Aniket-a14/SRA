variable "vercel_api_token" {
  description = "Vercel API token for authentication"
  type        = string
  sensitive   = true
  default     = ""
}

variable "vercel_team_id" {
  description = "Vercel team/org ID owning the SRA projects"
  type        = string
  default     = "team_duh3KfxhHg6ubSwhygPFDGpV"
}

variable "frontend_project_name" {
  description = "Vercel project name for frontend"
  type        = string
  default     = "sra-frontend"
}

variable "backend_project_name" {
  description = "Vercel project name for backend"
  type        = string
  default     = "sra-backend"
}

variable "github_repo" {
  description = "GitHub repository for deployment"
  type        = string
  default     = "Aniket-a14/SRA"
}

variable "backend_url" {
  description = "Backend API URL"
  type        = string
  default     = "https://sra-backend-six.vercel.app"
}

variable "frontend_url" {
  description = "Frontend application URL"
  type        = string
  default     = "https://sra-xi.vercel.app"
}

variable "database_url" {
  description = "PostgreSQL connection string (Supabase)"
  type        = string
  sensitive   = true
  default     = ""
}

variable "direct_url" {
  description = "Direct PostgreSQL connection string"
  type        = string
  sensitive   = true
  default     = ""
}

variable "gemini_api_key" {
  description = "Google Gemini API key"
  type        = string
  sensitive   = true
  default     = ""
}

variable "openai_api_key" {
  description = "OpenAI API key"
  type        = string
  sensitive   = true
  default     = ""
}

variable "qstash_token" {
  description = "Upstash QStash token"
  type        = string
  sensitive   = true
  default     = ""
}

variable "jwt_secret" {
  description = "JWT secret for authentication"
  type        = string
  sensitive   = true
  default     = ""
}

variable "csrf_secret" {
  description = "CSRF secret for security"
  type        = string
  sensitive   = true
  default     = ""
}

variable "encryption_key" {
  description = "Encryption key for field-level encryption"
  type        = string
  sensitive   = true
  default     = ""
}

variable "backup_encryption_key" {
  description = "Backup encryption key"
  type        = string
  sensitive   = true
  default     = ""
}

variable "pdf_renderer_project_name" {
  description = "Vercel project name for the standalone Tectonic PDF renderer microservice"
  type        = string
  default     = "sra-pdf-renderer"
}

variable "worker_project_name" {
  description = "Optional dedicated Vercel project name for the QStash worker runtime"
  type        = string
  default     = "sra-worker"
}

variable "enable_dedicated_worker_project" {
  description = "Set true to provision a separate Vercel worker deployment (SERVICE_ROLE=worker)"
  type        = bool
  default     = false
}
