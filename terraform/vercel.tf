# Frontend Project
resource "vercel_project" "sra_frontend" {
  name      = var.frontend_project_name
  framework = "nextjs"

  git_repository = {
    type = "github"
    repo = var.github_repo
  }

  root_directory   = "frontend"
  build_command    = "pnpm run build"
  output_directory = ".next"
  install_command  = "pnpm install"

  # Note: Environment variables are managed directly in Vercel dashboard
  # to avoid storing secrets in Terraform state
}

# Backend Project
resource "vercel_project" "sra_backend" {
  name = var.backend_project_name

  git_repository = {
    type = "github"
    repo = var.github_repo
  }

  root_directory  = "backend"
  framework       = null
  build_command   = "pnpm run build"
  install_command = "pnpm install"

  # Note: Environment variables are managed directly in Vercel dashboard
  # to avoid storing secrets in Terraform state
}
