import os from 'os';
import inquirer from 'inquirer';
import { api, describeError, isTrustedHost, statusOf } from '../api/api-client.js';
import { configManager } from '../config/config-manager.js';
import { credentialsPath, deleteCredential, getCredential, resolveAuth, saveCredential } from '../config/credentials.js';
import { resolveBackendUrl } from '../lib/url.js';
import { logger } from '../utils/logger.js';
import { readStdin } from '../utils/stdin.js';

const DEFAULT_KEY_DAYS = 90;

const fail = (message, details = null) => {
    logger.error(message, details);
    process.exitCode = 1;
};

const ask = async (question) => (await inquirer.prompt([{ ...question, name: 'answer' }])).answer;

const keyName = () => `sra-cli on ${os.hostname()}`.slice(0, 100);

const isInteractive = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

async function platform(options) {
    const config = await configManager.load();
    return { config, backendUrl: resolveBackendUrl(config, options.backendUrl) };
}

/** The refresh token the login reply set as a cookie, so the session can be closed again. */
const refreshTokenFrom = (response) => {
    const cookies = [response?.headers?.['set-cookie']].flat().filter(Boolean);
    const match = cookies.map((c) => /^refreshToken=([^;]+)/.exec(c)).find(Boolean);
    return match ? decodeURIComponent(match[1]) : null;
};

async function loginWithKey(backendUrl) {
    const token = (process.stdin.isTTY
        ? await ask({ type: 'password', message: 'Paste your API key:', mask: '*' })
        : await readStdin()).trim();
    if (!token.startsWith('sra_live_')) {
        throw new Error('That is not an SRA API key (they start with sra_live_). Create one in the web app under Settings.');
    }
    const user = await api.get('/api/auth/me', { baseURL: backendUrl, headers: { Authorization: `Bearer ${token}` } });
    return { token, email: user.email, keyId: null, createdByCli: false };
}

async function loginWithPassword(backendUrl, options, previous) {
    if (!options.passwordStdin && !isInteractive()) {
        throw new Error('No terminal to ask for a password. Use --password-stdin with --email, or --with-token.');
    }
    const email = options.email
        || (options.passwordStdin ? null : await ask({ type: 'input', message: 'Email:' }));
    if (!email) throw new Error('--password-stdin needs --email.');
    const password = options.passwordStdin
        ? await readStdin()
        : await ask({ type: 'password', message: 'Password:', mask: '*' });

    const login = await api.post('/api/auth/login', { email: email.trim(), password }, {
        baseURL: backendUrl, anonymous: true, fullResponse: true
    });
    const session = { baseURL: backendUrl, headers: { Authorization: `Bearer ${login.data.token}` } };
    const refreshToken = refreshTokenFrom(login);

    try {
        const scopes = options.admin ? ['read', 'write', 'admin'] : ['read', 'write'];
        const days = Number(options.expiresIn) || DEFAULT_KEY_DAYS;
        const key = await api.post('/api/auth/keys', { name: options.name || keyName(), scopes, expiresInDays: days }, session);

        // Signing in again replaces this machine's key rather than piling them up.
        if (previous?.createdByCli && previous.keyId) {
            await api.delete(`/api/auth/keys/${previous.keyId}`, session).catch(() => {});
        }
        return {
            token: key.rawKey,
            keyId: key.id,
            email: login.data.user?.email || email.trim(),
            scopes: key.scopes,
            expiresAt: key.expiresAt,
            createdByCli: true
        };
    } finally {
        // The password session existed only to mint the key.
        if (refreshToken) {
            await api.post('/api/auth/logout', { refreshToken }, session)
                .catch(() => logger.warn('Could not close the sign-in session; revoke it under Settings if you wish.'));
        }
    }
}

/**
 * Sign in to the platform and keep an API key for this machine.
 *
 * @param {{ email?: string, passwordStdin?: boolean, withToken?: boolean, admin?: boolean,
 *           name?: string, expiresIn?: string, backendUrl?: string, json?: boolean }} [options]
 */
export async function authLogin(options = {}) {
    logger.setJsonMode(options.json);
    const { config, backendUrl } = await platform(options);

    if (!isTrustedHost(backendUrl)) {
        return fail(
            `Refusing to send credentials to ${backendUrl}.`,
            'It must use HTTPS and be a known host. For a self-hosted platform set SRA_TRUSTED_HOSTS to its hostname.'
        );
    }

    const previous = await getCredential(backendUrl);
    let credential;
    try {
        credential = options.withToken
            ? await loginWithKey(backendUrl)
            : await loginWithPassword(backendUrl, options, previous);
    } catch (error) {
        if (!options.withToken && statusOf(error) === 401) {
            return fail('Sign-in failed', 'Wrong email or password. If you sign in with Google or GitHub, create a key in the web app under Settings and use `sra auth login --with-token`.');
        }
        return fail('Sign-in failed', error.response ? describeError(error) : error.message);
    }

    await saveCredential(backendUrl, { ...credential, savedAt: new Date().toISOString() });

    logger.success(`Signed in to ${backendUrl} as ${credential.email}`);
    if (credential.createdByCli) {
        logger.info(`API key with ${credential.scopes.join(', ')} access, valid until ${new Date(credential.expiresAt).toLocaleDateString()}.`);
    }
    logger.info(`Stored in ${credentialsPath()}`);
    const { source } = await resolveAuth(config, backendUrl);
    if (source !== 'stored') {
        logger.warn(`${source === 'env' ? 'SRA_API_KEY/SRA_TOKEN' : 'The token in sra.config.json'} takes priority over this login while it is set.`);
    }
    if (options.json) {
        logger.json({ backendUrl, email: credential.email, scopes: credential.scopes ?? null, expiresAt: credential.expiresAt ?? null });
    }
}

/**
 * Forget this machine's key, revoking it on the platform when the CLI created it.
 *
 * @param {{ backendUrl?: string, json?: boolean }} [options]
 */
export async function authLogout(options = {}) {
    logger.setJsonMode(options.json);
    const { backendUrl } = await platform(options);
    const stored = await getCredential(backendUrl);

    if (!stored) {
        logger.info(`Not signed in to ${backendUrl}.`);
        if (options.json) logger.json({ backendUrl, signedOut: false });
        return;
    }

    let revoked = false;
    if (stored.createdByCli) {
        try {
            await api.delete('/api/auth/keys/current', { baseURL: backendUrl, headers: { Authorization: `Bearer ${stored.token}` } });
            revoked = true;
        } catch (error) {
            if (statusOf(error) === 401) {
                revoked = true; // Already revoked or expired.
            } else {
                logger.warn(`The key could not be revoked (${describeError(error)}). Revoke it in the web app under Settings.`);
            }
        }
    }

    await deleteCredential(backendUrl);
    logger.success(revoked ? 'Signed out and revoked this machine\'s API key.' : 'Signed out. The key itself is still valid.');
    if (options.json) logger.json({ backendUrl, signedOut: true, revoked });
}

/**
 * Who the CLI is acting as, and where that identity comes from.
 *
 * @param {{ backendUrl?: string, json?: boolean }} [options]
 */
export async function authStatus(options = {}) {
    logger.setJsonMode(options.json);
    const { config, backendUrl } = await platform(options);
    const { token, source } = await resolveAuth(config, backendUrl);

    if (!token) {
        if (options.json) logger.json({ backendUrl, signedIn: false });
        return fail(`Not signed in to ${backendUrl}.`, 'Run `sra auth login`.');
    }

    let user;
    try {
        user = await api.get('/api/auth/me', { baseURL: backendUrl });
    } catch (error) {
        if (options.json) logger.json({ backendUrl, signedIn: false, source });
        return fail('The current credential does not work', describeError(error));
    }

    const stored = source === 'stored' ? await getCredential(backendUrl) : null;
    const from = { env: 'SRA_API_KEY / SRA_TOKEN', project: 'sra.config.json', stored: credentialsPath() }[source];
    logger.success(`Signed in to ${backendUrl} as ${user.email}`);
    logger.info(`Credential from ${from}`);
    if (stored?.scopes) logger.info(`Access: ${stored.scopes.join(', ')}, until ${new Date(stored.expiresAt).toLocaleDateString()}`);
    if (options.json) {
        logger.json({ backendUrl, signedIn: true, source, email: user.email, userId: user.id, scopes: stored?.scopes ?? null });
    }
}
