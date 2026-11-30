terraform {
  required_version = ">= 1.0"

  required_providers {
    vercel = {
      source  = "vercel/vercel"
      version = "~> 1.0"
    }
  }

  # Free remote state in existing Supabase PostgreSQL (no paid S3/R2 bucket needed).
  # Pass connection string at init time:
  #   terraform init -backend-config=backend-remote.hcl
  # For offline validation only: terraform init -backend=false && terraform validate
  backend "pg" {
    schema_name = "terraform_remote_state"
  }
}

provider "vercel" {
  api_token = var.vercel_api_token
  team      = var.vercel_team_id != "" ? var.vercel_team_id : null
}
