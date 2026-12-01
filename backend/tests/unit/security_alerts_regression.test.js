import { describe, it, expect, jest } from '@jest/globals';
import request from 'supertest';
import express from 'express';

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: { $queryRaw: jest.fn(async () => [{ '?column?': 1 }]) }
}));
jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: () => null
}));

const { sanitizeMermaidCode } = await import('../../src/utils/mermaidUtils.js');
const { lintRequirements } = await import('../../src/services/qualityService.js');
const { default: healthRoutes } = await import('../../src/routes/healthRoutes.js');

describe('CodeQL Security Alert Regressions (ReDoS & Rate Limiting)', () => {
    it('handles pathological unclosed mermaid fences linearly without ReDoS', () => {
        const evil = '```mermaid\n' + '\n '.repeat(40000);
        const t0 = performance.now();
        const res = sanitizeMermaidCode(evil);
        const elapsedMs = performance.now() - t0;
        expect(typeof res).toBe('string');
        expect(elapsedMs).toBeLessThan(150);
    });

    it('handles long digit strings in qualityService lintRequirements linearly without ReDoS', () => {
        const evilReq = 'FR-' + '0'.repeat(40000) + '!';
        const t0 = performance.now();
        const audit = lintRequirements({
            systemFeatures: [{ name: 'Auth', description: 'Auth', functionalRequirements: [evilReq] }],
        });
        const elapsedMs = performance.now() - t0;
        expect(audit).toHaveProperty('score');
        expect(elapsedMs).toBeLessThan(150);
    });

    it('attaches RateLimit headers to health readiness and metrics routes', async () => {
        const app = express();
        app.use('/api/health', healthRoutes);

        const ready = await request(app).get('/api/health/ready');
        expect(ready.status).toBe(200);
        expect(ready.headers['ratelimit-limit']).toBeDefined();

        const metrics = await request(app).get('/api/health/metrics');
        expect(metrics.status).toBe(401);
        expect(metrics.headers['ratelimit-limit']).toBeDefined();
    });
});
