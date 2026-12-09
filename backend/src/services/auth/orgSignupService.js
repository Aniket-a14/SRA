import crypto from 'node:crypto';
import prisma from '../../config/prisma.js';
import { hashPassword } from '../../utils/passwordUtils.js';
import { signToken } from '../../config/jwt.js';
import { isBootstrapSuperAdminEmail } from '../superAdmin/adminService.js';
import { createSession } from './sessionService.js';
import { toPublicUser } from './authService.js';
import { auditOrgAction } from '../../middleware/auditLogger.js';
import { notifyPlatformOps } from '../superAdmin/opsNotifier.js';
import {
    baseSlugFromName,
    buildDefaultOrgPolicies,
    createOrganizationInTx,
    formatOrganizationSummary
} from '../orgService.js';

/**
 * Resolve a collision-free organization slug inside an open transaction so auto-generated slugs
 * never poison a PostgreSQL transaction with a P2002 before inserting.
 */
async function resolveAvailableOrgSlug(tx, organizationName, requestedSlug = null) {
    const base = baseSlugFromName(requestedSlug || organizationName);
    if (requestedSlug) {
        const taken = await tx.organization.findUnique({ where: { slug: base }, select: { id: true } });
        if (taken) {
            const error = new Error(`Organization slug "${base}" is already taken`);
            error.statusCode = 409;
            throw error;
        }
        return base;
    }

    for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = attempt === 0
            ? `${base}-${crypto.randomBytes(2).toString('hex')}`
            : `${base}-${crypto.randomBytes(3).toString('hex')}`;
        const taken = await tx.organization.findUnique({ where: { slug: candidate }, select: { id: true } });
        if (!taken) return candidate;
    }

    return `${base}-${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Atomically creates a user, initializes their Organization (with OWNER membership and default
 * governance/embedding policies), and opens their initial authenticated session in one transaction.
 */
export const registerOrganizationAccount = async (
    { email, password, name, organizationName, slug = null, domain = null },
    userAgent = null,
    ip = null
) => {
    const trimmedEmail = String(email || '').trim().toLowerCase();
    const existingUser = await prisma.user.findUnique({ where: { email: trimmedEmail } });
    if (existingUser) {
        const error = new Error('User already exists');
        error.statusCode = 409;
        throw error;
    }

    const hashedPassword = await hashPassword(password);
    const initialPolicies = await buildDefaultOrgPolicies();

    const { user, createdOrg, refreshToken, sessionId } = await prisma.$transaction(async (tx) => {
        const dupUser = await tx.user.findUnique({ where: { email: trimmedEmail }, select: { id: true } });
        if (dupUser) {
            const error = new Error('User already exists');
            error.statusCode = 409;
            throw error;
        }

        const resolvedSlug = await resolveAvailableOrgSlug(tx, organizationName, slug || null);

        const createdUser = await tx.user.create({
            data: {
                email: trimmedEmail,
                password: hashedPassword,
                name,
                hasPersonalWorkspace: isBootstrapSuperAdminEmail(trimmedEmail)
            }
        });

        const orgRecord = await createOrganizationInTx(tx, createdUser.id, {
            name: organizationName,
            slug: resolvedSlug,
            domain: domain || null,
            initialPolicies
        });

        const session = await createSession(createdUser.id, userAgent, ip, { db: tx });

        return {
            user: createdUser,
            createdOrg: orgRecord,
            refreshToken: session.refreshToken,
            sessionId: session.sessionId
        };
    }).catch((err) => {
        if (err?.code === 'P2002') {
            const target = Array.isArray(err.meta?.target) ? err.meta.target.join(',') : String(err.meta?.target || '');
            const conflict = new Error(
                target.includes('slug')
                    ? `Organization slug "${slug || baseSlugFromName(organizationName)}" is already taken`
                    : 'User already exists'
            );
            conflict.statusCode = 409;
            throw conflict;
        }
        throw err;
    });

    await auditOrgAction(user.id, createdOrg.id, 'ORG_CREATED', {
        name: createdOrg.name,
        slug: createdOrg.slug,
        via: 'signup-organization'
    });
    void notifyPlatformOps({
        eventType: 'ORG_CREATED',
        summary: `New Organization signed up: ${createdOrg.slug}`,
        fields: {
            orgSlug: createdOrg.slug,
            planTier: 'TRIAL',
            onboardingStatus: 'NEEDS_SETUP'
        }
    });

    const token = signToken({ userId: user.id, email: user.email, sessionId });
    return {
        user: toPublicUser(user),
        token,
        refreshToken,
        sessionId,
        organization: formatOrganizationSummary(createdOrg, 'OWNER')
    };
};
