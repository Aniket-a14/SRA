import fs from 'fs/promises';
import os from 'os';
import path from 'path';

/**
 * Where `sra auth login` keeps a key: one file per user, outside every repository, readable
 * only by that user. Entries are keyed by platform origin, so a key is only ever offered to
 * the platform that issued it, whatever URL a project config names.
 */
export function credentialsPath() {
    const dir = process.env.SRA_CONFIG_HOME
        || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'sra');
    return path.join(dir, 'credentials.json');
}

const originOf = (backendUrl) => {
    try {
        return new URL(backendUrl).origin;
    } catch {
        return null;
    }
};

/** A variable that is empty, or still the literal `${NAME}` an editor failed to expand. */
const usable = (value) => (value && !/^\$\{.*\}$/.test(value.trim()) ? value.trim() : undefined);

export const envToken = () => usable(process.env.SRA_TOKEN) || usable(process.env.SRA_API_KEY);

async function readAll() {
    let text;
    try {
        text = await fs.readFile(credentialsPath(), 'utf-8');
    } catch (error) {
        if (error.code === 'ENOENT') return {};
        throw error;
    }
    try {
        return JSON.parse(text);
    } catch {
        return {};
    }
}

async function writeAll(entries) {
    const target = credentialsPath();
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    // Written aside and renamed: the secret never sits in a file with wider permissions, and
    // an interrupted write cannot leave half a file behind.
    const temp = `${target}.${process.pid}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify(entries, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(temp, target);
}

export async function getCredential(backendUrl) {
    const origin = originOf(backendUrl);
    return origin ? (await readAll())[origin] || null : null;
}

export async function saveCredential(backendUrl, credential) {
    await writeAll({ ...(await readAll()), [originOf(backendUrl)]: credential });
}

export async function deleteCredential(backendUrl) {
    const entries = await readAll();
    delete entries[originOf(backendUrl)];
    await writeAll(entries);
}

/**
 * The token a request to `backendUrl` should carry.
 *
 * @returns {Promise<{ token?: string, source?: 'env'|'project'|'stored' }>}
 */
export async function resolveAuth(config, backendUrl) {
    const fromEnv = envToken();
    if (fromEnv) return { token: fromEnv, source: 'env' };
    if (config?.token) return { token: config.token, source: 'project' };
    const stored = await getCredential(backendUrl);
    return stored?.token ? { token: stored.token, source: 'stored' } : {};
}
