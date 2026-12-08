import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockUserFindUnique = jest.fn();
const mockUserCreate = jest.fn();
const mockOrgFindUnique = jest.fn();
const mockOrgCreate = jest.fn();
const mockSessionCreate = jest.fn();
const mockAuditLogCreate = jest.fn();
const mockTransaction = jest.fn();

const txClient = {
    user: { findUnique: mockUserFindUnique, create: mockUserCreate },
    organization: { findUnique: mockOrgFindUnique, create: mockOrgCreate },
    session: { create: mockSessionCreate }
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        user: { findUnique: mockUserFindUnique, create: mockUserCreate },
        organization: { findUnique: mockOrgFindUnique, create: mockOrgCreate },
        session: { create: mockSessionCreate },
        auditLog: { create: mockAuditLogCreate },
        $transaction: mockTransaction
    }
}));

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    REDACTED_PATHS: []
}));

jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: () => null
}));

jest.unstable_mockModule('../../src/middleware/auditLogger.js', () => ({
    auditOrgAction: jest.fn().mockResolvedValue(null),
    auditProjectAction: jest.fn().mockResolvedValue(null),
    auditTeamAction: jest.fn().mockResolvedValue(null),
    auditAnalysisAction: jest.fn().mockResolvedValue(null),
    auditDataExport: jest.fn().mockResolvedValue(null),
    auditPasswordChange: jest.fn().mockResolvedValue(null),
    logAuditEvent: jest.fn().mockResolvedValue(null)
}));

describe('POST /auth/signup-organization — atomic user + organization registration', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        process.env.JWT_SECRET = 'test-secret-key-min-32-chars-long-enough';
        mockTransaction.mockImplementation(async (cb) => cb(txClient));
    });

    it('creates user, organization (OWNER), default policies, and session atomically', async () => {
        const { registerOrganizationAccount } = await import('../../src/services/auth/orgSignupService.js');

        mockUserFindUnique.mockResolvedValue(null);
        mockOrgFindUnique.mockResolvedValue(null);
        mockUserCreate.mockResolvedValue({
            id: 'user-org-1',
            email: 'founder@acme.io',
            name: 'Alex Founder',
            password: '$2b$10$hashedsecretvalue',
            image: null,
            createdAt: new Date('2026-12-08T00:00:00Z')
        });
        mockOrgCreate.mockImplementation(async ({ data }) => ({
            id: 'org-1',
            name: data.name,
            slug: data.slug,
            domain: data.domain,
            brandingJson: null,
            policies: data.policies,
            ownerId: data.ownerId,
            owner: { id: 'user-org-1', name: 'Alex Founder', email: 'founder@acme.io', image: null },
            _count: { members: 1, teams: 0, projects: 0, templates: 0, suites: 0 }
        }));
        mockSessionCreate.mockResolvedValue({ id: 'sess-org-1' });

        const result = await registerOrganizationAccount(
            {
                email: 'Founder@Acme.io',
                password: 'StrongPassword123!',
                name: 'Alex Founder',
                organizationName: 'Acme Biotech Inc',
                slug: 'acme-biotech',
                domain: 'acme.io'
            },
            'Mozilla/5.0',
            '127.0.0.1'
        );

        expect(mockTransaction).toHaveBeenCalledTimes(1);
        expect(mockUserCreate).toHaveBeenCalledWith({
            data: expect.objectContaining({
                email: 'founder@acme.io',
                name: 'Alex Founder'
            })
        });
        expect(mockOrgCreate).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                name: 'Acme Biotech Inc',
                slug: 'acme-biotech',
                domain: 'acme.io',
                ownerId: 'user-org-1',
                members: { create: { userId: 'user-org-1', role: 'OWNER' } }
            })
        }));
        expect(mockSessionCreate).toHaveBeenCalledTimes(1);
        expect(result.user.password).toBeUndefined();
        expect(result.token).toEqual(expect.any(String));
        expect(result.refreshToken).toEqual(expect.any(String));
        expect(result.organization.slug).toBe('acme-biotech');
        expect(result.organization.myRole).toBe('OWNER');
        expect(result.organization.policies.embeddings.mode).toBe('lexical_only');
    });

    it('rolls back user creation and throws 409 if requested slug is already taken', async () => {
        const { registerOrganizationAccount } = await import('../../src/services/auth/orgSignupService.js');

        mockUserFindUnique.mockResolvedValue(null);
        mockOrgFindUnique.mockResolvedValue({ id: 'existing-org' });

        await expect(registerOrganizationAccount({
            email: 'founder@acme.io',
            password: 'StrongPassword123!',
            organizationName: 'Acme Biotech',
            slug: 'acme-biotech'
        })).rejects.toMatchObject({
            statusCode: 409,
            message: expect.stringContaining('acme-biotech')
        });

        expect(mockUserCreate).not.toHaveBeenCalled();
        expect(mockOrgCreate).not.toHaveBeenCalled();
        expect(mockSessionCreate).not.toHaveBeenCalled();
    });

    it('rejects duplicate email with 409 before opening org creation', async () => {
        const { registerOrganizationAccount } = await import('../../src/services/auth/orgSignupService.js');

        mockUserFindUnique.mockResolvedValue({ id: 'existing-user' });

        await expect(registerOrganizationAccount({
            email: 'existing@acme.io',
            password: 'StrongPassword123!',
            organizationName: 'Acme Biotech'
        })).rejects.toMatchObject({
            statusCode: 409,
            message: 'User already exists'
        });

        expect(mockTransaction).not.toHaveBeenCalled();
        expect(mockOrgCreate).not.toHaveBeenCalled();
    });

    it('controller sets refresh cookie and returns 201 with user, token, and organization', async () => {
        const { signupOrganization } = await import('../../src/controllers/orgSignupController.js');

        mockUserFindUnique.mockResolvedValue(null);
        mockOrgFindUnique.mockResolvedValue(null);
        mockUserCreate.mockResolvedValue({
            id: 'user-org-2',
            email: 'lead@medcorp.org',
            name: 'Jordan Lead',
            password: '$2b$10$hashedsecretvalue',
            image: null,
            createdAt: new Date('2026-12-08T00:00:00Z')
        });
        mockOrgCreate.mockImplementation(async ({ data }) => ({
            id: 'org-2',
            name: data.name,
            slug: data.slug,
            domain: null,
            brandingJson: null,
            policies: data.policies,
            ownerId: data.ownerId,
            owner: { id: 'user-org-2', name: 'Jordan Lead', email: 'lead@medcorp.org', image: null },
            _count: { members: 1, teams: 0, projects: 0, templates: 0, suites: 0 }
        }));
        mockSessionCreate.mockResolvedValue({ id: 'sess-org-2' });

        const req = {
            body: {
                email: 'lead@medcorp.org',
                password: 'StrongPassword123!',
                name: 'Jordan Lead',
                organizationName: 'MedCorp Quality'
            },
            ip: '127.0.0.1',
            headers: { 'user-agent': 'jest-test' }
        };
        const res = {
            cookie: jest.fn(),
            status: jest.fn().mockReturnThis(),
            json: jest.fn()
        };
        const next = jest.fn();

        await signupOrganization(req, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(res.cookie).toHaveBeenCalledWith('refreshToken', expect.any(String), expect.objectContaining({ httpOnly: true }));
        expect(res.status).toHaveBeenCalledWith(201);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            user: expect.objectContaining({ email: 'lead@medcorp.org' }),
            token: expect.any(String),
            organization: expect.objectContaining({ name: 'MedCorp Quality', myRole: 'OWNER' })
        }));
    });

    it('validates signupOrganizationSchema cleanly including empty optional slug/domain', async () => {
        const { signupOrganizationSchema } = await import('../../src/utils/validationSchemas.js');

        const parsed = signupOrganizationSchema.parse({
            body: {
                email: 'admin@org.dev',
                password: 'StrongPassword123!',
                name: 'Org Admin',
                organizationName: 'Org Dev',
                slug: '',
                domain: ''
            }
        });

        expect(parsed.body.slug).toBeNull();
        expect(parsed.body.domain).toBeNull();
        expect(() => signupOrganizationSchema.parse({
            body: { email: 'admin@org.dev', password: 'StrongPassword123!', organizationName: 'Org Dev', slug: 'INVALID SLUG!' }
        })).toThrow();
    });
});
