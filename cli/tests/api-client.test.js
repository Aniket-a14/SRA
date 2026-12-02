import { describe, test, expect, afterEach } from '@jest/globals';
import { isTrustedHost } from '../src/api/api-client.js';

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
