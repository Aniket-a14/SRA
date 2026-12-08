import prisma from '../config/prisma.js';
import { getRedisClient } from '../config/redis.js';
import { DEFAULT_FORMAT_ID, listFormats } from '../formats/index.js';
import { getEmbeddingModel } from '../config/models.js';
import { getEmbeddingRouterStatus } from './knowledge/embeddings/router.js';

const AI_PROVIDERS = ['GEMINI', 'OPENAI', 'CLAUDE', 'GROK', 'GROQ'];
const PROBE_TIMEOUT_MS = 1500;

async function withProbeTimeout(promise, fallbackValue) {
    let timer;
    try {
        const timeoutPromise = new Promise((resolve) => {
            timer = setTimeout(() => resolve(fallbackValue), PROBE_TIMEOUT_MS);
            timer.unref?.();
        });
        return await Promise.race([promise, timeoutPromise]);
    } finally {
        clearTimeout(timer);
    }
}

async function probeDatabase(dbClient) {
    try {
        return await withProbeTimeout(
            Promise.resolve(dbClient.$queryRaw`SELECT 1`).then(() => 'UP').catch(() => 'DOWN'),
            'TIMEOUT'
        );
    } catch {
        return 'ERROR';
    }
}

async function probeRedis(redisClient) {
    if (!redisClient) return 'DISABLED';
    try {
        return await withProbeTimeout(
            Promise.resolve(redisClient.ping()).then((pong) => (pong === 'PONG' ? 'UP' : 'DEGRADED')).catch(() => 'DEGRADED'),
            'DEGRADED'
        );
    } catch {
        return 'DEGRADED';
    }
}

function getQueueMode() {
    if (process.env.MOCK_QSTASH === 'true') return 'MOCK_QSTASH';
    if (process.env.QSTASH_TOKEN) return 'UPSTASH_QSTASH';
    return 'UNCONFIGURED';
}

function getPdfRendererMode() {
    if (process.env.PDF_WORKER_URL) return 'REMOTE_SERVICE';
    if (process.env.PDF_ALLOW_LOCAL_FALLBACK === 'true') return 'LOCAL_FALLBACK';
    return 'UNCONFIGURED';
}

function buildEndpoints({ mountApi, mountWorker, hasSwagger }) {
    const system = [
        { method: 'GET', path: '/', auth: 'public', description: 'Detailed backend overview, capabilities, and dependency status' },
        ...(hasSwagger ? [{ method: 'GET', path: '/api-docs', auth: 'public', description: 'Interactive Swagger / OpenAPI 3.0 documentation UI' }] : []),
        { method: 'GET', path: '/api/health', auth: 'public', description: 'Root health status (database & embeddings)' },
        { method: 'GET', path: '/api/health/live', auth: 'public', description: 'Liveness probe' },
        { method: 'GET', path: '/api/health/ready', auth: 'public', description: 'Readiness probe (PostgreSQL, Redis, embeddings)' },
        { method: 'GET', path: '/api/health/metrics', auth: 'bearer', description: 'Authenticated telemetry snapshot (?format=prometheus supported)' }
    ];

    const apiGroups = mountApi
        ? {
            auth: {
                basePaths: ['/api/v1/auth', '/api/auth', '/auth'],
                routes: [
                    'POST /signup',
                    'POST /login',
                    'GET /google/start',
                    'GET /google/callback',
                    'GET /github/start',
                    'GET /github/callback',
                    'POST /exchange',
                    'POST /refresh',
                    'POST /logout',
                    'GET /me',
                    'GET /me/export',
                    'GET /me/audit-logs',
                    'DELETE /me',
                    'POST /me/restore',
                    'GET /sessions',
                    'DELETE /sessions/:sessionId',
                    'POST /keys',
                    'GET /keys',
                    'DELETE /keys/:id'
                ]
            },
            analysis: {
                basePaths: ['/api/v1/analyze', '/api/analyze', '/analyze'],
                routes: [
                    'POST /',
                    'POST /ingest',
                    'POST /import',
                    'POST /:id/import-merge',
                    'POST /:id/evolve',
                    'GET /',
                    'GET /job/:id',
                    'GET /history/:rootId',
                    'GET /diff/:id1/:id2',
                    'GET /:id/stream',
                    'GET /:id/contracts',
                    'GET /:id/baseline',
                    'POST /:id/baseline/submit',
                    'POST /:id/baseline/review',
                    'POST /:id/impact',
                    'POST /:id/traceability/links',
                    'GET /:id',
                    'PUT /:id',
                    'DELETE /:id',
                    'POST /:id/regenerate',
                    'POST /:id/resume',
                    'POST /:id/validate',
                    'POST /:id/finalize',
                    'POST /:id/graph/extract',
                    'POST /:id/auto-fix',
                    'POST /:id/chat',
                    'POST /:id/chat/stream',
                    'GET /:id/chat',
                    'POST /expand-feature',
                    'POST /repair-diagram',
                    'POST /export-pdf'
                ]
            },
            collaboration: {
                basePaths: ['/api/v1/collab', '/api/collab', '/collab'],
                routes: [
                    'GET /:id/state',
                    'GET /:id/delta',
                    'GET /:id/stream',
                    'POST /:id/sync',
                    'POST /:id/presence',
                    'GET /:id/comments',
                    'POST /:id/comments',
                    'PATCH /:id/comments/:commentId',
                    'DELETE /:id/comments/:commentId'
                ]
            },
            projects: {
                basePaths: ['/api/v1/projects', '/api/projects', '/projects'],
                routes: [
                    'POST /invites/accept',
                    'POST /',
                    'GET /',
                    'GET /:id',
                    'PUT /:id',
                    'DELETE /:id',
                    'GET /:id/graph',
                    'GET /:id/members',
                    'POST /:id/invites',
                    'PATCH /:id/members/:memberId',
                    'DELETE /:id/members/:memberId',
                    'DELETE /:id/invites/:inviteId'
                ]
            },
            teams: {
                basePaths: ['/api/v1/teams', '/api/teams', '/teams'],
                routes: [
                    'POST /invites/accept',
                    'GET /',
                    'POST /',
                    'GET /:id',
                    'PUT /:id',
                    'DELETE /:id',
                    'POST /:id/leave',
                    'POST /:id/invites',
                    'DELETE /:id/invites/:inviteId',
                    'PATCH /:id/members/:memberId',
                    'DELETE /:id/members/:memberId',
                    'POST /:id/projects',
                    'DELETE /:id/projects/:projectId'
                ]
            },
            organizations: {
                basePaths: ['/api/v1/organizations', '/api/organizations', '/organizations'],
                routes: [
                    'POST /invites/accept',
                    'GET /',
                    'POST /',
                    'GET /:id',
                    'PUT /:id',
                    'DELETE /:id',
                    'POST /:id/leave',
                    'POST /:id/invites',
                    'DELETE /:id/invites/:inviteId',
                    'PATCH /:id/members/:memberId',
                    'DELETE /:id/members/:memberId',
                    'GET /:id/attachable-teams',
                    'POST /:id/teams',
                    'POST /:id/teams/attach',
                    'DELETE /:id/teams/:teamId',
                    'GET /:id/projects',
                    'POST /:id/projects',
                    'GET /:id/documents',
                    'GET /:id/audit-logs',
                    'GET /:id/keys',
                    'PUT /:id/keys',
                    'DELETE /:id/keys/:provider'
                ]
            },
            validation: {
                basePaths: ['/api/v1/validation', '/api/validation', '/validation'],
                routes: ['POST /']
            },
            reuse: {
                basePaths: ['/api/v1/reuse', '/api/reuse', '/reuse'],
                routes: ['POST /suggest']
            },
            search: {
                basePaths: ['/api/v1/search', '/api/search', '/search'],
                routes: ['GET /']
            },
            formats: {
                basePaths: ['/api/v1/formats', '/api/formats', '/formats'],
                routes: ['GET /', 'GET /:id']
            },
            templates: {
                basePaths: ['/api/v1/templates', '/api/templates', '/templates'],
                routes: [
                    'GET /',
                    'POST /',
                    'POST /compile-upload',
                    'GET /blueprints',
                    'POST /blueprints',
                    'GET /:id',
                    'PUT /:id',
                    'DELETE /:id'
                ]
            },
            suites: {
                basePaths: ['/api/v1/suites', '/api/suites', '/suites'],
                routes: [
                    'GET /',
                    'POST /',
                    'GET /:id',
                    'POST /:id/nodes/:slotKey/generate',
                    'GET /:id/traces',
                    'POST /:id/traces/:traceId/resolve'
                ]
            },
            settings: {
                basePaths: ['/api/v1/settings', '/api/settings', '/settings'],
                routes: [
                    'GET /provider-keys',
                    'GET /model-quota',
                    'POST /provider-keys/verify',
                    'PUT /provider-keys',
                    'POST /provider-keys/:provider/refresh',
                    'DELETE /provider-keys/:provider'
                ]
            }
        }
        : null;

    const worker = mountWorker
        ? {
            basePaths: ['/api/v1/worker', '/api/worker', '/worker'],
            auth: 'QStash signature (Upstash-Signature)',
            routes: ['POST /process', 'POST /extract-graph', 'POST /backfill-knowledge', 'POST /reconcile', 'POST /dlq']
        }
        : null;

    return { system, ...(apiGroups || {}), ...(worker ? { worker } : {}) };
}

/**
 * Build a detailed, secret-free system overview payload for `GET /`.
 */
export async function buildSystemOverview({
    version,
    serviceRole = 'all',
    openApiVersion = null,
    hasSwagger = false,
    mountApi = true,
    mountWorker = true,
    dbClient = prisma,
    redisClientProvider = getRedisClient
} = {}) {
    const [database, redis, routerStatus] = await Promise.all([
        probeDatabase(dbClient),
        probeRedis(typeof redisClientProvider === 'function' ? redisClientProvider() : null),
        getEmbeddingRouterStatus().catch(() => ({
            disabled: false,
            configured: false,
            activeChain: ['pg_lexical']
        }))
    ]);

    const status = database === 'UP' ? 'UP' : 'DEGRADED';

    return {
        message: 'Smart Requirements Analyzer Backend Running',
        service: 'sra-backend',
        version,
        apiVersion: 'v1',
        openApiVersion,
        role: serviceRole,
        environment: process.env.NODE_ENV || 'development',
        status,
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
        links: {
            docs: hasSwagger ? '/api-docs' : null,
            health: '/api/health',
            liveness: '/api/health/live',
            readiness: '/api/health/ready',
            metrics: '/api/health/metrics',
            formats: mountApi ? '/api/v1/formats' : null,
            frontend: process.env.FRONTEND_URL?.trim().replace(/\/$/, '') || null
        },
        dependencies: {
            database,
            redis,
            embeddings: routerStatus.disabled
                ? 'DISABLED'
                : (routerStatus.configured ? 'CONFIGURED' : 'LEXICAL_FALLBACK'),
            queue: getQueueMode(),
            pdfRenderer: getPdfRendererMode()
        },
        capabilities: {
            authentication: {
                jwt: true,
                apiKeys: {
                    enabled: true,
                    scopes: ['read', 'write', 'admin']
                },
                oauthProviders: {
                    google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
                    github: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET)
                },
                gdpr: ['export', 'audit-logs', 'soft-delete', 'restore']
            },
            ai: {
                mode: 'BYOK (Bring Your Own Key) + Hybrid Cost-Optimized Embeddings (Zero Platform Gemini Key)',
                providers: AI_PROVIDERS,
                embeddingModel: getEmbeddingModel(),
                embeddingProviders: routerStatus.activeChain,
                embeddingDimensions: 768,
                mockAi: process.env.MOCK_AI === 'true'
            },
            pipeline: {
                defaultFormatId: DEFAULT_FORMAT_ID,
                standards: listFormats(),
                features: [
                    'multi-agent-generation',
                    'sectional-regeneration',
                    'validation-and-autofix',
                    'feature-expansion',
                    'mermaid-diagram-repair',
                    'dfd-generation',
                    'version-history-and-diff',
                    'rag-knowledge-graph',
                    'requirement-reuse',
                    'semantic-global-search',
                    'sse-progress-streaming',
                    'ai-chat-and-streaming',
                    'latex-pdf-export'
                ]
            },
            collaboration: {
                teamsMode: true,
                teamRoles: ['OWNER', 'ADMIN', 'EDITOR', 'VIEWER'],
                projectSharing: true,
                projectRoles: ['OWNER', 'EDITOR', 'VIEWER'],
                realtimeSync: 'Yjs CRDT (state, delta, presence, SSE)',
                reviewComments: true
            },
            asyncAndObservability: {
                outbox: {
                    authoritative: process.env.OUTBOX_AUTHORITATIVE === 'true',
                    relayEnabled: process.env.OUTBOX_RELAY_ENABLED === 'true'
                },
                w3cTraceContext: true,
                otelExportConfigured: Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT),
                auditLogging: true
            }
        },
        security: {
            transport: [
                'Helmet strict CSP',
                'CORS origin allowlist',
                'CSRF origin validation on cookie auth',
                'AES-256-GCM encrypted BYOK credentials'
            ],
            payloadLimits: {
                defaultJson: '15mb',
                collabSync: '1mb'
            },
            rateLimits: {
                api: '1000 requests / 15m',
                ai: '500 requests / 15m',
                auth: '100 requests / 15m',
                login: '10 failed attempts / 15m',
                pdfExport: '30 requests / 15m'
            }
        },
        endpoints: buildEndpoints({ mountApi, mountWorker, hasSwagger })
    };
}
