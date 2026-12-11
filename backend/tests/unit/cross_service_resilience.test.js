import { describe, it, expect, jest, afterEach } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

describe('Cross-service resilience & provider independence', () => {
    const savedEnv = { ...process.env };

    afterEach(() => {
        process.env = { ...savedEnv };
        jest.resetModules();
    });

    it('GeminiAdapter requires a BYOK apiKey outside MOCK_AI mode and rejects missing credentials cleanly', async () => {
        jest.resetModules();
        process.env.MOCK_AI = 'false';

        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        expect(() => new GeminiAdapter()).toThrow(/Gemini BYOK API key is required/);
        expect(() => new GeminiAdapter('user-byok-key')).not.toThrow();

        process.env.MOCK_AI = 'true';
        expect(() => new GeminiAdapter()).not.toThrow();
    });

    it('validateEnv allows standalone non-Gemini boot without QSTASH_TOKEN or BACKUP_ENCRYPTION_SALT in dev/mock', async () => {
        jest.resetModules();
        process.env.NODE_ENV = 'development';
        process.env.MOCK_AI = 'true';
        process.env.MOCK_QSTASH = 'true';
        process.env.DATABASE_URL = 'postgresql://localhost:5432/test';
        process.env.JWT_SECRET = 'x'.repeat(32);
        process.env.COOKIE_SECRET = 'y'.repeat(16);
        process.env.ENCRYPTION_KEY = 'z'.repeat(16);
        process.env.ENCRYPTION_SALT = 'salt-value';
        delete process.env.QSTASH_TOKEN;
        delete process.env.BACKUP_ENCRYPTION_SALT;

        const { validateEnv } = await import('../../src/config/env.js');
        const parsed = validateEnv({ exitOnFailure: false });
        expect(parsed.NODE_ENV).toBe('development');
    });

    it('oauthExchangeService works single-use in production without Redis via sealed tokens', async () => {
        jest.resetModules();
        process.env.NODE_ENV = 'production';
        process.env.ENCRYPTION_KEY = 'test-master-encryption-secret';

        jest.unstable_mockModule('../../src/config/redis.js', () => ({
            getRedisClient: () => null
        }));
        jest.unstable_mockModule('../../src/config/logger.js', () => ({
            default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
            REDACTED_PATHS: []
        }));

        const { createExchangeCode, consumeExchangeCode } = await import('../../src/services/auth/oauthExchangeService.js');
        const code = await createExchangeCode({ token: 'jwt-123', refreshToken: 'rt-456' });
        expect(code.startsWith('sealed.')).toBe(true);

        const firstConsume = await consumeExchangeCode(code);
        expect(firstConsume).toEqual({ token: 'jwt-123', refreshToken: 'rt-456' });

        // Single-use per instance: second consumption must return null
        const replayConsume = await consumeExchangeCode(code);
        expect(replayConsume).toBeNull();
    });

    it('DeveloperAgent forwards technical profile, depth, and strictness to prompts', async () => {
        const { generate } = await import('../../src/utils/versions/v2_2_0.js');
        const prompt = await generate(null, {
            profile: 'technical',
            depth: 5,
            strictness: 5,
            projectName: 'CoreAPI'
        });

        expect(prompt).toContain('reverse-engineered or deeply technical software systems');
        expect(prompt).toContain('Exhaustive and defensible at audit depth');
        expect(prompt).toContain('Specify ONLY what is explicitly stated or logically unavoidable');
    });

    it('workerRoutes guards every route with the unverified-request limiter and the signature check', () => {
        // Genuine QStash deliveries share a few source addresses, so a per-address limiter after
        // verification put every background job in one bucket. The worker limiter counts only
        // requests that fail verification; see worker_rate_limit.test.js.
        const src = fs.readFileSync(path.join(SRC, 'routes/workerRoutes.js'), 'utf8');
        expect(src).toMatch(/const verified = \[verifyQStash\]/);
        expect(src).toMatch(/router\.post\(['"]\/process['"],\s*verified,\s*processJob\)/);
        expect(src).toMatch(/router\.post\(['"]\/reconcile['"],\s*verified,\s*reconcileJobs\)/);
        expect(src).toMatch(/router\.post\(['"]\/dlq['"],\s*verified,\s*handleDeadLetterJob\)/);
        expect(src).not.toMatch(/aiLimiter|apiLimiter/);
        // The worker limiter and the missing-signature check run in app.js before the body parser.
        const app = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8');
        const guard = app.indexOf('app.use(WORKER_MOUNTS, workerUnverifiedLimiter, rejectUnsignedWorker)');
        expect(guard).toBeGreaterThan(-1);
        expect(guard).toBeLessThan(app.indexOf('app.use(express.json('));
    });
});
