import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import swaggerUi from 'swagger-ui-express';
import fs from 'fs';
import { load as loadYaml } from 'js-yaml';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

import { authLimiter, apiLimiter, workerUnverifiedLimiter } from './middleware/rateLimiters.js';
import { requestIdMiddleware } from './middleware/requestIdMiddleware.js';
import { errorHandler } from './middleware/errorMiddleware.js';
import { logger } from './middleware/logger.js';

import authRoutes from './routes/authRoutes.js';
import analysisRoutes from './routes/analysisRoutes.js';
import projectRoutes from './routes/projectRoutes.js';
import validationRoutes from './routes/validationRoutes.js';
import healthRoutes from './routes/healthRoutes.js';
import workerRoutes, { rejectUnsignedWorker } from './routes/workerRoutes.js';
import { isWorkerPath } from './utils/workerPath.js';

const WORKER_MOUNTS = ['/worker', '/api/worker', '/api/v1/worker'];
import reuseRoutes from './routes/reuseRoutes.js';
import settingsRoutes from './routes/settingsRoutes.js';
import formatRoutes from './routes/formatRoutes.js';
import searchRoutes from './routes/searchRoutes.js';
import collabRoutes from './routes/collabRoutes.js';
import teamRoutes from './routes/teamRoutes.js';
import orgRoutes from './routes/orgRoutes.js';
import templateRoutes from './routes/templateRoutes.js';
import suiteRoutes from './routes/suiteRoutes.js';
import telemetryRoutes from './routes/telemetryRoutes.js';
import mcpRoutes from './routes/mcpRoutes.js';
import integrationsRoutes from './routes/integrationsRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
// Note: the former unauthenticated `/internal/analyze` HTTP route was removed — it had no
// caller and exposed an expensive AI endpoint anonymously. `analyzeText` remains an
// in-process service function (used by validation/quality/refine services + controllers).

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resilient Swagger Loading
let swaggerDocument;
try {
    const swaggerPath = path.resolve(__dirname, 'swagger.yaml');
    swaggerDocument = loadYaml(fs.readFileSync(swaggerPath, 'utf8'));
} catch (e) {
    console.warn("Failed to load swagger.yaml, documentation will be unavailable", e.message);
}

import { getCSP } from './config/security.js';
import { corsOriginCallback } from './config/allowedOrigins.js';
import { auditLogger } from './middleware/auditLogger.js';
import { buildSystemOverview } from './services/systemInfoService.js';


export function createApp({ serviceRole = process.env.SERVICE_ROLE || 'all' } = {}) {
    const app = express();
    const mountApi = serviceRole === 'all' || serviceRole === 'api';
    const mountWorker = serviceRole === 'all' || serviceRole === 'worker';

    if (process.env.NODE_ENV !== 'production') {
    // DEBUG: Log raw request URL as early as possible (dev only — this previously ran
    // unconditionally and captured OAuth `code`/`state` query params to stdout in prod).
    app.use((req, res, next) => {
        if (req.url.includes('callback')) {
            console.log('🔍 RAW REQUEST URL:', req.url);
            console.log('🔍 QUERY PARAMS:', JSON.stringify(req.query));
        }
        next();
    });
}

// Trust proxy for Render deployment
app.set('trust proxy', 1);

// CORS setup — the allowlist itself lives in config/allowedOrigins.js because the CSRF guard
// on the cookie-authenticated auth routes has to agree with it.

// Dynamic CSP based on environment
const isDev = process.env.NODE_ENV !== 'production';
app.use(helmet({
    contentSecurityPolicy: getCSP(isDev),
    crossOriginEmbedderPolicy: false,
}));

// Compress large JSON payloads while skipping SSE streams so chunks flush immediately.
app.use(compression({
    filter: (req, res) => {
        if (req.headers.accept === 'text/event-stream' || /\/stream(\?|$)/.test(req.originalUrl || '')) {
            return false;
        }
        const contentType = String(res.getHeader('Content-Type') || '');
        if (contentType.includes('text/event-stream')) {
            return false;
        }
        return compression.filter(req, res);
    }
}));

// Health & readiness probes bypass rate limiting and CORS so orchestrators never receive 429s
app.use(['/api/health', '/api/v1/health'], healthRoutes);

// Rate Limiter
app.use(apiLimiter);

// Worker paths skip apiLimiter (see rateLimiters.js). Their own guard runs here, before the
// 15mb JSON parser, so a request without a QStash signature is refused before its body is
// read, and an address that keeps sending them is cut off with 429.
if (mountWorker) {
    app.use(WORKER_MOUNTS, workerUnverifiedLimiter, rejectUnsignedWorker);
}

// Global Audit Logger
app.use(auditLogger);

app.use(cors({
    origin: corsOriginCallback,
    credentials: true,
}));

// QStash signs the exact request bytes, so the worker's signature check (routes/workerRoutes.js)
// must hash those, not JSON.stringify(req.body): re-serializing can change whitespace and
// escapes and fail verification of a genuine delivery. GitHub webhooks also verify raw bytes.
const needsRawBody = (url = '') => isWorkerPath(url) || /^\/(api\/(v1\/)?)?integrations\/(github|dodo)\/webhook(\/|\?|$)/i.test(url);
app.use(express.json({
    limit: '15mb',
    verify: (req, _res, buf) => {
        if (needsRawBody(req.originalUrl || req.url)) req.rawBody = buf;
    }
}));

app.use(requestIdMiddleware);
app.use(logger);

// Read version from backend package.json (keeps Vercel root_directory="backend" self-contained)
const require = createRequire(import.meta.url);
const pkg = require('../package.json');

    app.get('/', async (req, res, next) => {
        try {
            const overview = await buildSystemOverview({
                version: pkg.version,
                serviceRole,
                openApiVersion: swaggerDocument?.info?.version || null,
                hasSwagger: Boolean(swaggerDocument && mountApi),
                mountApi,
                mountWorker
            });
            res.json(overview);
        } catch (err) {
            next(err);
        }
    });


    app.get('/favicon.ico', (req, res) => res.status(204).end());

    // Swagger API Documentation
    if (swaggerDocument && mountApi) {
        const swaggerOptions = {
            explorer: false,
            customCss: '.swagger-ui .topbar { display: none }',
            customCssUrl: 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.11.0/swagger-ui.css',
            customJs: [
                'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.11.0/swagger-ui-bundle.js',
                'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.11.0/swagger-ui-standalone-preset.js'
            ],
            customSiteTitle: "SRA API Documentation"
        };
        app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument, swaggerOptions));
    }

    // Public/Protected Routes scoped by serviceRole (api | worker | all)
    if (mountApi) {
        app.use(['/auth', '/api/auth', '/api/v1/auth'], authLimiter, authRoutes);
        app.use(['/analyze', '/api/analyze', '/api/v1/analyze'], analysisRoutes);
        app.use(['/collab', '/api/collab', '/api/v1/collab'], collabRoutes);
        app.use(['/projects', '/api/projects', '/api/v1/projects'], projectRoutes);
        app.use(['/teams', '/api/teams', '/api/v1/teams'], teamRoutes);
        app.use(['/organizations', '/api/organizations', '/api/v1/organizations'], orgRoutes);
        app.use(['/templates', '/api/templates', '/api/v1/templates'], templateRoutes);
        app.use(['/suites', '/api/suites', '/api/v1/suites'], suiteRoutes);
        app.use(['/validation', '/api/validation', '/api/v1/validation'], validationRoutes);
        app.use(['/reuse', '/api/reuse', '/api/v1/reuse'], reuseRoutes);
        app.use(['/settings', '/api/settings', '/api/v1/settings'], settingsRoutes);
        app.use(['/formats', '/api/formats', '/api/v1/formats'], formatRoutes);
        app.use(['/search', '/api/search', '/api/v1/search'], searchRoutes);
        app.use(['/telemetry', '/api/telemetry', '/api/v1/telemetry'], telemetryRoutes);
        app.use(['/mcp', '/api/mcp', '/api/v1/mcp'], mcpRoutes);
        app.use(['/integrations', '/api/integrations', '/api/v1/integrations'], integrationsRoutes);
        app.use(['/admin', '/api/admin', '/api/v1/admin'], adminRoutes);
    }
    if (mountWorker) {
        app.use(WORKER_MOUNTS, workerRoutes);
    }

    // Error Handler
    app.use(errorHandler);
    return app;
}

const app = createApp();
export default app;
