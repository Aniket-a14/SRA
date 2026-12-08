import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';

/** Static gate over the organization migrations: no database needed, runs on every commit. */

const root = fileURLToPath(new URL('../../prisma/', import.meta.url));
const ORIGINAL = '20261208140000_organizations_templates_suites_and_convergence';
const read = (name) => readFileSync(`${root}migrations/${name}/migration.sql`, 'utf8');
const names = readdirSync(`${root}migrations`).filter((n) => /^\d{14}_/.test(n)).sort();
const original = read(ORIGINAL);
const followUps = names.filter((n) => n > ORIGINAL).map(read).join('\n');
const newTables = [...original.matchAll(/CREATE TABLE IF NOT EXISTS "(\w+)"/g)].map((m) => m[1]);

const block = (sql, start) => {
    const from = sql.indexOf(start);
    return from < 0 ? '' : sql.slice(from, sql.indexOf(';', from));
};

describe('every organization-mode table is closed to the Supabase client roles', () => {
    it('creates the eight tables this guards', () => {
        expect(newTables).toHaveLength(8);
    });

    it.each(newTables)('%s has RLS, revokes, grants and an API-role policy', (table) => {
        expect(followUps).toContain(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`);
        for (const [start, end] of [
            ['REVOKE ALL ON', 'FROM anon'],
            ['REVOKE ALL ON', 'FROM authenticated'],
            ['GRANT SELECT, INSERT, UPDATE, DELETE ON', 'TO sra_api_role']
        ]) {
            const statements = followUps.split(';').filter((s) => s.includes(start) && s.includes(end));
            expect(statements.some((s) => s.includes(`"${table}"`))).toBe(true);
        }
        expect(block(followUps, `CREATE POLICY "sra_api_role_${table}"`))
            .toContain(`ON "${table}" FOR ALL TO sra_api_role USING (true) WITH CHECK (true)`);
    });
});

describe('the original migration does not hold write locks while it validates', () => {
    const populated = [
        ['teams', 'teams_organizationId_fkey'],
        ['Project', 'Project_organizationId_fkey'],
        ['AuditLog', 'AuditLog_organizationId_fkey'],
        ['Analysis', 'Analysis_templateId_fkey'],
        ['Analysis', 'Analysis_suiteId_fkey']
    ];

    it('bounds how long it will queue for a lock', () => {
        expect(original).toMatch(/SET lock_timeout = '\d+s';/);
        expect(original).toContain('RESET lock_timeout;');
    });

    it.each(populated)('%s.%s is added NOT VALID, committed, then validated', (table, constraint) => {
        const add = block(original, `ADD CONSTRAINT "${constraint}"`);
        expect(add).toContain('NOT VALID');
        const validate = original.indexOf(`ALTER TABLE "${table}" VALIDATE CONSTRAINT "${constraint}";`);
        expect(validate).toBeGreaterThan(original.indexOf(add));
        // Prisma sends the file as one query, which Postgres runs as one transaction unless
        // told otherwise. Without a COMMIT in between, NOT VALID changes nothing.
        expect(original.slice(original.indexOf(add), validate)).toMatch(/^COMMIT;$/m);
    });
});

describe('a user delete cannot cascade away shared organization data', () => {
    const schema = readFileSync(`${root}schema.prisma`, 'utf8');
    const model = (name) => schema.slice(schema.indexOf(`model ${name} {`), schema.indexOf('\n}', schema.indexOf(`model ${name} {`)));

    it('restricts the owner of an organization and the author of a project', () => {
        expect(model('Organization')).toMatch(/owner\s+User\s+@relation\("OrgOwner".*onDelete: Restrict\)/);
        expect(model('Project')).toMatch(/user\s+User\s+@relation\(.*onDelete: Restrict\)/);
        expect(followUps).toMatch(/"organizations_ownerId_fkey"[^;]*ON DELETE RESTRICT/);
        expect(followUps).toMatch(/"Project_userId_fkey"[^;]*ON DELETE RESTRICT/);
    });

    it('detaches, rather than deletes, suites from a departed creator', () => {
        expect(model('AnalysisSuite')).toMatch(/createdById\s+String\?/);
        expect(followUps).toMatch(/"analysis_suites_createdById_fkey"[^;]*ON DELETE SET NULL/);
    });
});
