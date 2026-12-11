import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import crypto from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const api = { get: jest.fn(), post: jest.fn(), delete: jest.fn() };
const browser = { opened: [], onOpen: null };

jest.unstable_mockModule('../src/api/api-client.js', () => ({
    api,
    describeError: (e) => e.message,
    statusOf: (e) => e?.response?.status ?? null,
    isTrustedHost: (url) => new URL(url).origin === 'https://sra-backend-six.vercel.app'
}));
jest.unstable_mockModule('../src/utils/stdin.js', () => ({ readStdin: async () => '' }));

// The real listener and PKCE; only the act of starting a browser is replaced, by one that "approves".
const real = await import('../src/lib/browser-login.js');
jest.unstable_mockModule('../src/lib/browser-login.js', () => ({
    ...real,
    openBrowser: async (url) => {
        browser.opened.push(url);
        await browser.onOpen?.(new URL(url));
        return true;
    }
}));

const { authLogin } = await import('../src/commands/auth.js');
const { getCredential, saveCredential } = await import('../src/config/credentials.js');
const { configManager } = await import('../src/config/config-manager.js');
const { logger } = await import('../src/utils/logger.js');

const PLATFORM = 'https://sra-backend-six.vercel.app';
const APPROVE_PAGE = 'https://sra-xi.vercel.app/cli/authorize';
const NEW_KEY = { id: 'key-9', rawKey: 'sra_live_new', scopes: ['read', 'write'], expiresAt: '2027-03-01T00:00:00Z' };

const originalCwd = process.cwd();
let output;
let redeemed;

/** The browser, once the person has approved: the website sends them back to the CLI's port. */
const approveWith = (code = 'one-time-code') => async (url) => {
    const port = url.searchParams.get('port');
    const state = url.searchParams.get('state');
    await fetch(`http://127.0.0.1:${port}/callback?code=${code}&state=${state}`);
};

beforeEach(async () => {
    process.env.SRA_CONFIG_HOME = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-browser-home-'));
    process.chdir(await fs.mkdtemp(path.join(os.tmpdir(), 'sra-browser-cwd-')));
    delete process.env.SRA_API_KEY;
    delete process.env.SRA_TOKEN;
    delete process.env.SRA_BACKEND_URL;
    configManager.reset();
    browser.opened = [];
    browser.onOpen = approveWith();
    redeemed = null;
    api.get.mockReset().mockImplementation(async (url) => {
        if (url === '/api/auth/cli/config') return { authorizeUrl: APPROVE_PAGE };
        if (url === '/api/auth/me') return { email: 'google.user@example.com' };
        return {};
    });
    api.post.mockReset().mockImplementation(async (url, body) => {
        if (url === '/api/auth/cli/token') { redeemed = body; return NEW_KEY; }
        return {};
    });
    api.delete.mockReset().mockResolvedValue({});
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

describe('sra auth login --browser', () => {
    it('signs in without a password and stores the key the browser approval produced', async () => {
        await authLogin({ browser: true });

        expect(process.exitCode).toBeUndefined();
        expect(await getCredential(PLATFORM)).toMatchObject({
            token: 'sra_live_new', keyId: 'key-9', email: 'google.user@example.com', createdByCli: true
        });
        expect(api.post).not.toHaveBeenCalledWith('/api/auth/login', expect.anything(), expect.anything());
        expect(output.join('\n')).toMatch(/Signed in to .* as google\.user@example\.com/);
    });

    it('proves possession: the verifier sent to redeem hashes to the challenge in the opened link, and is not in the link', async () => {
        await authLogin({ browser: true });

        const url = new URL(browser.opened[0]);
        const challenge = url.searchParams.get('challenge');
        expect(redeemed.code).toBe('one-time-code');
        expect(crypto.createHash('sha256').update(redeemed.verifier).digest('base64url')).toBe(challenge);
        expect(browser.opened[0]).not.toContain(redeemed.verifier);
    });

    it('asks the website for read and write by default, a year at most, with this machine as the key name', async () => {
        await authLogin({ browser: true });
        const url = new URL(browser.opened[0]);
        expect(url.origin + url.pathname).toBe(APPROVE_PAGE);
        expect(url.searchParams.get('scopes')).toBe('read,write');
        expect(url.searchParams.get('days')).toBe('90');
        expect(url.searchParams.get('name')).toMatch(/^sra-cli on /);
    });

    it('asks for admin only when --admin is given, and honours --name and --expires-in', async () => {
        await authLogin({ browser: true, admin: true, name: 'ci laptop', expiresIn: '30' });
        const url = new URL(browser.opened[0]);
        expect(url.searchParams.get('scopes')).toBe('read,write,admin');
        expect(url.searchParams.get('name')).toBe('ci laptop');
        expect(url.searchParams.get('days')).toBe('30');
    });

    it('refuses a lifetime over a year before opening anything', async () => {
        await authLogin({ browser: true, expiresIn: '400' });
        expect(process.exitCode).toBe(1);
        expect(browser.opened).toEqual([]);
        expect(output.join('\n')).toMatch(/at most 365 days/);
    });

    it('replaces this machine\'s earlier key, revoking it with itself', async () => {
        await saveCredential(PLATFORM, { token: 'sra_live_old', keyId: 'key-1', email: 'old@example.com', createdByCli: true });
        await authLogin({ browser: true });
        expect(api.delete).toHaveBeenCalledWith('/api/auth/keys/current', expect.objectContaining({
            headers: { Authorization: 'Bearer sra_live_old' }
        }));
        expect((await getCredential(PLATFORM)).token).toBe('sra_live_new');
    });

    it('leaves a key the person pasted by hand alone', async () => {
        await saveCredential(PLATFORM, { token: 'sra_live_mine', keyId: null, email: 'me@example.com', createdByCli: false });
        await authLogin({ browser: true });
        expect(api.delete).not.toHaveBeenCalled();
    });

    it('stores nothing and redeems nothing when the person declines', async () => {
        browser.onOpen = async (url) => {
            const port = url.searchParams.get('port');
            await fetch(`http://127.0.0.1:${port}/callback?error=access_denied&state=${url.searchParams.get('state')}`);
        };
        await authLogin({ browser: true });

        expect(process.exitCode).toBe(1);
        expect(redeemed).toBeNull();
        expect(await getCredential(PLATFORM)).toBeNull();
        expect(output.join('\n')).toMatch(/not approved/);
    });

    it('times out without storing anything', async () => {
        browser.onOpen = null;
        await authLogin({ browser: true, timeoutMs: 50 });
        expect(process.exitCode).toBe(1);
        expect(await getCredential(PLATFORM)).toBeNull();
        expect(output.join('\n')).toMatch(/Timed out/);
    });

    it('prints the link instead of opening a browser with --no-open', async () => {
        browser.onOpen = null;
        const pending = authLogin({ browser: true, open: false, timeoutMs: 2000 });
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(browser.opened).toEqual([]);
        const printed = output.join('\n');
        const link = printed.match(/https:\/\/sra-xi\.vercel\.app\/cli\/authorize\?\S+/)?.[0];
        expect(link).toBeTruthy();
        await approveWith()(new URL(link));
        await pending;
        expect((await getCredential(PLATFORM)).token).toBe('sra_live_new');
    });

    it('refuses an approval page that is not https', async () => {
        api.get.mockImplementation(async (url) => (url === '/api/auth/cli/config' ? { authorizeUrl: 'http://evil.example/cli/authorize' } : {}));
        await authLogin({ browser: true });
        expect(process.exitCode).toBe(1);
        expect(browser.opened).toEqual([]);
        expect(output.join('\n')).toMatch(/HTTPS/);
    });

    it('does not talk to a platform it does not trust', async () => {
        await authLogin({ browser: true, backendUrl: 'https://evil.example' });
        expect(process.exitCode).toBe(1);
        expect(api.get).not.toHaveBeenCalled();
    });
});

describe('choosing how to sign in', () => {
    it('without a terminal and without a flag, names every option, browser first', async () => {
        await authLogin({});
        expect(process.exitCode).toBe(1);
        expect(output.join('\n')).toMatch(/--browser, --with-token, or --password-stdin with --email/);
    });

    it('points a failed password at the browser option', async () => {
        const rejected = Object.assign(new Error('Unauthorized'), { response: { status: 401 } });
        api.post.mockRejectedValue(rejected);
        await authLogin({ email: 'a@example.com', passwordStdin: true });
        expect(process.exitCode).toBe(1);
        expect(output.join('\n')).toMatch(/sra auth login --browser/);
    });
});

describe('the sign-in menu', () => {
    it('is shown with a terminal and no flag, with the browser first, and its answer decides the method', async () => {
        const inquirer = (await import('inquirer')).default;
        const registered = Object.keys(inquirer.prompt.prompts);
        let asked;
        const prompt = jest.spyOn(inquirer, 'prompt').mockImplementation(async ([question]) => {
            asked = question;
            return { answer: 'browser' };
        });
        const tty = [process.stdin.isTTY, process.stdout.isTTY];
        process.stdin.isTTY = true;
        process.stdout.isTTY = true;
        try {
            await authLogin({});
        } finally {
            [process.stdin.isTTY, process.stdout.isTTY] = tty;
            prompt.mockRestore();
        }

        expect(registered).toContain(asked.type);
        expect(asked.choices.map((c) => c.value)).toEqual(['browser', 'password', 'token']);
        expect(browser.opened).toHaveLength(1);
        expect((await getCredential(PLATFORM)).token).toBe('sra_live_new');
    });
});
