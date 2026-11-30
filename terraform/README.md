# SRA Infrastructure as Code (Terraform)

This directory contains Terraform configuration for managing SRA infrastructure on Vercel.

## Prerequisites

1. **Terraform** >= 1.0
   ```bash
   # Install Terraform
   # Windows (Chocolatey):
   choco install terraform

   # macOS (Homebrew):
   brew install terraform

   # Or download from: https://www.terraform.io/downloads
   ```

2. **Vercel API Token**
   - Get from: https://vercel.com/account/tokens
   - Scope: "Read and Write"
   - Expiration: No expiration (with 90-day rotation policy)

## Setup

### 1. Create Configuration File

```bash
# Copy example file
# Mac/Linux:
cp terraform.tfvars.example terraform.tfvars

# Windows (PowerShell):
Copy-Item terraform.tfvars.example -Destination terraform.tfvars
# OR Windows (CMD):
copy terraform.tfvars.example terraform.tfvars

# Edit with your values
# IMPORTANT: Never commit terraform.tfvars to git!
```

### 2. Fill in Required Values

Edit `terraform.tfvars` with your actual values:
- `vercel_api_token` - From Vercel dashboard
- `database_url` - From Supabase
- `gemini_api_key` - From Google AI Studio
- All other secrets from your `.env` files

## Usage

### Initialize Terraform

```bash
cd terraform
cp -n backend-remote.hcl.example backend-remote.hcl
terraform init -backend-config=backend-remote.hcl
```

This downloads the Vercel provider and connects to the encrypted remote state backend (see `backend-remote.hcl.example`). For offline syntax checks only, pass `-backend=false`.

### Plan Changes

```bash
# Preview what will be created/changed
terraform plan
```

### Apply Configuration

```bash
# Apply changes to create/update infrastructure
terraform apply

# Auto-approve (use with caution)
terraform apply -auto-approve
```

### View Current State

```bash
# Show current infrastructure
terraform show

# List all resources
terraform state list
```

### Destroy Infrastructure

```bash
# Remove all managed infrastructure
terraform destroy

# WARNING: This will delete your Vercel projects!
# Only use for testing or decommissioning
```

## File Structure

```
terraform/
├── main.tf                    # Provider and backend configuration
├── variables.tf               # Variable definitions
├── vercel.tf                  # Vercel project resources
├── outputs.tf                 # Output values
├── terraform.tfvars.example   # Example configuration
├── terraform.tfvars           # Your actual values (gitignored)
└── README.md                  # This file
```

## Security Best Practices

### 1. Never Commit Secrets

Ensure these files are in `.gitignore`:
- `terraform.tfvars`
- `backend-remote.hcl`
- `terraform.tfstate`
- `terraform.tfstate.backup`
- `.terraform/`

### 2. Use Environment Variables

Alternative to `terraform.tfvars`:
```bash
export TF_VAR_vercel_api_token="your-token"
export TF_VAR_database_url="your-db-url"
# ... etc

terraform apply
```

### 3. Remote State (Production — Free Tier Postgres)

SRA uses Terraform's built-in `backend "pg"` (`schema_name = "terraform_remote_state"`) backed by your existing Supabase Postgres database (`$0`, no S3/R2 bucket needed):

```hcl
# main.tf
terraform {
  backend "pg" {
    schema_name = "terraform_remote_state"
  }
}
```

Initialize using `DIRECT_URL` (port 5432 session mode, not transaction pooler 6543):
```bash
terraform init -backend-config="conn_str=$DIRECT_URL"
```

Or copy `backend-remote.hcl.example` to gitignored `backend-remote.hcl` and run:
```bash
terraform init -backend-config=backend-remote.hcl
```

## Workflow

### Initial Setup (One-time)

```bash
# 1. Initialize
terraform init

# 2. Import existing Vercel projects (if any)
terraform import vercel_project.sra_frontend <project-id>
terraform import vercel_project.sra_backend <project-id>

# 3. Plan and apply
terraform plan
terraform apply
```

### Regular Updates

```bash
# 1. Update configuration files
# 2. Plan changes
terraform plan -out=tfplan

# 3. Review plan
# 4. Apply if looks good
terraform apply tfplan
```

### Disaster Recovery

```bash
# 1. Ensure terraform.tfvars has all secrets
# 2. Initialize Terraform
terraform init

# 3. Recreate infrastructure
terraform apply
```

## Troubleshooting

### "Error: Unable to find api_token"

**Cause:** Missing `api_token` in provider configuration or empty `vercel_api_token` variable.

**Solution:**

1. Check that `terraform.tfvars` has the correct token values.
2. Ensure `main.tf` links the variable:
   ```hcl
   provider "vercel" {
     api_token = var.vercel_api_token
   }
   ```

### "Error: Project already exists"

**Cause:** Trying to create a project that already exists

**Solution:**
```bash
# Import existing project
terraform import vercel_project.sra_frontend <project-id>
```

### "Error: Unauthorized"

**Cause:** Invalid or expired Vercel token

**Solution:**
1. Generate new token at vercel.com/account/tokens
2. Update `terraform.tfvars` or environment variable

## Maintenance

### Token Rotation (Every 90 Days)

1. Generate new Vercel API token
2. Update `terraform.tfvars` or environment variable
3. Test with `terraform plan`
4. Document rotation in `OPERATIONS.md`

### 2. Initialize Encrypted Remote State

Copy `backend-remote.hcl.example` (never commit secrets or real buckets if private) and initialize remote locking:

```bash
cp backend-remote.hcl.example backend-remote.hcl
terraform init -backend-config=backend-remote.hcl
```

If migrating from an older local `terraform.tfstate`:

```bash
terraform init -migrate-state -backend-config=backend-remote.hcl
```

### State Backup

```bash
# Backup current state
# Bash/Mac/Linux
cp terraform.tfstate terraform.tfstate.backup-$(date +%Y%m%d)

# Windows (PowerShell)
Copy-Item terraform.tfstate -Destination ("terraform.tfstate.backup-" + (Get-Date -Format "yyyyMMdd"))

# Store securely (encrypted)
```

## Resources

- [Terraform Vercel Provider](https://registry.terraform.io/providers/vercel/vercel/latest/docs)
- [Terraform Documentation](https://www.terraform.io/docs)
- [Vercel API Documentation](https://vercel.com/docs/rest-api)

## Support

For issues or questions:
- Check [OPERATIONS.md](../docs/operations/OPERATIONS.md) for operational procedures
- Review [ARCHITECTURE.md](../ARCHITECTURE.md) for infrastructure design
- Contact: aniketsahaworkspace@gmail.com
