terraform {
  # 1.1 or later: from 1.1 the pg backend makes states.name UNIQUE itself. Terraform 1.0 relied on
  # the states_by_name index for that, which skip_index_creation below no longer creates.
  required_version = ">= 1.1"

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
    # The backend's own `name text UNIQUE` column already gives states_name_key; its extra
    # states_by_name index was an exact duplicate (Linear ANI-10) and is dropped by a migration.
    # This stops `terraform init` from creating it again.
    skip_index_creation = true
  }
}

provider "vercel" {
  api_token = var.vercel_api_token
  team      = var.vercel_team_id != "" ? var.vercel_team_id : null
}
