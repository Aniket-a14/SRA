import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Environment schema. Split into three tiers:
 *  - Always required: the app cannot start or stay secure without these.
 *  - Conditionally required (production/real-queue): validated in a post-parse pass
 *    so local dev (email/password auth, MOCK_QSTASH) isn't forced to set prod-only secrets.
 *  - Optional: tuning/feature flags — presence is not enforced.
 *
 * The previous schema validated ENCRYPTION_SALT but NOT ENCRYPTION_KEY (the actual master
 * secret dataEncryption.js uses to encrypt every user's BYOK provider keys), nor the QStash
 * signing keys the worker needs to verify callbacks — so the app booted "validated" and then
 * failed at runtime. Those are now covered.
 */
const envSchema = z.object({
    // Server
    PORT: z.string().default('3000'),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    FRONTEND_URL: z.string().url().transform(val => val.replace(/\/$/, '')).optional(),
    BACKEND_URL: z.string().url().transform(val => val.replace(/\/$/, '')).optional(),
    ALLOWED_ORIGINS: z.string().optional(),

    // Database
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    DIRECT_URL: z.string().optional(),

    // All generation-side LLM calls run on caller-supplied BYOK keys (see providerKeyService).
    // Embeddings use the hybrid multi-tier router (Cloudflare Workers AI / Cloud Run or VPC TEI / Voyage / OpenAI).
    EMBEDDINGS_DISABLED: z.enum(['true', 'false']).optional().default('false'),
    EMBEDDING_TIER_ORDER: z.string().optional(),
    EMBEDDING_DIMENSIONS: z.string().optional(),
    EMBEDDING_SKIP_SEMANTIC_CACHE_ON_OVERFLOW: z.enum(['true', 'false']).optional().default('true'),
    CLOUDFLARE_ACCOUNT_ID: z.string().min(1).optional(),
    CLOUDFLARE_AI_API_TOKEN: z.string().min(1).optional(),
    CLOUDFLARE_EMBEDDING_MODEL: z.string().optional(),
    CLOUDFLARE_DAILY_FREE_TOKENS: z.string().optional(),
    CLOUDFLARE_ALLOW_PAID_OVERAGE: z.enum(['true', 'false']).optional().default('false'),
    HF_EMBEDDING_API_KEY: z.string().min(1).optional(),
    HF_EMBEDDING_MODEL: z.string().optional(),
    ENTERPRISE_PRIVATE_TEI_URL: z.string().min(1).optional(),
    ENTERPRISE_PRIVATE_TEI_API_KEY: z.string().min(1).optional(),
    TEI_EMBEDDING_MODEL: z.string().optional(),
    OPENAI_EMBEDDING_API_KEY: z.string().min(1).optional(),
    OPENAI_EMBEDDING_MODEL: z.string().optional(),
    VOYAGE_EMBEDDING_API_KEY: z.string().min(1).optional(),
    VOYAGE_EMBEDDING_MODEL: z.string().optional(),
    JINA_EMBEDDING_API_KEY: z.string().min(1).optional(),
    JINA_EMBEDDING_MODEL: z.string().optional(),
    ALLOW_INTERNAL_EMBEDDING_URLS: z.enum(['true', 'false']).optional().default('false'),
    ALLOW_PRIVATE_NETWORK_TEI_URLS: z.enum(['true', 'false']).optional().default('false'),

    // Auth / crypto — all master secrets that MUST be present and non-trivial
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters for HS256 signing'),
    COOKIE_SECRET: z.string().min(16, 'COOKIE_SECRET must be at least 16 characters'),
    ENCRYPTION_KEY: z.string().min(16, 'ENCRYPTION_KEY must be at least 16 characters (master secret for BYOK provider-key encryption)'),
    ENCRYPTION_SALT: z.string().min(1, 'ENCRYPTION_SALT is required'),

    // Queue / worker (Upstash QStash — enforced in production when MOCK_QSTASH !== 'true')
    QSTASH_TOKEN: z.string().min(1).optional(),
    QSTASH_CURRENT_SIGNING_KEY: z.string().optional(),
    QSTASH_NEXT_SIGNING_KEY: z.string().optional(),
    // Declared because the QStash SDK reads them whether we mention them or not, and between
    // them they decide which region a publish is authenticated against. QStash has no global
    // router: unset means eu-central-1, so a us-east-1 account must set QSTASH_URL to
    // https://qstash-us-east-1.upstash.io or every publish is rejected as a wrong-region
    // lookup. An undeclared variable that can redirect the queue is a variable nobody thinks
    // to check when the queue stops working.
    QSTASH_URL: z.string().optional(),
    QSTASH_REGION: z.string().optional(),

    // OAuth (optional per-provider; completeness enforced below if partially set)
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    GOOGLE_REDIRECT_URI: z.string().optional(),
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    GITHUB_CALLBACK_URL: z.string().optional(),

    // Backups (only exercised by the backup CLI/service)
    BACKUP_ENCRYPTION_SALT: z.string().min(1).optional(),
    BACKUP_ENCRYPTION_KEY: z.string().optional(),

    // Optional tuning / flags
    REDIS_URL: z.string().optional(),
    LOG_LEVEL: z.string().optional(),
    // Model ids are configuration, never code (see config/models.js). They are declared
    // optional here so a deployment that only uses one provider isn't forced to name the
    // others; each is required at the point of use, with an error naming the variable.
    GEMINI_MODEL_NAME: z.string().optional(),
    GEMINI_UTILITY_MODEL_NAME: z.string().optional(),
    GEMINI_EMBEDDING_MODEL: z.string().optional(),
    GEMINI_EMBEDDING_DIMENSIONS: z.string().optional(),
    OPENAI_MODEL_NAME: z.string().optional(),
    CLAUDE_MODEL_NAME: z.string().optional(),
    GROK_MODEL_NAME: z.string().optional(),
    GROQ_MODEL_NAME: z.string().optional(),
    MOCK_AI: z.string().optional(),
    MOCK_QSTASH: z.string().optional(),

    // Microservice split, queue driver, remote PDF renderer, transactional outbox & zero-cost OTel
    SERVICE_ROLE: z.enum(['all', 'api', 'worker', 'relay']).default('all'),
    QUEUE_DRIVER: z.enum(['qstash', 'postgres', 'local']).optional(),
    DB_POOL_MAX: z.string().optional(),
    PDF_WORKER_URL: z.string().url().optional(),
    PDF_WORKER_SECRET: z.string().optional(),
    PDF_WORKER_BYPASS_SECRET: z.string().optional(),
    PDF_ALLOW_LOCAL_FALLBACK: z.string().optional(),
    OUTBOX_AUTHORITATIVE: z.string().optional(),
    OUTBOX_RELAY_ENABLED: z.string().optional(),
    OUTBOX_POLL_INTERVAL_MS: z.string().optional(),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
    OTEL_EXPORTER_OTLP_HEADERS: z.string().optional(),
});

/**
 * Production-only requirements that would be noise to enforce in local dev.
 * Returns an array of human-readable error strings (empty = all good).
 */
const checkConditional = (env) => {
    const errors = [];
    const prod = env.NODE_ENV === 'production';
    const queueDriver = env.QUEUE_DRIVER || (env.MOCK_QSTASH === 'true' ? 'local' : 'qstash');
    const usesQstash = prod && env.MOCK_QSTASH !== 'true' && queueDriver === 'qstash';

    if (usesQstash) {
        if (!env.BACKEND_URL) errors.push('BACKEND_URL is required in production (QStash callback + signature URL)');
        if (!env.QSTASH_TOKEN) errors.push('QSTASH_TOKEN is required in production when MOCK_QSTASH !== true');
        if (!env.QSTASH_CURRENT_SIGNING_KEY) errors.push('QSTASH_CURRENT_SIGNING_KEY is required in production (worker signature verification)');
        if (!env.QSTASH_NEXT_SIGNING_KEY) errors.push('QSTASH_NEXT_SIGNING_KEY is required in production (worker signature key rotation)');

        // Setting a region without the credential pair it names is worse than not setting it:
        // the SDK warns and quietly falls back to the default endpoint, so the deployment runs
        // against an account nobody chose.
        if (env.QSTASH_REGION) {
            const prefix = env.QSTASH_REGION.replaceAll('-', '_').toUpperCase();
            if (!process.env[`${prefix}_QSTASH_URL`] || !process.env[`${prefix}_QSTASH_TOKEN`]) {
                errors.push(`QSTASH_REGION is set to "${env.QSTASH_REGION}" but ${prefix}_QSTASH_URL and ${prefix}_QSTASH_TOKEN are not both set — the queue would silently fall back to the default endpoint`);
            }
        }
    }

    // OAuth is optional overall, but a half-configured provider is almost always a mistake.
    const googleParts = [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI];
    if (googleParts.some(Boolean) && !googleParts.every(Boolean)) {
        errors.push('Google OAuth is partially configured — set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI together (or none)');
    }
    const githubParts = [env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET, env.GITHUB_CALLBACK_URL];
    if (githubParts.some(Boolean) && !githubParts.every(Boolean)) {
        errors.push('GitHub OAuth is partially configured — set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, and GITHUB_CALLBACK_URL together (or none)');
    }

    return errors;
};

export const validateEnv = ({ exitOnFailure = true } = {}) => {
    let env;
    try {
        env = envSchema.parse(process.env);
    } catch (error) {
        if (error instanceof z.ZodError) {
            console.error('❌ Invalid environment variables:');
            error.issues.forEach((err) => {
                console.error(`   - ${err.path.join('.')}: ${err.message}`);
            });
        } else {
            console.error('❌ Failed to parse environment variables:', error);
        }
        if (exitOnFailure) process.exit(1);
        throw error;
    }

    const conditionalErrors = checkConditional(env);
    if (conditionalErrors.length > 0) {
        console.error('❌ Environment misconfiguration:');
        conditionalErrors.forEach((msg) => console.error(`   - ${msg}`));
        if (exitOnFailure) process.exit(1);
        throw new Error(conditionalErrors.join('; '));
    }

    // Non-fatal warnings — the app runs, but degraded.
    const hasAnyEmbeddingDriver = Boolean(
        (env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_AI_API_TOKEN)
        || env.HF_EMBEDDING_API_KEY
        || env.ENTERPRISE_PRIVATE_TEI_URL
        || env.VOYAGE_EMBEDDING_API_KEY
        || env.JINA_EMBEDDING_API_KEY
        || env.OPENAI_EMBEDDING_API_KEY
    );
    if (!hasAnyEmbeddingDriver && env.EMBEDDINGS_DISABLED !== 'true' && env.MOCK_AI !== 'true') {
        console.warn('⚠️  No hybrid embedding driver configured — running in PostgreSQL lexical + knowledge-graph fallback mode (BYOK generation remains active).');
    }
    if (!env.REDIS_URL) {
        console.warn('⚠️  REDIS_URL not set — rate limiting and analyses caching fall back to in-memory (not shared across replicas).');
    }
    if (env.NODE_ENV === 'production' && !env.FRONTEND_URL) {
        console.warn('⚠️  FRONTEND_URL not set in production — OAuth redirects and default CORS fall back to http://localhost:3001.');
    }

    return env;
};
