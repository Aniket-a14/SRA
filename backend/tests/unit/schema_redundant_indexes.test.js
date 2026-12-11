import { describe, it, expect } from '@jest/globals';
import fs from 'node:fs';

/**
 * A btree index whose columns are the leading columns of another index or unique constraint on
 * the same model is redundant: the longer one answers every lookup and sort the shorter one can.
 * Supabase listed 14 such indexes among its unused ones on 2026-12-11; the migration
 * 20261211230000_drop_redundant_prefix_indexes drops them. This sweep checks every model in the
 * schema so a new redundant @@index fails here instead of reaching production.
 */

const schema = fs.readFileSync(new URL('../../prisma/schema.prisma', import.meta.url), 'utf8');

function indexesByModel(text) {
    const out = [];
    for (const m of text.matchAll(/model (\w+) \{([\s\S]*?)\n\}/g)) {
        const [, model, body] = m;
        const entries = [];
        for (const im of body.matchAll(/@@(index|unique|id)\(\[([^\]]*)\]([^)]*)\)/g)) {
            // Only plain btree indexes are compared; a `type:` (Gin, Hash...) index is a different tool.
            if (/type:/.test(im[3])) continue;
            const cols = im[2].split(',').map((c) => c.trim().replace(/\(.*$/, ''));
            entries.push({ kind: im[1], cols, text: im[0] });
        }
        for (const fm of body.matchAll(/^\s+(\w+)\s+\S+[^\n]*@(unique|id)\b/gm)) {
            entries.push({ kind: fm[2], cols: [fm[1]], text: `@${fm[2]} ${fm[1]}` });
        }
        out.push({ model, entries });
    }
    return out;
}

const isStrictPrefix = (a, b) => a.length < b.length && a.every((c, i) => b[i] === c);

describe('Prisma schema has no index covered by a longer one', () => {
    const models = indexesByModel(schema);

    it('parses the models', () => {
        expect(models.length).toBeGreaterThan(20);
        expect(models.find((m) => m.model === 'Project').entries.length).toBeGreaterThan(0);
    });

    it('no @@index is a leading-column prefix of another index or unique constraint', () => {
        const redundant = [];
        for (const { model, entries } of models) {
            for (const e of entries.filter((x) => x.kind === 'index')) {
                const cover = entries.find((o) => o !== e && isStrictPrefix(e.cols, o.cols));
                if (cover) redundant.push(`${model}: ${e.text} is covered by ${cover.text}`);
            }
        }
        expect(redundant).toEqual([]);
    });

    it('the drop migration names each removed index once', () => {
        const sql = fs.readFileSync(new URL('../../prisma/migrations/20261211230000_drop_redundant_prefix_indexes/migration.sql', import.meta.url), 'utf8');
        const dropped = [...sql.matchAll(/DROP INDEX IF EXISTS "([^"]+)"/g)].map((m) => m[1]);
        expect(dropped).toHaveLength(14);
        expect(new Set(dropped).size).toBe(14);
        expect(sql).not.toMatch(/DROP (TABLE|COLUMN)|CASCADE/i);
    });
});
