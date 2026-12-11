import crypto from 'crypto';
import http from 'http';
import { spawn } from 'child_process';

/**
 * The pieces of `sra auth login --browser`: PKCE values, the one-shot listener on 127.0.0.1 the
 * website sends the person back to, and opening the browser. The sign-in itself is in
 * commands/auth.js; the server side is backend/src/services/auth/cliLoginService.js.
 */

export const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

const sha256Base64Url = (value) => crypto.createHash('sha256').update(value).digest('base64url');

/** A fresh verifier, the challenge the website gets instead, and a state to match the reply to this run. */
export function makePkce() {
    const verifier = crypto.randomBytes(32).toString('base64url');
    return {
        verifier,
        challenge: sha256Base64Url(verifier),
        state: crypto.randomBytes(16).toString('hex')
    };
}

/**
 * The address to open. Everything here is shown on the approval page; nothing secret goes in it:
 * the challenge is a hash, and the verifier stays in this process.
 */
export function buildAuthorizeUrl(authorizeUrl, { port, state, challenge, name, scopes, days }) {
    const url = new URL(authorizeUrl);
    url.searchParams.set('port', String(port));
    url.searchParams.set('state', state);
    url.searchParams.set('challenge', challenge);
    url.searchParams.set('name', name);
    url.searchParams.set('scopes', scopes.join(','));
    url.searchParams.set('days', String(days));
    return url.toString();
}

/** Where the backend says approval happens. Plain http is accepted only for a local platform. */
export function checkAuthorizeUrl(value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        throw new Error('The platform returned an invalid sign-in address.');
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
        throw new Error(`Refusing to open ${url.origin}: the sign-in page must use HTTPS.`);
    }
    return url.toString();
}

/** Start the platform's default browser. Resolves false when there is none; the caller prints the link anyway. */
export function openBrowser(url, { platform = process.platform, spawnFn = spawn } = {}) {
    const [command, args] = platform === 'darwin' ? ['open', [url]]
        : platform === 'win32' ? ['cmd', ['/c', 'start', '""', url.replace(/&/g, '^&')]]
            : ['xdg-open', [url]];
    return new Promise((resolve) => {
        try {
            const child = spawnFn(command, args, { stdio: 'ignore', detached: true });
            child.once('error', () => resolve(false));
            child.once('spawn', () => {
                child.unref();
                resolve(true);
            });
        } catch {
            resolve(false);
        }
    });
}

const PAGE = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font:16px system-ui;max-width:32rem;margin:15vh auto;padding:0 1rem"><h1 style="font-size:1.25rem">${title}</h1><p>${body}</p></body>`;

/**
 * Listen once on 127.0.0.1 for the browser coming back from the approval page.
 * Only GET /callback with the right state counts; anything else (a port scanner, a page in
 * another tab, a rebinding attempt on a different Host) gets an error and does not end the wait.
 *
 * @returns {Promise<{ port: number, result: Promise<{ code: string }>, close: () => void }>}
 */
export function listenForCallback({ state, timeoutMs = LOGIN_TIMEOUT_MS }) {
    return new Promise((resolveListener, rejectListener) => {
        let settle;
        const result = new Promise((resolve, reject) => { settle = { resolve, reject }; });
        // The caller may never await `result` if opening the page throws first.
        result.catch(() => {});

        const server = http.createServer((req, res) => {
            const host = String(req.headers.host || '');
            const { port } = server.address();
            const url = new URL(req.url, `http://127.0.0.1:${port}`);
            const hostOk = host === `127.0.0.1:${port}` || host === `localhost:${port}`;
            const given = Buffer.from(url.searchParams.get('state') || '');
            const wanted = Buffer.from(state);

            if (req.method !== 'GET' || url.pathname !== '/callback' || !hostOk
                || given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) {
                res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(PAGE('Not the SRA sign-in', 'This address is only used by `sra auth login`. You can close this tab.'));
                return;
            }

            const error = url.searchParams.get('error');
            const code = url.searchParams.get('code');
            res.writeHead(error || !code ? 400 : 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            if (error || !code) {
                res.end(PAGE('Sign-in cancelled', 'Nothing was approved. Return to the terminal.'));
                settle.reject(new Error(error === 'access_denied' ? 'The sign-in was not approved in the browser.' : 'The browser sent back no sign-in code.'));
            } else {
                res.end(PAGE('You are signed in to SRA', 'Return to the terminal. You can close this tab.'));
                settle.resolve({ code });
            }
        });

        const timer = setTimeout(() => {
            settle.reject(new Error('Timed out waiting for approval in the browser. Run `sra auth login --browser` to try again.'));
        }, timeoutMs);
        timer.unref?.();

        const close = () => {
            clearTimeout(timer);
            server.close();
            server.closeAllConnections?.();
        };
        result.then(close, close);

        server.once('error', rejectListener);
        server.listen(0, '127.0.0.1', () => {
            resolveListener({ port: server.address().port, result, close });
        });
    });
}
