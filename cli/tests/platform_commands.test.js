import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { Command } from 'commander';

const calls = [];
const replies = {};
const record = (method) => async (url, ...rest) => {
    const body = ['post', 'put', 'patch'].includes(method) ? rest[0] : undefined;
    calls.push({ method, url, body });
    const reply = replies[`${method} ${url}`];
    if (reply instanceof Error) throw reply;
    return { success: true, data: reply ?? {} };
};

jest.unstable_mockModule('../src/api/api-client.js', () => ({
    api: Object.fromEntries(['get', 'post', 'put', 'patch', 'delete'].map((m) => [m, record(m)])),
    describeError: (e) => e.message,
    statusOf: () => null,
    isTrustedHost: () => true
}));

const { registerPlatformCommands } = await import('../src/commands/platform/index.js');
const { completionScript } = await import('../src/lib/completion.js');
const { logger } = await import('../src/utils/logger.js');

const build = () => {
    const program = new Command().name('sra').exitOverride();
    const projects = program.command('projects').option('--json').action(() => {});
    const providers = program.command('providers').option('--json').action(() => {});
    registerPlatformCommands(program, { projects, providers });
    return program;
};
const run = (line) => build().parseAsync(line.split(' '), { from: 'user' });

const ID = '11111111-1111-4111-8111-111111111111';
let stdout;
let stderr;

beforeEach(() => {
    calls.length = 0;
    for (const key of Object.keys(replies)) delete replies[key];
    stdout = [];
    stderr = [];
    jest.spyOn(console, 'log').mockImplementation((...a) => stdout.push(a.join(' ')));
    jest.spyOn(console, 'error').mockImplementation((...a) => stderr.push(a.join(' ')));
    process.exitCode = undefined;
});

afterEach(() => {
    logger.setJsonMode(false);
    process.exitCode = undefined;
});

/** Each command line, and the one request it must make. */
const CASES = [
    ['keys revoke k1 --yes', 'delete', '/api/auth/keys/k1'],
    ['auth revoke-session s1 --yes', 'delete', '/api/auth/sessions/s1'],
    ['projects create Demo', 'post', '/api/projects', { name: 'Demo' }],
    ['projects rename p1 New', 'put', '/api/projects/p1', { name: 'New' }],
    ['projects delete p1 --yes', 'delete', '/api/projects/p1'],
    ['projects invite p1 --role viewer', 'post', '/api/projects/p1/invites', { role: 'VIEWER' }],
    ['projects accept https://x.test/projects/invite#tok', 'post', '/api/projects/invites/accept', { token: 'tok' }],
    ['projects role p1 m1 viewer', 'patch', '/api/projects/p1/members/m1', { role: 'VIEWER' }],
    ['projects remove-member p1 m1 --yes', 'delete', '/api/projects/p1/members/m1'],
    [`analysis delete ${ID} --yes`, 'delete', `/api/analyze/${ID}`],
    [`analysis finalize ${ID} --yes`, 'post', `/api/analyze/${ID}/finalize`, {}],
    [`analysis regenerate ${ID} --notes clearer`, 'post', `/api/analyze/${ID}/regenerate`, { improvementNotes: 'clearer' }],
    [`analysis auto-fix I1 -a ${ID}`, 'post', `/api/analyze/${ID}/auto-fix`, { issueId: 'I1' }],
    [`baseline submit ${ID}`, 'post', `/api/analyze/${ID}/baseline/submit`, {}],
    [`baseline approve ${ID}`, 'post', `/api/analyze/${ID}/baseline/review`, { decision: 'APPROVE' }],
    [`baseline request-changes ${ID} -n why`, 'post', `/api/analyze/${ID}/baseline/review`, { decision: 'REQUEST_CHANGES', notes: 'why' }],
    [`comments resolve c1 -a ${ID}`, 'patch', `/api/collab/${ID}/comments/c1`, { status: 'RESOLVED' }],
    [`comments delete c1 -a ${ID} --yes`, 'delete', `/api/collab/${ID}/comments/c1`],
    ['teams delete t1 --yes', 'delete', '/api/teams/t1'],
    ['teams leave t1 --yes', 'post', '/api/teams/t1/leave', {}],
    ['teams role t1 m1 admin', 'patch', '/api/teams/t1/members/m1', { role: 'ADMIN' }],
    ['teams add-project t1 p1', 'post', '/api/teams/t1/projects', { projectId: 'p1' }],
    ['teams remove-project t1 p1', 'delete', '/api/teams/t1/projects/p1'],
    ['orgs role acme u1 approver', 'patch', '/api/organizations/acme/members/u1', { role: 'APPROVER' }],
    ['orgs transfer acme u1 --yes', 'post', '/api/organizations/acme/transfer-ownership', { userId: 'u1' }],
    ['orgs policy acme --require-org-keys on', 'put', '/api/organizations/acme', { policies: { requireOrgProviderKeys: true } }],
    ['orgs remove-key acme gemini --yes', 'delete', '/api/organizations/acme/keys/GEMINI'],
    ['orgs detach-team acme t1 --yes', 'delete', '/api/organizations/acme/teams/t1'],
    ['suites resolve s1 tr1', 'post', '/api/suites/s1/traces/tr1/resolve', { isSuspect: false }],
    ['providers remove openai --yes', 'delete', '/api/settings/provider-keys/OPENAI']
];

describe('platform commands call the right route', () => {
    it.each(CASES.map(([line, method, url, body = null]) => [line, method, url, body]))('sra %s', async (line, method, url, body) => {
        await run(line);

        expect(stderr).toEqual([]);
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ method, url });
        // Unset options travel as undefined and are dropped from the JSON body.
        if (body) expect(JSON.parse(JSON.stringify(calls[0].body))).toEqual(body);
    });

    it('does not let an argument change the route', async () => {
        await run('teams remove-project t1 ../../x');
        expect(calls[0].url).toBe('/api/teams/t1/projects/..%2F..%2Fx');
    });
});

describe('safety and output', () => {
    it.each([
        'projects delete p1', 'teams delete t1', 'orgs delete acme', 'keys revoke k1', `analysis delete ${ID}`
    ])('sra %s does nothing without confirmation', async (line) => {
        const isTTY = process.stdin.isTTY;
        process.stdin.isTTY = false;
        await run(line);
        process.stdin.isTTY = isTTY;

        expect(calls).toEqual([]);
        expect(process.exitCode).toBe(1);
        expect(stderr.join(' ')).toContain('--yes');
    });

    it('prints only JSON on stdout with --json, even when given to the parent command', async () => {
        replies['get /api/projects/p1/members'] = { owner: null, members: [] };
        await run('projects --json members p1');
        expect(JSON.parse(stdout.join('\n'))).toEqual({ owner: null, members: [] });
    });

    it('exits 1 with the reason when the platform refuses', async () => {
        replies['get /api/teams'] = new Error('Forbidden');
        await run('teams list');
        expect(process.exitCode).toBe(1);
        expect(stderr.join(' ')).toContain('Forbidden');
    });

    it('rejects a role the platform does not have before calling it', async () => {
        await run('teams role t1 m1 boss');
        expect(calls).toEqual([]);
        expect(process.exitCode).toBe(1);
    });

    it('reports an evolve preview without claiming a new version', async () => {
        replies[`post /api/analyze/${ID}/evolve`] = { preview: true, idPreservationReport: { preservedCount: 4, sourceCount: 4 } };
        await run(`analysis evolve ${ID} --change sms --dry-run`);
        expect(stdout.join(' ')).toContain('nothing was saved. 4 of 4 requirement ids kept');
        expect(calls[0].body).toEqual({ changeRequest: 'sms', dryRun: true });
    });
});

describe('shell completion', () => {
    it.each(['bash', 'zsh', 'fish'])('lists commands and their subcommands for %s', (shell) => {
        const script = completionScript(build(), shell);
        for (const word of ['auth', 'login', 'orgs', 'set-key', 'completion']) expect(script).toContain(word);
    });

    it('rejects an unknown shell', () => {
        expect(() => completionScript(build(), 'tcsh')).toThrow('bash, zsh, fish');
    });
});
