output "frontend_project_id" {
  description = "Vercel project ID for frontend"
  value       = vercel_project.sra_frontend.id
}

output "backend_project_id" {
  description = "Vercel project ID for backend"
  value       = vercel_project.sra_backend.id
}

output "pdf_renderer_project_id" {
  description = "Vercel project ID for standalone PDF renderer"
  value       = vercel_project.sra_pdf_renderer.id
}

output "worker_project_id" {
  description = "Vercel project ID for optional dedicated worker"
  value       = length(vercel_project.sra_worker) > 0 ? vercel_project.sra_worker[0].id : null
}

output "frontend_url" {
  description = "Frontend production URL"
  value       = var.frontend_url
}

output "backend_url" {
  description = "Backend production URL"
  value       = var.backend_url
}
