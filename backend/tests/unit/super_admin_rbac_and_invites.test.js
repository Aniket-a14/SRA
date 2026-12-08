import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import crypto from 'node:crypto';

const mockPrisma = {
    platformAdmin: {
        upsert: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn()
    },
    platformAdminInvite: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn()
    },
    auditLog: {
        create: jest.fn().mockResolvedValue({ id: 'aud-1' }),
        findMany: jest.fn()
    },
    user: {
        update: jest.fn().mockResolvedValue({})
    },
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));

const {
    ensureBootstrapSuperAdmin,
    createPlatformAdminInvite,
    acceptPlatformAdminInvite,
    updatePlatformAdmin,
    hashInviteToken
} = await import('../../src/services/superAdmin/adminService.js');
const { requireSuperAdmin } = await import('../../src/middleware/superAdminMiddleware.js');

describe('Super Admin RBAC, Bootstrap & Invites', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        delete process.env.PLATFORM_SUPER_ADMIN_EMAILS;
    });

    it('bootstraps aniketsahaworkspace@gmail.com automatically as immutable FULL_ADMIN', async () => {
        mockPrisma.platformAdmin.upsert.mockResolvedValue({
            id: 'adm-boot',
            userId: 'usr-boot',
            email: 'aniketsahaworkspace@gmail.com',
            role: 'FULL_ADMIN',
            isBootstrap: true,
            status: 'ACTIVE'
        });

        const admin = await ensureBootstrapSuperAdmin({
            id: 'usr-boot',
            email: '  AniketSahaWorkspace@gmail.com ',
            hasPersonalWorkspace: false
        });

        expect(admin.role).toBe('FULL_ADMIN');
        expect(admin.isBootstrap).toBe(true);
        expect(mockPrisma.user.update).toHaveBeenCalledWith({
            where: { id: 'usr-boot' },
            data: { hasPersonalWorkspace: true }
        });
    });

    it('does not bootstrap ordinary user emails', async () => {
        const res = await ensureBootstrapSuperAdmin({ id: 'u2', email: 'regular@example.com' });
        expect(res).toBeNull();
        expect(mockPrisma.platformAdmin.upsert).not.toHaveBeenCalled();
    });

    it('requireSuperAdmin rejects API keys even for active super admins', async () => {
        const mw = requireSuperAdmin('VIEWER');
        const next = jest.fn();
        await mw({ user: { userId: 'usr-boot', authMethod: 'apiKey' } }, {}, next);
        const err = next.mock.calls[0][0];
        expect(err).toBeInstanceOf(Error);
        expect(err.statusCode).toBe(403);
    });

    it('requireSuperAdmin allows VIEWER on read routes and rejects VIEWER on FULL_ADMIN routes', async () => {
        mockPrisma.platformAdmin.findUnique.mockResolvedValue({
            id: 'adm-v',
            userId: 'usr-v',
            email: 'viewer@example.com',
            role: 'VIEWER',
            isBootstrap: false,
            status: 'ACTIVE',
            user: { deletedAt: null }
        });

        const nextRead = jest.fn();
        await requireSuperAdmin('VIEWER')({ user: { userId: 'usr-v', authMethod: 'session' } }, {}, nextRead);
        expect(nextRead).toHaveBeenCalledWith();

        const nextWrite = jest.fn();
        await requireSuperAdmin('FULL_ADMIN')({ user: { userId: 'usr-v', authMethod: 'session' } }, {}, nextWrite);
        expect(nextWrite.mock.calls[0][0].statusCode).toBe(403);
    });

    it('hashes invite tokens and enforces exact email matching on acceptance', async () => {
        mockPrisma.platformAdmin.findUnique.mockResolvedValue(null);
        mockPrisma.platformAdminInvite.create.mockImplementation(async ({ data }) => ({
            id: 'inv-1',
            email: data.email,
            role: data.role,
            expiresAt: data.expiresAt,
            createdAt: new Date()
        }));

        const created = await createPlatformAdminInvite({
            email: 'CoAdmin@Example.com',
            role: 'VIEWER',
            invitedById: 'usr-boot'
        });

        expect(created.invite.email).toBe('coadmin@example.com');
        const tokenFromUrl = new URL(created.inviteUrl).searchParams.get('token');
        const createCall = mockPrisma.platformAdminInvite.create.mock.calls[0][0].data;
        expect(createCall.tokenHash).toBe(hashInviteToken(tokenFromUrl));
        expect(createCall.tokenHash).not.toBe(tokenFromUrl);

        mockPrisma.platformAdminInvite.findUnique.mockResolvedValue({
            id: 'inv-1',
            email: 'coadmin@example.com',
            role: 'VIEWER',
            invitedById: 'usr-boot',
            expiresAt: new Date(Date.now() + 60_000),
            acceptedAt: null,
            revokedAt: null
        });

        await expect(
            acceptPlatformAdminInvite({
                token: tokenFromUrl,
                userId: 'u-wrong',
                userEmail: 'intruder@example.com'
            })
        ).rejects.toMatchObject({ statusCode: 403 });

        mockPrisma.platformAdmin.upsert.mockResolvedValue({
            id: 'adm-2',
            userId: 'u-right',
            email: 'coadmin@example.com',
            role: 'VIEWER',
            isBootstrap: false,
            status: 'ACTIVE',
            createdAt: new Date()
        });

        const accepted = await acceptPlatformAdminInvite({
            token: tokenFromUrl,
            userId: 'u-right',
            userEmail: 'CoAdmin@Example.com'
        });
        expect(accepted.status).toBe('ACTIVE');
        expect(accepted.role).toBe('VIEWER');
    });

    it('blocks revoking the bootstrap super admin or revoking yourself', async () => {
        mockPrisma.platformAdmin.findUnique.mockResolvedValue({
            id: 'adm-boot',
            userId: 'usr-boot',
            email: 'aniketsahaworkspace@gmail.com',
            role: 'FULL_ADMIN',
            isBootstrap: true,
            status: 'ACTIVE'
        });
        await expect(
            updatePlatformAdmin({ adminId: 'adm-boot', action: 'revoke', actorUserId: 'other-admin' })
        ).rejects.toMatchObject({ statusCode: 403 });

        mockPrisma.platformAdmin.findUnique.mockResolvedValue({
            id: 'adm-self',
            userId: 'usr-self',
            email: 'self@example.com',
            role: 'FULL_ADMIN',
            isBootstrap: false,
            status: 'ACTIVE'
        });
        await expect(
            updatePlatformAdmin({ adminId: 'adm-self', action: 'revoke', actorUserId: 'usr-self' })
        ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('verify hashInviteToken uses sha256 deterministically', () => {
        expect(hashInviteToken('abc')).toBe(crypto.createHash('sha256').update('abc').digest('hex'));
    });
});
