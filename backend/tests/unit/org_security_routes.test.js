import { jest, describe, it, expect } from '@jest/globals';
import express from 'express';
import request from 'supertest';

/**
 * The org, suite and template routers shipped without requireScope, so a read-only API key
 * could delete an organization. Every route is listed here with the scope it must demand.
 */

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
jest.unstable_mockModule('../../src/services/auth/apiKeyService.js', () => ({
    verifyApiKey: jest.fn(),
    API_KEY_SCOPES: ['read', 'write', 'admin']
}));

const realAuth = await import('../../src/middleware/authMiddleware.js');
jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
    requireScope: realAuth.requireScope,
    authenticate: (req, _res, next) => {
        req.user = { userId: 'u1', scopes: String(req.headers['x-scopes'] || '').split(',').filter(Boolean) };
        next();
    }
}));

const limited = [];
const tagLimiter = (name) => (req, _res, next) => {
    limited.push(`${name} ${req.method} ${req.path}`);
    next();
};
jest.unstable_mockModule('../../src/middleware/rateLimiters.js', () => ({
    authLimiter: tagLimiter('auth'),
    aiLimiter: tagLimiter('ai'),
    apiLimiter: tagLimiter('api'),
    billingPreviewLimiter: tagLimiter('billing-preview'),
    quoteRequestLimiter: tagLimiter('quote-request')
}));

const respond = (req, res) => res.status(200).json({ handler: true, body: req.body });
const stubs = (names) => Object.fromEntries(names.map((n) => [n, respond]));

jest.unstable_mockModule('../../src/controllers/orgController.js', () => stubs([
    'deleteDetachTeam', 'deleteOrgInvite', 'deleteOrgKey', 'deleteOrgMember', 'destroyOrg', 'getAttachableTeams',
    'getOrg', 'getOrgAuditLogs', 'getOrgDocuments', 'getOrgKeys', 'getOrgOnboarding', 'getOrgProjects', 'getOrgs', 'patchOrgMember',
    'postAcceptOrgInvite', 'postAttachTeam', 'postLeaveOrg', 'postOrg', 'postOrgInvite', 'postOrgOnboarding', 'postOrgOnboardingFile', 'postOrgProject',
    'postOrgTeam', 'postOrgTestTei', 'postTransferOwnership', 'putOrg', 'putOrgKey',
    'postOrgBillingCheckout', 'postOrgBillingPortal', 'postOrgBillingPreview', 'postOrgPlanChange', 'postOrgPlanPreview', 'postOrgQuoteRequest'
]));
jest.unstable_mockModule('../../src/controllers/suiteController.js', () => stubs([
    'deleteSuiteTrace', 'getSuiteDetail', 'getSuites', 'getSuiteTraces', 'postAttachSuiteNode',
    'postCreateSuiteFromAnalysis', 'postCreateSuiteTrace', 'postGenerateAllNodes',
    'postGenerateSuiteChain', 'postGenerateSuiteNode', 'postResolveSuiteTrace', 'postSuite',
    'postSyncSuspectNode'
]));
jest.unstable_mockModule('../../src/controllers/templateController.js', () => stubs([
    'deleteTemplate', 'getBlueprints', 'getTemplate', 'getTemplates', 'postBlueprint', 'postCompileTemplateUpload',
    'postTemplate', 'putTemplate'
]));

const ROUTERS = {
    organizations: (await import('../../src/routes/orgRoutes.js')).default,
    suites: (await import('../../src/routes/suiteRoutes.js')).default,
    templates: (await import('../../src/routes/templateRoutes.js')).default
};

const app = express();
app.use(express.json());
for (const [prefix, router] of Object.entries(ROUTERS)) app.use(`/${prefix}`, router);
app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ message: err.message }));

const EXPECTED = {
    organizations: {
        'post /invites/accept': 'write',
        'get /': 'read',
        'post /': 'write',
        'get /:id': 'read',
        'put /:id': 'admin',
        'delete /:id': 'admin',
        'post /:id/leave': 'write',
        'post /:id/transfer-ownership': 'admin',
        'post /:id/invites': 'admin',
        'delete /:id/invites/:inviteId': 'admin',
        'patch /:id/members/:memberId': 'admin',
        'delete /:id/members/:memberId': 'admin',
        'get /:id/attachable-teams': 'read',
        'post /:id/teams': 'write',
        'post /:id/teams/attach': 'admin',
        'delete /:id/teams/:teamId': 'admin',
        'get /:id/projects': 'read',
        'post /:id/projects': 'write',
        'get /:id/documents': 'read',
        'get /:id/audit-logs': 'read',
        'get /:id/keys': 'admin',
        'put /:id/keys': 'admin',
        'delete /:id/keys/:provider': 'admin',
        'get /:id/onboarding': 'read',
        'post /:id/onboarding': 'admin',
        'post /:id/onboarding/files': 'admin',
        'post /:id/servers/test-tei': 'admin',
        'post /:id/billing/preview': 'admin',
        'post /:id/billing/checkout': 'admin',
        'post /:id/billing/plan/preview': 'admin',
        'post /:id/billing/quote': 'admin',
        'post /:id/billing/plan': 'admin',
        'post /:id/billing/portal': 'admin'
    },
    suites: {
        'get /': 'read',
        'post /': 'write',
        'post /generate-chain': 'write',
        'post /from-analysis/:analysisId': 'write',
        'get /:id': 'read',
        'post /:id/generate-all': 'write',
        'post /:id/nodes/:slotKey/generate': 'write',
        'post /:id/nodes/:slotKey/attach': 'write',
        'post /:id/nodes/:slotKey/sync-suspects': 'write',
        'get /:id/traces': 'read',
        'post /:id/traces': 'write',
        'post /:id/traces/:traceId/resolve': 'write',
        'delete /:id/traces/:traceId': 'write'
    },
    templates: {
        'get /': 'read',
        'post /': 'write',
        'post /compile-upload': 'write',
        'get /blueprints': 'read',
        'post /blueprints': 'write',
        'get /:id': 'read',
        'put /:id': 'write',
        'delete /:id': 'admin'
    }
};

const declaredRoutes = (router) => router.stack
    .filter((layer) => layer.route)
    .flatMap((layer) => Object.keys(layer.route.methods).map((m) => `${m} ${layer.route.path}`))
    .sort();

const call = (prefix, route, scopes, body = {}) => {
    const [method, path] = route.split(' ');
    const url = `/${prefix}${path.replace(/:\w+/g, 'x')}`;
    return request(app)[method](url).set('x-scopes', scopes.join(',')).send(body);
};

describe.each(Object.keys(EXPECTED))('/%s API-key scopes', (prefix) => {
    it('has an expected scope for every declared route', () => {
        expect(declaredRoutes(ROUTERS[prefix])).toEqual(Object.keys(EXPECTED[prefix]).sort());
    });

    it.each(Object.entries(EXPECTED[prefix]))('%s requires "%s"', async (route, scope) => {
        const without = ['read', 'write', 'admin'].filter((s) => s !== scope);
        const denied = await call(prefix, route, without);
        expect(denied.status).toBe(403);

        const allowed = await call(prefix, route, [scope]);
        expect(allowed.status).not.toBe(403);
    });
});

describe('POST /organizations/:id/transfer-ownership', () => {
    it('rejects a body without userId', async () => {
        const res = await call('organizations', 'post /:id/transfer-ownership', ['admin']);
        expect(res.status).toBe(400);
    });

    it('passes the target userId through to the handler', async () => {
        const res = await call('organizations', 'post /:id/transfer-ownership', ['admin'], { userId: 'next-owner' });
        expect(res.status).toBe(200);
        expect(res.body.body).toEqual({ userId: 'next-owner' });
    });
});

describe('POST /templates/compile-upload', () => {
    it('runs behind the AI/parsing rate limiter', async () => {
        limited.length = 0;
        await call('templates', 'post /compile-upload', ['write']);
        expect(limited).toContain('ai POST /compile-upload');
    });
});

describe('organization billing routes that cost a Dodo call or an email', () => {
    it.each([
        ['post /:id/billing/preview', 'billing-preview POST /x/billing/preview'],
        ['post /:id/billing/plan/preview', 'billing-preview POST /x/billing/plan/preview'],
        ['post /:id/billing/quote', 'quote-request POST /x/billing/quote']
    ])('%s runs behind its rate limiter', async (route, tag) => {
        limited.length = 0;
        const body = route.endsWith('/quote')
            ? { cycle: 'annual', people: 40, contactEmail: 'a@b.co' }
            : route.endsWith('/plan/preview') ? { people: 5 } : { cycle: 'monthly', people: 5 };
        const res = await call('organizations', route, ['admin'], body);
        expect(res.status).toBe(200);
        expect(limited).toContain(tag);
    });

    it('the quote route validates its body before reaching the handler', async () => {
        const res = await call('organizations', 'post /:id/billing/quote', ['admin'], { cycle: 'annual', people: 40, contactEmail: 'not-an-address' });
        expect(res.status).toBe(400);
    });
});
