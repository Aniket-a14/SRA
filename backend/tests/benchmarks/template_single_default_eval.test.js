import { jest, expect, it } from '@jest/globals';

/**
 * Replays sequences of template edits against an in-memory DocumentTemplate table: publishing
 * new versions, editing in place, and moving the default between templates. Pass: after every
 * step, each scope and category has at most one default, and the default (when there is one)
 * is a template's latest version.
 */

let rows = [];
let nextId = 1;
const matchesWhere = (row, where) => Object.entries(where).every(([k, v]) => row[k] === v);

const table = {
    findUnique: jest.fn(async ({ where }) => {
        const row = rows.find((r) => r.id === where.id);
        return row ? { ...row } : null;
    }),
    updateMany: jest.fn(async ({ where, data }) => {
        const hit = rows.filter((r) => matchesWhere(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
    }),
    findFirst: jest.fn(async ({ where }) => {
        const hit = rows.filter((r) => matchesWhere(r, where)).sort((a, b) => b.version - a.version);
        return hit[0] ? { version: hit[0].version } : null;
    }),
    create: jest.fn(async ({ data }) => {
        const row = { id: `t${nextId++}`, archivedAt: null, createdAt: new Date(), updatedAt: new Date(), ...data };
        rows.push(row);
        return { ...row };
    }),
    update: jest.fn(async ({ where, data }) => {
        const row = rows.find((r) => r.id === where.id);
        Object.assign(row, data);
        return { ...row };
    })
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: { documentTemplate: table, $transaction: async (fn) => fn({ documentTemplate: table }) }
}));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    assertOrgAccess: jest.fn(),
    assertOrgCapability: jest.fn(),
    assertTeamAccess: jest.fn(),
    organizationAccessWhere: jest.fn(() => ({})),
    teamAccessWhere: jest.fn(() => ({}))
}));

const { updateTemplate } = await import('../../src/services/templateService.js');

const seed = (slug, isDefault) => {
    const row = {
        id: `t${nextId++}`, slug, name: slug, description: null, category: 'SRS', scope: 'PERSONAL',
        organizationId: null, teamId: null, ownerUserId: 'u1', version: 1, specJson: { id: slug, name: slug },
        exportProfileJson: null, isDefault, archivedAt: null
    };
    rows.push(row);
};
const latestId = (slug) => rows.filter((r) => r.slug === slug).sort((a, b) => b.version - a.version)[0].id;

const ops = {
    'publish A': () => updateTemplate('u1', latestId('a'), { publishNewVersion: true }),
    'publish B': () => updateTemplate('u1', latestId('b'), { publishNewVersion: true }),
    'make B default': () => updateTemplate('u1', latestId('b'), { isDefault: true, inPlace: true }),
    'make A default': () => updateTemplate('u1', latestId('a'), { isDefault: true, inPlace: true }),
    'publish A as default': () => updateTemplate('u1', latestId('a'), { publishNewVersion: true, isDefault: true }),
    'publish B, not default': () => updateTemplate('u1', latestId('b'), { publishNewVersion: true, isDefault: false }),
    'rename A in place': () => updateTemplate('u1', latestId('a'), { name: 'A renamed', inPlace: true })
};

const sequences = [
    ['publish A', 'publish A', 'publish A'],
    ['publish A', 'make B default', 'publish B'],
    ['make B default', 'publish A', 'publish B', 'make A default', 'publish A'],
    ['publish A as default', 'publish B', 'publish A'],
    ['rename A in place', 'publish A', 'publish B, not default', 'publish A'],
    ['make B default', 'publish B, not default', 'publish A']
];

it.each(sequences.map((s) => [s.join(' > '), s]))('%s: one default at most, on a latest version', async (_name, sequence) => {
    rows = [];
    nextId = 1;
    seed('a', true);
    seed('b', false);

    for (const op of sequence) {
        await ops[op]();
        const defaults = rows.filter((r) => r.isDefault && r.scope === 'PERSONAL' && r.category === 'SRS');
        expect(defaults.length).toBeLessThanOrEqual(1);
        for (const d of defaults) expect(d.id).toBe(latestId(d.slug));
    }
});
