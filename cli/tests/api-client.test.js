import { describe, test, expect, afterEach } from '@jest/globals';
import { describeError, isTrustedHost } from '../src/api/api-client.js';

describe('isTrustedHost TLS and host guard', () => {
    const originalEnv = { ...process.env };

    afterEach(() => {
        process.env = { ...originalEnv };
    });

    test('allows HTTPS default hosts and rejects plaintext HTTP on remote hosts', () => {
        expect(isTrustedHost('https://sra-backend-six.vercel.app/api')).toBe(true);
        expect(isTrustedHost('http://sra-backend-six.vercel.app/api')).toBe(false);
    });

    test('allows plaintext HTTP only for loopback hosts or explicit dotless Docker Compose aliases', () => {
        expect(isTrustedHost('http://localhost:5000')).toBe(true);
        expect(isTrustedHost('http://127.0.0.1:5000')).toBe(true);
        expect(isTrustedHost('http://nginx:80')).toBe(false);

        process.env.SRA_TRUSTED_HOSTS = 'nginx,api.staging.internal';
        expect(isTrustedHost('http://nginx:80')).toBe(true);
        expect(isTrustedHost('http://api.staging.internal')).toBe(false);
        expect(isTrustedHost('https://api.staging.internal')).toBe(true);
    });
});

describe('describeError for plan refusals', () => {
    const failure = (status, data) => ({ response: { status, data } });
    const suiteMessage = 'Document suites (URS, FRS and design documents written together and linked) are on Pro, Team and Organization. The Personal plan writes one specification at a time. Upgrade to Pro to generate a suite.';

    test('says a paid-plan refusal as the server wrote it, not as a forbidden key', () => {
        expect(describeError(failure(403, { success: false, message: suiteMessage, errorCode: 'PLAN_003' }))).toBe(suiteMessage);
        expect(describeError(failure(402, { success: false, message: 'Your trial has ended.', errorCode: 'PLAN_002' }))).toBe('Your trial has ended.');
    });

    test('still reads a missing scope and an expired key as before', () => {
        expect(describeError(failure(403, { message: 'API key lacks the write scope.', errorCode: 'AUTH_002' }))).toBe('Forbidden — API key lacks the write scope.');
        expect(describeError(failure(401, { message: 'Unauthorized access' }))).toMatch(/sra auth login/);
    });

    test('a plan code with no message falls back to the generic text instead of printing nothing', () => {
        expect(describeError(failure(403, { errorCode: 'PLAN_003' }))).toMatch(/Forbidden/);
    });
});
