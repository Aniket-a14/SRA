import fs from 'fs/promises';
import { authLogin, authLogout, authStatus } from '../auth.js';
import {
    confirm, day, del, done, get, post, print, route, sub, table, truncate
} from '../../lib/command-kit.js';

export function registerAccount(program) {
    const auth = program.command('auth').description('Sign in, sign out and manage this account\'s sessions');

    auth.command('login')
        .description('Sign in and store an API key for this machine')
        .option('--browser', 'approve in your browser (Google, GitHub or password accounts)')
        .option('--no-open', 'with --browser, print the link instead of opening it')
        .option('--email <email>', 'account email')
        .option('--password-stdin', 'read the password from stdin (for scripts)')
        .option('--with-token', 'paste or pipe an existing API key (a key made under Settings)')
        .option('--admin', 'allow deletes, invites and provider keys (default: read and write only)')
        .option('--name <name>', 'name of the API key to create')
        .option('--expires-in <days>', 'days until the key expires (default 90)')
        .option('--backend-url <url>', 'override the platform URL')
        .option('--json', 'machine-readable output')
        .action(authLogin);
    auth.command('logout')
        .description('Revoke this machine\'s key and forget it')
        .option('--backend-url <url>', 'override the platform URL')
        .option('--json', 'machine-readable output')
        .action(authLogout);
    auth.command('status')
        .alias('whoami')
        .description('Show who you are signed in as, and from where')
        .option('--backend-url <url>', 'override the platform URL')
        .option('--json', 'machine-readable output')
        .action(authStatus);
    program.command('whoami')
        .description('Short for `sra auth status`')
        .option('--json', 'machine-readable output')
        .action(authStatus);

    sub(auth, 'sessions', 'List signed-in devices', 'Could not list sessions', async (options) => {
        const sessions = await get('/api/auth/sessions');
        print(options, sessions, () => table(
            sessions.map((s) => [s.id, truncate(s.userAgent || 'unknown', 40), s.location || s.ipAddress || '—', day(s.lastUsedAt)]),
            ['ID', 'DEVICE', 'WHERE', 'LAST USED'],
            'No active sessions.'
        ));
    });
    sub(auth, 'revoke-session <id>', 'Sign a device out (needs --admin login)', 'Could not revoke the session', async (options, id) => {
        await confirm(`Sign out session ${id}?`, options);
        done(options, await del(route`/api/auth/sessions/${id}`), 'Session signed out.');
    }, [['-y, --yes', 'skip the confirmation']]);
    sub(auth, 'export', 'Download all the data held about your account', 'Could not export your data', async (options) => {
        const data = await get('/api/auth/me/export');
        if (!options.out) {
            process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
            return;
        }
        await fs.writeFile(options.out, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600, flag: options.force ? 'w' : 'wx' });
        done(options, { file: options.out }, `Wrote ${options.out}`);
    }, [['-o, --out <path>', 'write to a file instead of stdout'], ['--force', 'overwrite an existing file']]);

    const keys = program.command('keys').description('Manage platform API keys');
    sub(keys, 'list', 'List your API keys', 'Could not list keys', async (options) => {
        const items = await get('/api/auth/keys');
        print(options, items, () => table(
            items.map((k) => [k.id, truncate(k.name, 32), (k.scopes || []).join(','), day(k.lastUsed), day(k.expiresAt)]),
            ['ID', 'NAME', 'ACCESS', 'LAST USED', 'EXPIRES'],
            'No API keys.'
        ));
    });
    sub(keys, 'create <name>', 'Create a key, for CI for example (needs --admin login)', 'Could not create the key', async (options, name) => {
        const scopes = String(options.scopes).split(',').map((s) => s.trim()).filter(Boolean);
        const key = await post('/api/auth/keys', { name, scopes, expiresInDays: Number(options.expiresIn) });
        // The one time the key is readable, so it goes to stdout on its own line.
        print(options, key, () => {
            process.stderr.write('Copy this key now; it is not shown again.\n');
            process.stdout.write(`${key.rawKey}\n`);
        });
    }, [['--scopes <list>', 'read, write, admin', 'read,write'], ['--expires-in <days>', 'days until it expires', '90']]);
    sub(keys, 'revoke <id>', 'Revoke a key (needs --admin login)', 'Could not revoke the key', async (options, id) => {
        await confirm(`Revoke key ${id}? Anything using it stops working.`, options);
        done(options, await del(route`/api/auth/keys/${id}`), 'Key revoked.');
    }, [['-y, --yes', 'skip the confirmation']]);
}
