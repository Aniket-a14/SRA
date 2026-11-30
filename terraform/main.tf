terraform {
  required_version = ">= 1.0"

  required_providers {
    vercel = {
      source  = "vercel/vercel"
      version = "~> 1.0"
    }
  }

  # Remote encrypted state (configure via `terraform init -backend-config=backend-remote.hcl`).
  # Avoid committing or relying on local terraform.tfstate across team machines.
  backend "s3" {
    encrypt = true
  }
}

provider "vercel" {
  api_token = var.vercel_api_token
}
