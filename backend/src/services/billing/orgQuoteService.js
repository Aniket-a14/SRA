/**
 * Quote requests for Organization orders that are over the online order cap.
 *
 * The owner leaves a contact address and an optional note; the request is stored and ops are told by
 * email. The contact address stays in our database and the admin console: the ops notifier never
 * carries addresses, so the notice names only the organization and the plan asked for.
 */
import prisma from '../../config/prisma.js';
import { assertOrgAccess } from '../../utils/ownership.js';
import { notifyPlatformOps } from '../superAdmin/opsNotifier.js';
import { buildOrgInvoice } from './orgPricing.js';
import { orderLimitCents } from './orderLimit.js';
import { billingError } from './dodoApi.js';
import { ErrorCodes } from '../../utils/errorCodes.js';

/** One open request per organization is enough; a second ask updates the first instead of piling up. */
export const QUOTE_OPEN_STATUS = 'OPEN';

export async function createOrgQuoteRequest(
    userId,
    orgIdOrSlug,
    { cycle, people, serverRegion = null, contactEmail, note = null, env = process.env, db = prisma, fetchImpl = fetch } = {}
) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'OWNER', db);
    const invoice = buildOrgInvoice({ cycle, people, serverRegion });

    // A quote is for an order the online checkout would refuse. Anything else can simply be bought.
    const limit = orderLimitCents(env);
    if (limit === null || invoice.subtotalCents <= limit) {
        throw billingError('This plan can be bought online, so it does not need a quote.', 422, ErrorCodes.VALIDATION_FAILED);
    }

    const email = String(contactEmail || '').trim().toLowerCase();
    if (!email) {
        throw billingError('Add an email address so we know where to send the quote.', 400, ErrorCodes.VALIDATION_FAILED);
    }
    const cleanNote = note ? String(note).trim().slice(0, 1000) : null;

    const data = {
        requestedByUserId: userId,
        contactEmail: email,
        note: cleanNote || null,
        cycle: invoice.cycle,
        people: invoice.people,
        serverRegion: invoice.serverRegion,
        totalCents: invoice.subtotalCents
    };

    const existing = await db.organizationQuoteRequest.findFirst({
        where: { organizationId: organization.id, status: QUOTE_OPEN_STATUS },
        orderBy: { createdAt: 'desc' },
        select: { id: true }
    });
    const record = existing
        ? await db.organizationQuoteRequest.update({ where: { id: existing.id }, data, select: { id: true } })
        : await db.organizationQuoteRequest.create({
            data: { organizationId: organization.id, ...data },
            select: { id: true }
        });

    await notifyPlatformOps({
        eventType: 'ORG_QUOTE_REQUESTED',
        summary: `${organization.slug} asked for a quote: ${invoice.people} people, ${invoice.cycle}${invoice.serverRegion ? `, ${invoice.serverRegion} server` : ''}, about $${(invoice.subtotalCents / 100).toLocaleString('en-US')}.${existing ? ' (Updated an earlier request.)' : ''} Their contact address is in the console.`,
        fields: {
            orgSlug: organization.slug,
            cycle: invoice.cycle,
            people: invoice.people,
            serverRegion: invoice.serverRegion || 'none',
            totalUsd: invoice.subtotalCents / 100
        },
        fetchImpl
    });

    return { id: record.id, updated: Boolean(existing) };
}
