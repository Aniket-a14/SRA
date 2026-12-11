/**
 * In-memory stand-in for the slice of Prisma that organization access control touches.
 *
 * The security tests need to ask "who can still see this project afterwards?", which a
 * call-shape mock cannot answer. This evaluates `where` clauses (OR/AND/NOT, relation
 * filters, `in`, `not`) against real rows, so writes and reads agree the way they would in
 * Postgres. An operator it does not know throws instead of silently matching.
 */

const one = (table, localKey) => ({ many: false, table, localKey });
const many = (table, foreignKey) => ({ many: true, table, foreignKey });

const RELATIONS = {
    organization: {
        owner: one('user', 'ownerId'),
        members: many('organizationMember', 'organizationId'),
        teams: many('team', 'organizationId'),
        projects: many('project', 'organizationId'),
        invites: many('organizationInvite', 'organizationId'),
        templates: many('documentTemplate', 'organizationId'),
        suites: many('analysisSuite', 'organizationId')
    },
    organizationMember: { organization: one('organization', 'organizationId'), user: one('user', 'userId') },
    organizationInvite: { organization: one('organization', 'organizationId'), invitedBy: one('user', 'invitedById') },
    team: {
        owner: one('user', 'ownerId'),
        organization: one('organization', 'organizationId'),
        members: many('teamMember', 'teamId'),
        projects: many('project', 'teamId')
    },
    teamMember: { team: one('team', 'teamId'), user: one('user', 'userId') },
    teamInvite: { team: one('team', 'teamId') },
    project: {
        team: one('team', 'teamId'),
        organization: one('organization', 'organizationId'),
        members: many('projectMember', 'projectId'),
        analyses: many('analysis', 'projectId')
    },
    projectMember: { project: one('project', 'projectId'), user: one('user', 'userId') },
    projectInvite: { project: one('project', 'projectId') },
    analysis: { project: one('project', 'projectId') },
    knowledgeChunk: { sourceAnalysis: one('analysis', 'sourceAnalysisId') },
    analysisSuite: { project: one('project', 'projectId'), team: one('team', 'teamId'), organization: one('organization', 'organizationId') }
};

const TABLES = [
    'user', 'organization', 'organizationMember', 'organizationInvite', 'team', 'teamMember', 'teamInvite',
    'project', 'projectMember', 'projectInvite', 'analysis', 'knowledgeChunk', 'analysisSuite', 'documentTemplate', 'auditLog', 'organizationBilling'
];

const OPERATORS = {
    in: (value, expected) => expected.includes(value),
    not: (value, expected) => value !== expected,
    equals: (value, expected) => value === expected,
    gt: (value, expected) => value > expected,
    lte: (value, expected) => value <= expected
};

export function createFakeOrgDb() {
    const rows = Object.fromEntries(TABLES.map((t) => [t, []]));
    let sequence = 0;

    const related = (table, row, name) => {
        const rel = RELATIONS[table][name];
        if (rel.many) return rows[rel.table].filter((r) => r[rel.foreignKey] === row.id);
        return rows[rel.table].find((r) => r.id === row[rel.localKey]) || null;
    };

    function matches(table, row, where = {}) {
        return Object.entries(where).every(([key, expected]) => {
            if (expected === undefined) return true;
            if (key === 'OR') return expected.some((w) => matches(table, row, w));
            if (key === 'AND') return [].concat(expected).every((w) => matches(table, row, w));
            if (key === 'NOT') return ![].concat(expected).some((w) => matches(table, row, w));

            const rel = RELATIONS[table]?.[key];
            if (rel?.many) {
                const list = related(table, row, key);
                if (expected.some) return list.some((r) => matches(rel.table, r, expected.some));
                if (expected.none) return !list.some((r) => matches(rel.table, r, expected.none));
                throw new Error(`fakeOrgDb: unsupported to-many filter on ${table}.${key}`);
            }
            if (rel) {
                const target = related(table, row, key);
                if (expected === null) return target === null;
                return Boolean(target) && matches(rel.table, target, expected.is || expected);
            }

            const value = row[key] ?? null;
            if (expected === null || typeof expected !== 'object' || expected instanceof Date) return value === expected;
            return Object.entries(expected).every(([op, arg]) => {
                if (!OPERATORS[op]) throw new Error(`fakeOrgDb: unsupported operator "${op}" on ${table}.${key}`);
                return OPERATORS[op](value, arg);
            });
        });
    }

    // Compound unique selectors arrive as { organizationId_userId: { organizationId, userId } }.
    const flatten = (where = {}) => Object.entries(where).reduce(
        (acc, [key, value]) => (key.includes('_') ? { ...acc, ...value } : { ...acc, [key]: value }),
        {}
    );

    function hydrate(table, row, args = {}) {
        if (!row) return null;
        // `select` narrows the columns as Prisma does, so a query that forgets one fails here too.
        const out = args.select
            ? Object.fromEntries(Object.keys(args.select).filter((k) => args.select[k] === true && !RELATIONS[table]?.[k]).map((k) => [k, row[k] ?? null]))
            : { ...row };
        const shape = args.include || args.select || {};
        for (const [name, spec] of Object.entries(shape)) {
            if (!spec) continue;
            if (name === '_count') {
                out._count = Object.fromEntries(Object.keys(spec.select).map((n) => [n, related(table, row, n).length]));
                continue;
            }
            const rel = RELATIONS[table]?.[name];
            if (!rel) continue;
            const nested = spec === true ? {} : spec;
            out[name] = rel.many
                ? related(table, row, name)
                    .filter((r) => matches(rel.table, r, nested.where))
                    .map((r) => hydrate(rel.table, r, nested))
                : hydrate(rel.table, related(table, row, name), nested);
        }
        return out;
    }

    const apply = (row, data) => {
        for (const [key, value] of Object.entries(data)) {
            if (value === undefined) continue;
            row[key] = value && typeof value === 'object' && 'increment' in value ? (row[key] || 0) + value.increment : value;
        }
        return row;
    };

    const insert = (table, data) => {
        const { members, ...scalars } = data;
        const row = { id: scalars.id || `${table}-${++sequence}`, createdAt: new Date(), ...scalars };
        rows[table].push(row);
        if (members?.create) {
            const rel = RELATIONS[table].members;
            insert(rel.table, { ...members.create, [rel.foreignKey]: row.id });
        }
        return row;
    };

    const delegate = (table) => {
        const select = (where) => rows[table].filter((r) => matches(table, r, flatten(where)));
        return {
            findMany: async (args = {}) => select(args.where).map((r) => hydrate(table, r, args)),
            findFirst: async (args = {}) => hydrate(table, select(args.where)[0], args),
            findUnique: async (args = {}) => hydrate(table, select(args.where)[0], args),
            count: async (args = {}) => select(args.where).length,
            create: async (args) => hydrate(table, insert(table, args.data), args),
            update: async (args) => {
                const row = select(args.where)[0];
                if (!row) throw new Error(`fakeOrgDb: no ${table} row to update`);
                return hydrate(table, apply(row, args.data), args);
            },
            updateMany: async ({ where, data }) => {
                const hits = select(where);
                hits.forEach((r) => apply(r, data));
                return { count: hits.length };
            },
            upsert: async ({ where, create, update }) => {
                const row = select(where)[0];
                return row ? apply(row, update) : insert(table, create);
            },
            delete: async ({ where }) => {
                const row = select(where)[0];
                rows[table] = rows[table].filter((r) => r !== row);
                return row;
            },
            deleteMany: async ({ where }) => {
                const hits = new Set(select(where));
                rows[table] = rows[table].filter((r) => !hits.has(r));
                return { count: hits.size };
            }
        };
    };

    const prisma = Object.fromEntries(TABLES.map((t) => [t, delegate(t)]));
    prisma.$transaction = async (work) => work(prisma);

    return {
        prisma,
        rows,
        matches,
        hydrate,
        reset() {
            for (const table of TABLES) rows[table] = [];
        },
        seed(table, ...records) {
            return records.map((record) => insert(table, record));
        },
        get(table, id) {
            return rows[table].find((r) => r.id === id) || null;
        }
    };
}

/**
 * One organization with every role, two teams and every project shape.
 * Ids are the role names so a failing assertion says who saw what.
 */
export function seedAcme(db) {
    db.reset();
    const users = ['owner', 'admin', 'architect', 'approver', 'member', 'member2', 'auditor', 'outsider', 'lead', 'teammate'];
    db.seed('user', ...users.map((id) => ({ id, email: `${id}@acme.test`, deletedAt: null })));
    db.seed('organization', { id: 'org', slug: 'acme', name: 'Acme', ownerId: 'owner', policies: {}, authVersion: 1 });
    const roles = { owner: 'OWNER', admin: 'ADMIN', architect: 'STANDARDS_ARCHITECT', approver: 'APPROVER', member: 'MEMBER', member2: 'MEMBER', auditor: 'AUDITOR' };
    db.seed('organizationMember', ...Object.entries(roles).map(([userId, role]) => ({ organizationId: 'org', userId, role })));

    db.seed(
        'team',
        { id: 'orgTeam', slug: 'org-team', name: 'Org Team', ownerId: 'lead', organizationId: 'org' },
        { id: 'freeTeam', slug: 'free-team', name: 'Free Team', ownerId: 'lead', organizationId: null }
    );
    db.seed(
        'teamMember',
        { teamId: 'orgTeam', userId: 'lead', role: 'OWNER' },
        { teamId: 'orgTeam', userId: 'teammate', role: 'EDITOR' },
        { teamId: 'freeTeam', userId: 'lead', role: 'OWNER' }
    );

    db.seed(
        'project',
        { id: 'orgRoot', name: 'Org Root', userId: 'member2', teamId: null, organizationId: 'org' },
        { id: 'orgTeamOwned', name: 'Org Team Owned', userId: 'member2', teamId: 'orgTeam', organizationId: 'org' },
        { id: 'teamLinked', name: 'Team Linked', userId: 'teammate', teamId: 'orgTeam', organizationId: null },
        { id: 'personal', name: 'Personal', userId: 'member', teamId: null, organizationId: null },
        { id: 'freeProject', name: 'Free', userId: 'lead', teamId: 'freeTeam', organizationId: null },
        { id: 'stale', name: 'Stale custody', userId: 'outsider', teamId: null, organizationId: 'org' },
        { id: 'shared', name: 'Shared', userId: 'lead', teamId: null, organizationId: null }
    );
    db.seed('projectMember', { projectId: 'shared', userId: 'member', role: 'VIEWER' });

    db.seed(
        'analysis',
        ...['orgRoot', 'orgTeamOwned', 'teamLinked', 'personal', 'freeProject', 'stale', 'shared'].map((projectId) => ({
            id: `doc-${projectId}`,
            projectId,
            userId: db.get('project', projectId).userId,
            status: 'COMPLETED',
            documentCategory: 'SRS'
        }))
    );
    return users;
}
