import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

// 1. Mock child_process and fs/promises using unstable_mockModule for ESM compliance
jest.unstable_mockModule('child_process', () => ({
    execFile: jest.fn((cmd, args, options, cb) => {
        if (typeof args === 'function') {
            cb = args;
        } else if (typeof options === 'function') {
            cb = options;
        }
        cb(null, { stdout: 'mock_stdout', stderr: '' });
    }),
    exec: jest.fn((cmd, options, cb) => {
        if (typeof options === 'function') {
            cb = options;
        }
        cb(null, { stdout: 'mock_stdout', stderr: '' });
    })
}));

jest.unstable_mockModule('fs/promises', () => {
    const mockFs = {
        access: jest.fn(() => Promise.resolve()),
        mkdir: jest.fn(() => Promise.resolve()),
        writeFile: jest.fn(() => Promise.resolve()),
        unlink: jest.fn(() => Promise.resolve()),
        stat: jest.fn(() => Promise.resolve({ size: 1024 * 1024 })),
        readFile: jest.fn(() => Promise.resolve(Buffer.from('mock_file_content'))),
        readdir: jest.fn(() => Promise.resolve([]))
    };
    return {
        ...mockFs,
        default: mockFs
    };
});

// 2. Dynamically import the mocked modules and backupService
const { execFile } = await import('child_process');
const { default: backupService, parseExtensions, parsePolicyRoles, findUnparsedExtensionStatements, countTocTables } = await import('../../src/services/backupService.js');

const POOLER = 'postgresql://postgres.testref:pwd@aws-1.supabase.com:6543/postgres?pgbouncer=true';
const DIRECT = 'postgresql://postgres.testref:pwd@aws-1.supabase.com:5432/postgres';

describe('BackupService Unit Tests', () => {
    let originalEnv;
    let originalPlatform;

    beforeEach(() => {
        originalEnv = { ...process.env };
        originalPlatform = process.platform;
        jest.clearAllMocks();
        Object.defineProperty(process, 'platform', { value: 'linux' });

        jest.spyOn(backupService, 'logBackupMetadata').mockImplementation(() => Promise.resolve());
        jest.spyOn(backupService, 'calculateChecksum').mockImplementation(() => Promise.resolve('mock_checksum'));
        // Covered by its own describe block below; stubbed here so the argument assertions
        // see only the pg_dump call itself.
        jest.spyOn(backupService, 'assertDumpClientIsCompatible').mockResolvedValue(undefined);
    });

    afterEach(() => {
        process.env = originalEnv;
        Object.defineProperty(process, 'platform', { value: originalPlatform });
        jest.restoreAllMocks();
    });

    it('builds the pg_dump command from the connection URL', async () => {
        process.env.DIRECT_URL = DIRECT;
        delete process.env.DATABASE_URL;

        await backupService.createBackup();

        expect(execFile).toHaveBeenCalled();
        const [command, args, options] = execFile.mock.calls[0];
        expect(command).toBe('pg_dump');
        expect(args).toEqual(expect.arrayContaining(['-h', 'aws-1.supabase.com']));
        expect(args).toEqual(expect.arrayContaining(['-p', '5432']));
        expect(args).toEqual(expect.arrayContaining(['-U', 'postgres.testref']));
        expect(options.env.PGPASSWORD).toBe('pwd');
    });

    it('prioritises DIRECT_URL over DATABASE_URL', async () => {
        process.env.DATABASE_URL = POOLER;
        process.env.DIRECT_URL = DIRECT;

        await backupService.createBackup();

        expect(execFile.mock.calls[0][1]).toEqual(expect.arrayContaining(['-p', '5432']));
    });

    it('defaults to port 5432 when the URL omits one', async () => {
        process.env.DIRECT_URL = 'postgresql://postgres.testref:pwd@aws-1.supabase.com/postgres';
        delete process.env.DATABASE_URL;

        await backupService.createBackup();

        expect(execFile.mock.calls[0][1]).toEqual(expect.arrayContaining(['-p', '5432']));
    });
});

/**
 * The transaction pooler is not a fallback — it is not a target at all.
 *
 * Two earlier tests here asserted the opposite: that a dump could be built against port
 * 6543, and that a failed DIRECT_URL should retry onto it. Both were wrong. PgBouncer in
 * transaction mode cannot serve pg_dump; it rejects the attempt during authentication with
 * "tenant/user not found", which reads like a credentials fault. The scheduled backup
 * really did fail this way every week for five weeks, and the pooler retry is what buried
 * the true error — the previous attempt's failure was overwritten by the pooler's.
 */
describe('BackupService: transaction pooler is never a dump target', () => {
    let originalEnv;

    beforeEach(() => {
        originalEnv = { ...process.env };
        jest.clearAllMocks();
    });

    afterEach(() => {
        process.env = originalEnv;
        jest.restoreAllMocks();
    });

    it('drops the pooler URL when a direct URL is also configured', () => {
        process.env.DIRECT_URL = DIRECT;
        process.env.DATABASE_URL = POOLER;

        expect(backupService.resolveDumpTargets()).toEqual([DIRECT]);
    });

    it('refuses outright when only the pooler is configured, naming the fix', () => {
        delete process.env.DIRECT_URL;
        process.env.DATABASE_URL = POOLER;

        expect(() => backupService.resolveDumpTargets()).toThrow(/transaction pooler/);
        expect(() => backupService.resolveDumpTargets()).toThrow(/DIRECT_URL/);
    });

    it('reports a missing configuration distinctly from an unusable one', () => {
        delete process.env.DIRECT_URL;
        delete process.env.DATABASE_URL;

        expect(() => backupService.resolveDumpTargets()).toThrow(/Neither DIRECT_URL nor DATABASE_URL/);
    });

    it('deduplicates when both variables hold the same direct URL', () => {
        process.env.DIRECT_URL = DIRECT;
        process.env.DATABASE_URL = DIRECT;

        expect(backupService.resolveDumpTargets()).toEqual([DIRECT]);
    });
});

/**
 * pg_dump refuses any server newer than itself. The scheduled backup broke precisely here:
 * the runner installed client 16 against a server that had moved to 17.
 */
describe('BackupService: pg_dump/server version preflight', () => {
    // The callback's second argument is the `{stdout, stderr}` object, matching this
    // file's top-level mock: a bare jest.fn() carries no util.promisify.custom symbol, so
    // promisify resolves it to that single value rather than splitting the two streams.
    const mockVersions = (clientOut, serverOut) => {
        execFile.mockImplementation((cmd, args, options, cb) => {
            if (typeof args === 'function') cb = args;
            else if (typeof options === 'function') cb = options;

            if (cmd === 'pg_dump') return cb(null, { stdout: clientOut, stderr: '' });
            if (cmd === 'psql') {
                if (serverOut instanceof Error) return cb(serverOut);
                return cb(null, { stdout: serverOut, stderr: '' });
            }
            return cb(null, { stdout: '', stderr: '' });
        });
    };

    beforeEach(() => jest.clearAllMocks());
    afterEach(() => jest.restoreAllMocks());

    it('rejects an older client, naming the package that fixes it', async () => {
        mockVersions('pg_dump (PostgreSQL) 16.14 (Ubuntu 16.14-1.pgdg24.04+1)\n', '17.6\n');

        await expect(backupService.assertDumpClientIsCompatible(DIRECT))
            .rejects.toThrow(/pg_dump 16 cannot dump a PostgreSQL 17 server/);
        await expect(backupService.assertDumpClientIsCompatible(DIRECT))
            .rejects.toThrow(/postgresql-client-17/);
    });

    it('accepts a matching client', async () => {
        mockVersions('pg_dump (PostgreSQL) 17.6\n', '17.6\n');
        await expect(backupService.assertDumpClientIsCompatible(DIRECT)).resolves.toBeUndefined();
    });

    it('accepts a newer client — pg_dump only refuses the reverse', async () => {
        mockVersions('pg_dump (PostgreSQL) 18.3\n', '17.6\n');
        await expect(backupService.assertDumpClientIsCompatible(DIRECT)).resolves.toBeUndefined();
    });

    it('proceeds when the server version cannot be read, rather than blocking the backup', async () => {
        mockVersions('pg_dump (PostgreSQL) 17.6\n', new Error('psql: could not connect'));
        await expect(backupService.assertDumpClientIsCompatible(DIRECT)).resolves.toBeUndefined();
    });

    it('fails clearly when pg_dump is not installed at all', async () => {
        execFile.mockImplementation((cmd, args, options, cb) => {
            if (typeof args === 'function') cb = args;
            else if (typeof options === 'function') cb = options;
            cb(new Error('spawn pg_dump ENOENT'));
        });

        await expect(backupService.assertDumpClientIsCompatible(DIRECT))
            .rejects.toThrow(/pg_dump is not installed/);
    });
});

describe('BackupService: failure reporting', () => {
    let originalEnv;

    beforeEach(() => {
        originalEnv = { ...process.env };
        jest.clearAllMocks();
        Object.defineProperty(process, 'platform', { value: 'linux' });
        jest.spyOn(backupService, 'assertDumpClientIsCompatible').mockResolvedValue(undefined);
    });

    afterEach(() => {
        process.env = originalEnv;
        jest.restoreAllMocks();
    });

    it('names the host, port and reason when a dump fails', async () => {
        process.env.DIRECT_URL = DIRECT;
        delete process.env.DATABASE_URL;

        execFile.mockImplementation((cmd, args, options, cb) => {
            if (typeof args === 'function') cb = args;
            else if (typeof options === 'function') cb = options;
            const error = new Error('Command failed');
            error.stderr = 'pg_dump: error: aborting because of server version mismatch\n';
            cb(error);
        });

        // Previously only the last attempt's error survived, so a run could report a cause
        // that belonged to a different target entirely.
        await expect(backupService.createBackup()).rejects.toThrow(/aws-1\.supabase\.com:5432/);
        await expect(backupService.createBackup()).rejects.toThrow(/server version mismatch/);
    });

    it('passes --if-exists, --no-owner, --no-privileges, and --schema to pg_restore when requested', async () => {
        process.env.DIRECT_URL = 'postgresql://postgres:secret@localhost:5433/sra_restore_drill';
        delete process.env.DATABASE_URL;
        execFile.mockImplementation((cmd, args, options, cb) => {
            if (typeof args === 'function') cb = args;
            else if (typeof options === 'function') cb = options;
            cb(null, { stdout: '', stderr: '' });
        });

        await backupService.restoreBackup('sample.sql', { schema: 'public', noOwner: true });

        expect(execFile).toHaveBeenCalledWith(
            'pg_restore',
            [
                '-h', 'localhost',
                '-p', '5433',
                '-U', 'postgres',
                '-d', 'sra_restore_drill',
                '-c', '--if-exists',
                '--no-owner', '--no-privileges',
                '--schema', 'public',
                'backups/sample.sql'
            ],
            expect.any(Object),
            expect.any(Function)
        );
    });
});

describe('BackupService: reading what a backup needs (restore drill)', () => {
    const PRE_DATA = [
        '-- PostgreSQL database dump',
        'CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;',
        'CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;',
        'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;',
        'COMMENT ON EXTENSION vector IS \'vector data type\';',
        'CREATE TABLE public."User" (id text);'
    ].join('\n');

    it('reads each extension with the schema it lives in, unquoting names', () => {
        expect(parseExtensions(PRE_DATA)).toEqual([
            { name: 'vector', schema: 'extensions' },
            { name: 'uuid-ossp', schema: 'extensions' },
            { name: 'pg_trgm', schema: 'public' }
        ]);
    });

    it('follows a move: pg_trgm in extensions is reported in extensions', () => {
        const moved = 'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;';
        expect(parseExtensions(moved)).toEqual([{ name: 'pg_trgm', schema: 'extensions' }]);
    });

    it('ignores anything that is not a plain identifier, since names reach a shell loop', () => {
        const hostile = [
            'CREATE EXTENSION IF NOT EXISTS "a;touch x" WITH SCHEMA extensions;',
            'CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA "e x";',
            'CREATE EXTENSION IF NOT EXISTS $(id) WITH SCHEMA extensions;'
        ].join('\n');
        expect(parseExtensions(hostile)).toEqual([]);
    });

    it('returns nothing for a dump with no extensions', () => {
        expect(parseExtensions('CREATE TABLE public."User" (id text);')).toEqual([]);
    });

    it('counts only ordinary tables in the schema from the pg_restore listing', () => {
        const listing = [
            ';',
            '240; 1259 16400 TABLE public User postgres',
            '241; 1259 16410 TABLE public Project postgres',
            '242; 1259 16420 TABLE graphql schema_version postgres',
            '243; 1259 16430 VIEW public ProjectView postgres',
            '244; 1259 16440 SEQUENCE public seq postgres',
            '3500; 0 16400 TABLE DATA public User postgres',
            '3501; 2606 16450 CONSTRAINT public User User_pkey postgres'
        ].join('\n');
        expect(countTocTables(listing)).toBe(2);
        expect(countTocTables(listing, 'graphql')).toBe(1);
        expect(countTocTables('')).toBe(0);
    });

    it('reads the roles policies are written TO, whatever the statement layout', () => {
        const sql = [
            'CREATE POLICY "tenant" ON public."User" FOR SELECT TO sra_api_role, "sra-worker" USING ((id = 1));',
            'CREATE POLICY admin_all ON public.a',
            '    TO sra_admin_role',
            '    USING (true) WITH CHECK (true);',
            'CREATE POLICY everyone ON public.b FOR ALL TO PUBLIC USING (true);',
            'CREATE POLICY implicit ON public.c USING (true);',
            'ALTER TABLE public.a OWNER TO postgres;',
            'GRANT SELECT ON public.a TO reader;'
        ].join('\n');
        // Ownership and grants are skipped by the drill's restore flags, so only policies count.
        expect(parsePolicyRoles(sql)).toEqual(['sra-worker', 'sra_admin_role', 'sra_api_role']);
        expect(parsePolicyRoles('')).toEqual([]);
    });

    it('reports extension statements it had to ignore instead of dropping them silently', () => {
        const sql = [
            'CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;',
            'CREATE EXTENSION IF NOT EXISTS "odd name" WITH SCHEMA extensions;',
            'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA "my schema";'
        ].join('\n');
        expect(findUnparsedExtensionStatements(sql)).toEqual([
            'CREATE EXTENSION IF NOT EXISTS "odd name" WITH SCHEMA extensions;',
            'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA "my schema";'
        ]);
        expect(findUnparsedExtensionStatements('CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;')).toEqual([]);
    });

    it('inspectBackup reads a plain dump with pg_restore, touches no database, and returns both facts', async () => {
        execFile.mockImplementation((cmd, args, options, cb) => {
            if (typeof options === 'function') cb = options;
            const out = args.includes('-l')
                ? '240; 1259 16400 TABLE public User postgres\n241; 1259 16410 TABLE public Project postgres\n'
                : PRE_DATA;
            cb(null, { stdout: out, stderr: '' });
        });

        const result = await backupService.inspectBackup('sample.sql');

        expect(result.tables).toBe(2);
        expect(result.extensions.map((e) => e.name)).toEqual(['vector', 'uuid-ossp', 'pg_trgm']);
        expect(result.roles).toEqual([]);
        expect(result.skipped).toEqual([]);
        const calls = execFile.mock.calls.map((c) => [c[0], ...c[1]]);
        expect(calls).toContainEqual(['pg_restore', '--section=pre-data', '--section=post-data', '-f', '-', 'backups/sample.sql']);
        expect(calls).toContainEqual(['pg_restore', '-l', 'backups/sample.sql']);
        // Reading a dump never opens a connection: no -h/-d flags anywhere.
        for (const [, ...args] of calls) {
            expect(args).not.toContain('-h');
            expect(args).not.toContain('-d');
        }
    });

    it('inspectBackup fails when the backup file is missing instead of returning an empty result', async () => {
        const fs = (await import('fs/promises')).default;
        fs.access.mockRejectedValueOnce(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
        await expect(backupService.inspectBackup('missing.sql')).rejects.toThrow(/ENOENT/);
    });
});

/**
 * A restore writes to one database and never moves on to another after a failure.
 *
 * pg_restore runs with -c (drop every object, then recreate it). restoreBackup used to try
 * DIRECT_URL and, on any failure, retry the same clean-restore against DATABASE_URL. The restore
 * drill sets DIRECT_URL to a throwaway database, but backup-cli loads backend/.env without
 * overriding, so on a developer machine DATABASE_URL can still be production: one failed drill
 * restore would then wipe and reload production.
 */
describe('BackupService: restore never falls through to another database', () => {
    const DRILL = 'postgresql://postgres:secret@localhost:5433/sra_restore_drill';
    const PRODUCTION = 'postgresql://postgres.prodref:prodpw@aws-1.supabase.com:5432/postgres';
    let originalEnv;

    const succeed = (cmd, args, options, cb) => {
        if (typeof args === 'function') cb = args;
        else if (typeof options === 'function') cb = options;
        cb(null, { stdout: '', stderr: '' });
    };
    const fail = (cmd, args, options, cb) => {
        if (typeof args === 'function') cb = args;
        else if (typeof options === 'function') cb = options;
        cb(Object.assign(new Error('Command failed'), { stderr: 'pg_restore: error: could not connect to server\n' }));
    };
    const restoreHosts = () => execFile.mock.calls
        .filter(([cmd]) => cmd === 'pg_restore')
        .map(([, args]) => `${args[args.indexOf('-h') + 1]}:${args[args.indexOf('-p') + 1]}/${args[args.indexOf('-d') + 1]}`);

    beforeEach(() => {
        originalEnv = { ...process.env };
        jest.clearAllMocks();
        Object.defineProperty(process, 'platform', { value: 'linux' });
    });

    afterEach(() => {
        execFile.mockImplementation(succeed);
        process.env = originalEnv;
        jest.restoreAllMocks();
    });

    it('a failed restore into DIRECT_URL is never retried against DATABASE_URL', async () => {
        process.env.DIRECT_URL = DRILL;
        process.env.DATABASE_URL = PRODUCTION;
        execFile.mockImplementation(fail);

        await expect(backupService.restoreBackup('sample.sql', { schema: 'public', noOwner: true }))
            .rejects.toThrow(/localhost:5433\/sra_restore_drill failed: .*could not connect/);

        expect(restoreHosts()).toEqual(['localhost:5433/sra_restore_drill']);
    });

    it('restores into DIRECT_URL when both are set, and only there', async () => {
        process.env.DIRECT_URL = DRILL;
        process.env.DATABASE_URL = PRODUCTION;
        execFile.mockImplementation(succeed);

        await backupService.restoreBackup('sample.sql');

        expect(restoreHosts()).toEqual(['localhost:5433/sra_restore_drill']);
    });

    it('uses DATABASE_URL only when DIRECT_URL is not set', async () => {
        delete process.env.DIRECT_URL;
        process.env.DATABASE_URL = DRILL;
        execFile.mockImplementation(succeed);

        await backupService.restoreBackup('sample.sql');

        expect(restoreHosts()).toEqual(['localhost:5433/sra_restore_drill']);
    });

    it('refuses with neither variable set', async () => {
        delete process.env.DIRECT_URL;
        delete process.env.DATABASE_URL;

        await expect(backupService.restoreBackup('sample.sql')).rejects.toThrow(/Neither DIRECT_URL nor DATABASE_URL/);
        expect(restoreHosts()).toEqual([]);
    });

    // Eval: whatever the pair of targets and however the restore fails, pg_restore runs exactly
    // once and only against the first configured target.
    it.each([
        ['connection refused', 'pg_restore: error: connection to server failed: Connection refused'],
        ['bad password', 'pg_restore: error: password authentication failed for user "postgres"'],
        ['restore error', 'pg_restore: error: could not execute query: ERROR: type "vector" does not exist'],
        ['no stderr', ''],
    ])('exactly one pg_restore attempt on failure (%s)', async (_label, stderr) => {
        for (const [direct, database] of [[DRILL, PRODUCTION], [PRODUCTION, DRILL], [DRILL, `${DRILL}?sslmode=disable`]]) {
            jest.clearAllMocks();
            process.env.DIRECT_URL = direct;
            process.env.DATABASE_URL = database;
            execFile.mockImplementation((cmd, args, options, cb) => {
                if (typeof args === 'function') cb = args;
                else if (typeof options === 'function') cb = options;
                cb(Object.assign(new Error('Command failed'), { stderr }));
            });

            await expect(backupService.restoreBackup('sample.sql')).rejects.toThrow(/pg_restore into/);
            const target = new URL(direct);
            expect(restoreHosts()).toEqual([`${target.hostname}:${target.port || '5432'}/${target.pathname.slice(1)}`]);
        }
    });
});
