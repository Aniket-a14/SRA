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

    it('config/gemini.js does not crash on import without GEMINI_API_KEY, and fails only when invoked', async () => {
        jest.resetModules();
        jest.unstable_mockModule('dotenv', () => ({ default: { config: jest.fn() } }));
        delete process.env.GEMINI_API_KEY;
        process.env.MOCK_AI = 'false';

        const { genAI } = await import('../../src/config/gemini.js');
        delete process.env.GEMINI_API_KEY;
        expect(typeof genAI.getGenerativeModel).toBe('function');
        expect(() => genAI.getGenerativeModel({ model: 'text-embedding-004' })).toThrow(/GEMINI_API_KEY is missing/);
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
        delete process.env.GEMINI_API_KEY;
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

    it('workerRoutes orders verifyQStash ahead of rate limiters', () => {
        const src = fs.readFileSync(path.join(SRC, 'routes/workerRoutes.js'), 'utf8');
        expect(src).toMatch(/router\.post\(['"]\/process['"],\s*verifyQStash,\s*aiLimiter,\s*processJob\)/);
        expect(src).toMatch(/router\.post\(['"]\/reconcile['"],\s*verifyQStash,\s*apiLimiter,\s*reconcileJobs\)/);
        expect(src).toMatch(/router\.post\(['"]\/dlq['"],\s*verifyQStash,\s*apiLimiter,\s*handleDeadLetterJob\)/);
    });
});
