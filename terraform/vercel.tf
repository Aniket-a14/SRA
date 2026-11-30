# Frontend Project
resource "vercel_project" "sra_frontend" {
  name      = var.frontend_project_name
  framework = "nextjs"

  git_repository = {
    type = "github"
    repo = var.github_repo
  }

  root_directory   = "frontend"
  build_command    = "pnpm --filter frontend build"
  output_directory = ".next"

  oidc_token_config = {
    enabled = true
  }
  protection_bypass_for_automation = true

  # Vercel API returns "all_except_custom_domains", which provider v1.14.1 does not model yet.
  lifecycle {
    ignore_changes = [vercel_authentication]
  }

  # Note: Environment variables are managed directly in Vercel dashboard
  # to avoid storing secrets in Terraform state
}

# Backend API / Combined Control-Plane Project (set SERVICE_ROLE=api when dedicated worker enabled)
resource "vercel_project" "sra_backend" {
  name      = var.backend_project_name
  framework = "express"

  git_repository = {
    type = "github"
    repo = var.github_repo
  }

  root_directory   = null
  build_command    = "pnpm --filter backend build"
  output_directory = "backend"

  oidc_token_config = {
    enabled = true
  }
  protection_bypass_for_automation = true

  # Vercel API returns "all_except_custom_domains", which provider v1.14.1 does not model yet.
  lifecycle {
    ignore_changes = [vercel_authentication]
  }
}

# Standalone PDF Renderer Project (Vercel Hobby compatible; no DB credentials)
resource "vercel_project" "sra_pdf_renderer" {
  name      = var.pdf_renderer_project_name
  framework = "express"

  git_repository = {
    type = "github"
    repo = var.github_repo
  }

  root_directory  = "services/pdf-renderer"
  build_command   = "pnpm run build"
  install_command = "pnpm install"

  oidc_token_config = {
    enabled = true
  }
  # Must allow service-to-service PDF rendering calls without interactive SSO blocking.
  vercel_authentication = {
    deployment_type = "none"
  }
}

# Optional dedicated Vercel worker deployment for QStash callbacks (SERVICE_ROLE=worker)
resource "vercel_project" "sra_worker" {
  count = var.enable_dedicated_worker_project ? 1 : 0
  name  = var.worker_project_name

  git_repository = {
    type = "github"
    repo = var.github_repo
  }

  root_directory  = "backend"
  framework       = null
  build_command   = "pnpm run build"
  install_command = "pnpm install"
}
