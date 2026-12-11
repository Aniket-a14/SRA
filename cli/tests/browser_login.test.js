import { describe, it, expect } from '@jest/globals';
import crypto from 'crypto';
import http from 'http';
import {
    buildAuthorizeUrl, checkAuthorizeUrl, listenForCallback, makePkce, openBrowser
} from '../src/lib/browser-login.js';

// http.get, not fetch: fetch forbids setting Host, and a foreign Host is one of the cases under test.
const get = (port, path, headers = {}) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
});

describe('makePkce', () => {
    it('hashes the verifier into the challenge and never reuses values', () => {
        const a = makePkce();
        const b = makePkce();
        expect(a.challenge).toBe(crypto.createHash('sha256').update(a.verifier).digest('base64url'));
        expect(a.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(a.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
        expect(a.verifier).not.toBe(b.verifier);
        expect(a.state).not.toBe(b.state);
    });
});

describe('buildAuthorizeUrl', () => {
    it('carries what the approval page shows, and never the verifier', () => {
        const { verifier, challenge, state } = makePkce();
        const url = new URL(buildAuthorizeUrl('https://sra.example/cli/authorize', {
            port: 41234, state, challenge, name: 'sra-cli on my laptop', scopes: ['read', 'write'], days: 90
        }));
        expect(url.origin + url.pathname).toBe('https://sra.example/cli/authorize');
        expect(Object.fromEntries(url.searchParams)).toEqual({
            port: '41234', state, challenge, name: 'sra-cli on my laptop', scopes: 'read,write', days: '90'
        });
        expect(url.toString()).not.toContain(verifier);
    });
});

describe('checkAuthorizeUrl', () => {
    it('accepts https and a local http platform, refuses everything else', () => {
        expect(checkAuthorizeUrl('https://sra-xi.vercel.app/cli/authorize')).toBe('https://sra-xi.vercel.app/cli/authorize');
        expect(checkAuthorizeUrl('http://localhost:3001/cli/authorize')).toBe('http://localhost:3001/cli/authorize');
        expect(() => checkAuthorizeUrl('http://sra.example/cli/authorize')).toThrow(/HTTPS/);
        expect(() => checkAuthorizeUrl('javascript:alert(1)')).toThrow();
        expect(() => checkAuthorizeUrl('not a url')).toThrow(/invalid/);
    });
});

describe('openBrowser', () => {
    const fakeSpawn = (outcome) => (command, args, options) => {
        const handlers = {};
        const child = { once: (event, fn) => { handlers[event] = fn; }, unref: () => {} };
        fakeSpawn.last = { command, args, options };
        queueMicrotask(() => handlers[outcome]?.(new Error('no browser')));
        return child;
    };

    it('uses the platform opener, detached and silent', async () => {
        await expect(openBrowser('https://x.test/a?b=1&c=2', { platform: 'darwin', spawnFn: fakeSpawn('spawn') })).resolves.toBe(true);
        expect(fakeSpawn.last.command).toBe('open');
        expect(fakeSpawn.last.args).toEqual(['https://x.test/a?b=1&c=2']);
        expect(fakeSpawn.last.options).toMatchObject({ stdio: 'ignore', detached: true });

        await openBrowser('https://x.test/', { platform: 'linux', spawnFn: fakeSpawn('spawn') });
        expect(fakeSpawn.last.command).toBe('xdg-open');

        await openBrowser('https://x.test/a?b=1&c=2', { platform: 'win32', spawnFn: fakeSpawn('spawn') });
        expect(fakeSpawn.last.command).toBe('cmd');
        expect(fakeSpawn.last.args.at(-1)).toBe('https://x.test/a?b=1^&c=2');
    });

    it('resolves false, not throws, when there is no browser to start', async () => {
        await expect(openBrowser('https://x.test/', { platform: 'linux', spawnFn: fakeSpawn('error') })).resolves.toBe(false);
        const throwing = () => { throw new Error('ENOENT'); };
        await expect(openBrowser('https://x.test/', { platform: 'linux', spawnFn: throwing })).resolves.toBe(false);
    });
});

describe('listenForCallback', () => {
    it('listens on loopback only and returns the code for the right state', async () => {
        const { state } = makePkce();
        const listener = await listenForCallback({ state, timeoutMs: 5000 });
        const reply = await get(listener.port, `/callback?code=abc123&state=${state}`);
        expect(reply.status).toBe(200);
        expect(reply.body).toContain('signed in');
        await expect(listener.result).resolves.toEqual({ code: 'abc123' });
    });

    it('ignores a wrong state, a wrong path and a foreign Host, and keeps waiting', async () => {
        const { state } = makePkce();
        const listener = await listenForCallback({ state, timeoutMs: 5000 });

        expect((await get(listener.port, '/callback?code=evil&state=nope')).status).toBe(400);
        expect((await get(listener.port, `/other?code=evil&state=${state}`)).status).toBe(400);
        expect((await get(listener.port, `/callback?code=evil&state=${state}`, { Host: 'evil.example' })).status).toBe(400);

        expect((await get(listener.port, `/callback?code=good&state=${state}`)).status).toBe(200);
        await expect(listener.result).resolves.toEqual({ code: 'good' });
    });

    it('rejects when the person declines in the browser', async () => {
        const { state } = makePkce();
        const listener = await listenForCallback({ state, timeoutMs: 5000 });
        const outcome = expect(listener.result).rejects.toThrow(/not approved/);
        expect((await get(listener.port, `/callback?error=access_denied&state=${state}`)).status).toBe(400);
        await outcome;
    });

    it('rejects when the browser comes back with neither a code nor an error', async () => {
        const { state } = makePkce();
        const listener = await listenForCallback({ state, timeoutMs: 5000 });
        const outcome = expect(listener.result).rejects.toThrow(/no sign-in code/);
        await get(listener.port, `/callback?state=${state}`);
        await outcome;
    });

    it('gives up after the timeout and frees the port', async () => {
        const listener = await listenForCallback({ state: makePkce().state, timeoutMs: 50 });
        await expect(listener.result).rejects.toThrow(/Timed out/);
        await expect(fetch(`http://127.0.0.1:${listener.port}/callback`)).rejects.toThrow();
    });

    it('picks a free port each time, so two logins can run side by side', async () => {
        const a = await listenForCallback({ state: makePkce().state, timeoutMs: 5000 });
        const b = await listenForCallback({ state: makePkce().state, timeoutMs: 5000 });
        expect(a.port).not.toBe(b.port);
        a.close();
        b.close();
    });
});
