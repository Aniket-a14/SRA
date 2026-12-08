import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import request from 'supertest';

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
        auditLog: { create: jest.fn().mockResolvedValue({}) }
    }
}));

jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: jest.fn(() => ({ ping: jest.fn().mockResolvedValue('PONG') })),
    safeRedisGet: jest.fn().mockResolvedValue(null),
    safeRedisSet: jest.fn().mockResolvedValue('OK')
}));

const { buildSystemOverview } = await import('../../src/services/systemInfoService.js');

describe('Backend root system overview (GET /)', () => {
    const savedEnv = { ...process.env };

    beforeEach(() => {
        process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-account-id';
        process.env.CLOUDFLARE_AI_API_TOKEN = 'secret-cf-api-token-value';
        process.env.JWT_SECRET = 'super-secret-jwt-value-over-32-chars-long';
        process.env.DATABASE_URL = 'postgresql://user:supersecretpass@db.example.com:5432/sra';
        process.env.PDF_WORKER_URL = 'https://pdf-internal.example.com';
        process.env.QSTASH_TOKEN = 'secret-qstash-token-value';
        process.env.FRONTEND_URL = 'https://sra-xi.vercel.app/';
        process.env.TEI_EMBEDDING_MODEL = 'bge-base-en-v1.5';
    });

    afterEach(() => {
        process.env = { ...savedEnv };
    });

    it('returns full backwards-compatible overview without leaking secrets', async () => {
        const overview = await buildSystemOverview({
            version: '4.3.0',
            serviceRole: 'all',
            openApiVersion: '1.1.0',
            hasSwagger: true,
            mountApi: true,
            mountWorker: true,
            dbClient: { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) },
            redisClientProvider: () => ({ ping: jest.fn().mockResolvedValue('PONG') })
        });

        expect(overview.message).toBe('Smart Requirements Analyzer Backend Running');
        expect(overview.version).toBe('4.3.0');
        expect(overview.role).toBe('all');
        expect(overview.status).toBe('UP');
        expect(overview.links).toEqual({
            docs: '/api-docs',
            health: '/api/health',
            liveness: '/api/health/live',
            readiness: '/api/health/ready',
            metrics: '/api/health/metrics',
            formats: '/api/v1/formats',
            frontend: 'https://sra-xi.vercel.app'
        });
        expect(overview.dependencies).toEqual({
            database: 'UP',
            redis: 'UP',
            embeddings: 'CONFIGURED',
            queue: 'UPSTASH_QSTASH',
            pdfRenderer: 'REMOTE_SERVICE'
        });

        const standardIds = overview.capabilities.pipeline.standards.map((s) => s.id);
        expect(standardIds).toEqual(['ieee830', 'iso29148', 'volere', 'agile-prd']);
        expect(overview.capabilities.collaboration.teamsMode).toBe(true);
        expect(overview.endpoints.teams.basePaths).toContain('/api/v1/teams');
        expect(overview.endpoints.worker.basePaths).toContain('/api/v1/worker');

        const serialized = JSON.stringify(overview);
        expect(serialized).not.toContain('secret-cf-api-token-value');
        expect(serialized).not.toContain('super-secret-jwt-value-over-32-chars-long');
        expect(serialized).not.toContain('supersecretpass');
        expect(serialized).not.toContain('https://pdf-internal.example.com');
        expect(serialized).not.toContain('secret-qstash-token-value');
    });

    it('marks status DEGRADED when database check fails and scopes routes by serviceRole', async () => {
        const overview = await buildSystemOverview({
            version: '4.3.0',
            serviceRole: 'worker',
            openApiVersion: null,
            hasSwagger: false,
            mountApi: false,
            mountWorker: true,
            dbClient: { $queryRaw: jest.fn().mockRejectedValue(new Error('db down')) },
            redisClientProvider: () => null
        });

        expect(overview.status).toBe('DEGRADED');
        expect(overview.dependencies.database).toBe('DOWN');
        expect(overview.dependencies.redis).toBe('DISABLED');
        expect(overview.links.docs).toBeNull();
        expect(overview.links.formats).toBeNull();
        expect(overview.endpoints.auth).toBeUndefined();
        expect(overview.endpoints.teams).toBeUndefined();
        expect(overview.endpoints.worker).toBeDefined();
    });

    it('serves the detailed JSON overview over HTTP GET /', async () => {
        const { createApp } = await import('../../src/app.js');
        const app = createApp({ serviceRole: 'all' });

        const res = await request(app).get('/').expect(200);
        expect(res.headers['content-type']).toMatch(/application\/json/);
        expect(res.body.message).toBe('Smart Requirements Analyzer Backend Running');
        expect(res.body.service).toBe('sra-backend');
        expect(res.body.capabilities.ai.providers).toEqual(['GEMINI', 'OPENAI', 'CLAUDE', 'GROK', 'GROQ']);
        expect(res.body.security.rateLimits.api).toBe('1000 requests / 15m');
        expect(res.body.endpoints.system.length).toBeGreaterThanOrEqual(5);
        expect(res.body.endpoints.analysis.routes).toContain('POST /export-pdf');
        expect(res.body.endpoints.collaboration.routes).toContain('GET /:id/comments');
    });
});
