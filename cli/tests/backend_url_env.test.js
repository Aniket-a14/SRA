import { describe, test, expect, afterEach } from '@jest/globals';
import { resolveBackendUrl, DEFAULT_BACKEND_URL } from '../src/lib/url.js';

// `sra mcp-setup` writes `SRA_BACKEND_URL: "${SRA_BACKEND_URL}"` into .mcp.json and
// .cursor/mcp.json. An editor that cannot expand it passes the literal text through, and the
// CLI then tried to talk to a "server" called ${SRA_BACKEND_URL}.
const original = process.env.SRA_BACKEND_URL;
afterEach(() => {
    if (original === undefined) delete process.env.SRA_BACKEND_URL;
    else process.env.SRA_BACKEND_URL = original;
});

describe('SRA_BACKEND_URL from the environment', () => {
    test('is used when it is a real address', () => {
        process.env.SRA_BACKEND_URL = 'https://sra.example.test/';
        expect(resolveBackendUrl({})).toBe('https://sra.example.test');
    });

    test.each([
        '${SRA_BACKEND_URL}',
        '${SRA_BACKEND_URL}/api',
        'https://${SRA_HOST}',
        '  ${SRA_BACKEND_URL:-}  ',
        '',
        '   '
    ])('ignores %j and uses the default', (value) => {
        process.env.SRA_BACKEND_URL = value;
        expect(resolveBackendUrl({})).toBe(DEFAULT_BACKEND_URL);
    });

    test('resolves an unexpanded ${VAR:-default} fallback when present', () => {
        process.env.SRA_BACKEND_URL = '${SRA_BACKEND_URL:-https://fallback.example.test/}';
        expect(resolveBackendUrl({})).toBe('https://fallback.example.test');
    });

    test('a flag or the project config still wins over the environment', () => {
        process.env.SRA_BACKEND_URL = 'https://env.example.test';
        expect(resolveBackendUrl({ backendUrl: 'https://cfg.example.test' })).toBe('https://cfg.example.test');
        expect(resolveBackendUrl({ backendUrl: 'https://cfg.example.test' }, 'https://flag.example.test')).toBe('https://flag.example.test');
    });
});
