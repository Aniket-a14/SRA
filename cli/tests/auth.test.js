import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const api = { get: jest.fn(), post: jest.fn(), delete: jest.fn() };
const input = { value: '' };

jest.unstable_mockModule('../src/api/api-client.js', () => ({
    api,
    describeError: (e) => e.message,
    statusOf: (e) => e?.response?.status ?? null,
    isTrustedHost: (url) => new URL(url).origin === 'https://sra-backend-six.vercel.app'
}));
jest.unstable_mockModule('../src/utils/stdin.js', () => ({ readStdin: async () => input.value }));

const { authLogin, authLogout, authStatus } = await import('../src/commands/auth.js');
const { credentialsPath, getCredential, resolveAuth, saveCredential, envToken } = await import('../src/config/credentials.js');
const { configManager } = await import('../src/config/config-manager.js');
const { logger } = await import('../src/utils/logger.js');

const PLATFORM = 'https://sra-backend-six.vercel.app';
const KEY = 'sra_live_abc';
const LOGIN_REPLY = {
    data: { token: 'session.jwt', user: { email: 'me@example.com' } },
    headers: { 'set-cookie': ['refreshToken=refresh-1; Path=/; HttpOnly'] }
};
const NEW_KEY = { id: 'key-2', rawKey: KEY, scopes: ['read', 'write'], expiresAt: '2027-03-01T00:00:00Z' };

const originalCwd = process.cwd();
let output;

beforeEach(async () => {
    process.env.SRA_CONFIG_HOME = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-auth-home-'));
    process.chdir(await fs.mkdtemp(path.join(os.tmpdir(), 'sra-auth-cwd-')));
    delete process.env.SRA_API_KEY;
    delete process.env.SRA_TOKEN;
    delete process.env.SRA_BACKEND_URL;
    configManager.reset();
    api.get.mockReset();
    api.post.mockReset();
    api.delete.mockReset().mockResolvedValue({});
    input.value = 'hunter2';
    output = [];
    jest.spyOn(console, 'log').mockImplementation((...a) => output.push(a.join(' ')));
    jest.spyOn(console, 'error').mockImplementation((...a) => output.push(a.join(' ')));
    process.exitCode = undefined;
});

afterEach(() => {
    process.chdir(originalCwd);
    logger.setJsonMode(false);
    process.exitCode = undefined;
});

const passwordLogin = () => {
    api.post.mockImplementation(async (url) => {
        if (url === '/api/auth/login') return LOGIN_REPLY;
        if (url === '/api/auth/keys') return NEW_KEY;
        return {};
    });
    return authLogin({ email: 'me@example.com', passwordStdin: true });
};

describe('sra auth login', () => {
    it('trades the password for an API key, then closes the password session', async () => {
        await passwordLogin();

        expect(api.post.mock.calls.map((c) => c[0])).toEqual(['/api/auth/login', '/api/auth/keys', '/api/auth/logout']);
        expect(api.post.mock.calls[1][1]).toMatchObject({ scopes: ['read', 'write'], expiresInDays: 90 });
        expect(api.post.mock.calls[2][1]).toEqual({ refreshToken: 'refresh-1' });
        expect((await getCredential(PLATFORM)).token).toBe(KEY);
        expect(output.join('\n')).not.toContain(KEY);
        expect(output.join('\n')).not.toContain('hunter2');
    });

    it('stores the key readable by this user only, and never in the project folder', async () => {
        await passwordLogin();

        expect((await fs.stat(credentialsPath())).mode & 0o777).toBe(0o600);
        expect(await fs.readdir(process.cwd())).toEqual([]);
        expect(await fs.readFile(credentialsPath(), 'utf8')).not.toContain('hunter2');
    });

    it('asks for admin access only when told to', async () => {
        api.post.mockImplementation(async (url) => (url === '/api/auth/login' ? LOGIN_REPLY : NEW_KEY));
        await authLogin({ email: 'me@example.com', passwordStdin: true, admin: true });
        expect(api.post.mock.calls[1][1].scopes).toEqual(['read', 'write', 'admin']);
    });

    it('replaces the key this machine made before', async () => {
        await saveCredential(PLATFORM, { token: 'sra_live_old', keyId: 'key-1', createdByCli: true });
        await passwordLogin();
        expect(api.delete).toHaveBeenCalledWith('/api/auth/keys/key-1', expect.anything());
    });

    it('closes the session even when the key cannot be created', async () => {
        api.post.mockImplementation(async (url) => {
            if (url === '/api/auth/login') return LOGIN_REPLY;
            if (url === '/api/auth/keys') throw new Error('boom');
            return {};
        });
        await authLogin({ email: 'me@example.com', passwordStdin: true });

        expect(api.post.mock.calls.at(-1)[0]).toBe('/api/auth/logout');
        expect(await getCredential(PLATFORM)).toBeNull();
        expect(process.exitCode).toBe(1);
    });

    it('sends no password to a host it does not trust', async () => {
        await authLogin({ email: 'me@example.com', passwordStdin: true, backendUrl: 'https://evil.example.com' });

        expect(api.post).not.toHaveBeenCalled();
        expect(process.exitCode).toBe(1);
    });

    it('accepts an existing key with --with-token after checking it', async () => {
        input.value = `${KEY}\n`.trim();
        api.get.mockResolvedValue({ email: 'oauth@example.com' });
        const isTTY = process.stdin.isTTY;
        process.stdin.isTTY = false;
        await authLogin({ withToken: true });
        process.stdin.isTTY = isTTY;

        expect(await getCredential(PLATFORM)).toMatchObject({ token: KEY, email: 'oauth@example.com', createdByCli: false });
    });
});

describe('sra auth logout', () => {
    it('revokes the key it created and forgets it', async () => {
        await saveCredential(PLATFORM, { token: KEY, keyId: 'key-1', createdByCli: true });
        await authLogout({});

        expect(api.delete).toHaveBeenCalledWith('/api/auth/keys/current', expect.objectContaining({ headers: { Authorization: `Bearer ${KEY}` } }));
        expect(await getCredential(PLATFORM)).toBeNull();
    });

    it('leaves a pasted key alone on the platform, which may be used elsewhere', async () => {
        await saveCredential(PLATFORM, { token: KEY, createdByCli: false });
        await authLogout({});

        expect(api.delete).not.toHaveBeenCalled();
        expect(await getCredential(PLATFORM)).toBeNull();
    });
});

describe('which credential is used', () => {
    it('prefers the environment, then the project file, then the stored login', async () => {
        await saveCredential(PLATFORM, { token: 'stored' });
        expect(await resolveAuth({}, PLATFORM)).toEqual({ token: 'stored', source: 'stored' });
        expect(await resolveAuth({ token: 'file' }, PLATFORM)).toEqual({ token: 'file', source: 'project' });
        process.env.SRA_API_KEY = 'env';
        expect(await resolveAuth({ token: 'file' }, PLATFORM)).toEqual({ token: 'env', source: 'env' });
    });

    it('never offers a stored key to a different platform', async () => {
        await saveCredential(PLATFORM, { token: 'stored' });
        expect(await resolveAuth({}, 'https://other.example.com')).toEqual({});
    });

    it('ignores a variable an editor left unexpanded', () => {
        process.env.SRA_API_KEY = '${SRA_API_KEY}';
        expect(envToken()).toBeUndefined();
        process.env.SRA_API_KEY = '';
        expect(envToken()).toBeUndefined();
    });

    it('does not copy the stored login into the project file', async () => {
        await saveCredential(PLATFORM, { token: 'stored' });
        await configManager.save({ analysisId: 'a1' });
        expect(await fs.readFile('sra.config.json', 'utf8')).not.toContain('stored');
    });

    it('keeps the project file\'s own token when the environment overrides it', async () => {
        await fs.writeFile('sra.config.json', JSON.stringify({ token: 'file-token' }));
        process.env.SRA_API_KEY = 'env-token';
        configManager.reset();
        await configManager.save({ analysisId: 'a1' });

        const saved = JSON.parse(await fs.readFile('sra.config.json', 'utf8'));
        expect(saved.token).toBe('file-token');
    });

    it('reports when nothing is signed in', async () => {
        await authStatus({});
        expect(process.exitCode).toBe(1);
        expect(api.get).not.toHaveBeenCalled();
    });
});
