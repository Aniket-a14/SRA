/**
 * One-off setup fee link for an organization that added a dedicated indexing server after it
 * bought its plan. The self-serve checkout charges the $149 setup only when a server is chosen at
 * purchase; a server added later (or set up by hand) has nowhere to pay it, so ops send this link.
 *
 * The link is a Dodo checkout session whose cart holds the setup product and nothing else, so the
 * payment has no subscription. The webhook cannot read it as a plan event: activation needs a
 * subscription id, and a refund is matched to an organization by subscription id, so refunding
 * this payment never touches the plan. Its metadata uses `setupFeeOrganizationId`, not
 * `organizationId`, so the plan code never takes it for an activation.
 */
import prisma from '../../config/prisma.js';
import { logAuditEvent } from '../../middleware/auditLogger.js';
import { billingError, dodoJsonRequest, frontendUrl } from './dodoApi.js';
import { orgSetupProductFor } from './orgCheckoutService.js';
import { ErrorCodes } from '../../utils/errorCodes.js';

// Each label of the domain excludes '.', so there is one way to split an address and no
// backtracking: a hostile string of dots cannot make the match slow. Length is checked first.
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const MAX_EMAIL_LENGTH = 254;

export async function createOrgSetupFeeLink({
    orgId,
    email,
    actorUserId,
    ipAddress = null,
    userAgent = null,
    db = prisma,
    env = process.env,
    fetchImpl = fetch
} = {}) {
    const to = String(email || '').trim().toLowerCase();
    if (to.length > MAX_EMAIL_LENGTH || !EMAIL.test(to)) {
        throw billingError('A valid customer email address is required for the payment link.', 400, ErrorCodes.VALIDATION_FAILED);
    }
    const productId = orgSetupProductFor(env);
    if (!productId) {
        throw billingError('The setup fee product is not configured (DODO_PRODUCT_ORG_SETUP_ID).', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    const org = await db.organization.findUnique({
        where: { id: orgId },
        select: { id: true, slug: true, name: true, billing: { select: { status: true, dedicatedServerRegion: true } } }
    });
    if (!org) throw billingError('Organization not found', 404, ErrorCodes.VALIDATION_FAILED);

    // A trial or cancelled organization pays the setup with its plan, at checkout.
    const status = org.billing?.status;
    if (!['ACTIVE', 'PAST_DUE', 'MANUAL'].includes(status)) {
        throw billingError(
            'This organization has no plan yet. The setup fee is charged with its plan at checkout.',
            409,
            ErrorCodes.BILLING_NO_SUBSCRIPTION
        );
    }

    // The fee is for a dedicated server: with none on the organization there is nothing to charge for.
    if (!org.billing?.dedicatedServerRegion) {
        throw billingError(
            'This organization has no dedicated server yet. Choose its server region first, then send the setup fee link.',
            409,
            ErrorCodes.PLAN_REQUIRED
        );
    }

    const base = frontendUrl(env);
    const payload = await dodoJsonRequest('/checkouts', {
        method: 'POST',
        body: {
            product_cart: [{ product_id: productId, quantity: 1 }],
            customer: { email: to },
            return_url: `${base}/org/${encodeURIComponent(org.slug)}/settings`,
            cancel_url: `${base}/org/${encodeURIComponent(org.slug)}/settings`,
            metadata: { kind: 'org_setup_fee', setupFeeOrganizationId: org.id }
        },
        env,
        fetchImpl,
        errorMessage: 'Could not create the payment link right now.',
        context: 'dodo org setup fee link'
    });
    if (!payload?.checkout_url) {
        throw billingError('Could not create the payment link right now.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }

    await logAuditEvent({
        userId: actorUserId,
        organizationId: org.id,
        action: 'PLATFORM_OPS_ORG_SETUP_FEE_LINK_CREATED',
        resource: 'Organization',
        resourceId: org.id,
        ipAddress,
        userAgent,
        status: 'success',
        // No address and no link: the link pays on its own and is not stored.
        metadata: { orgSlug: org.slug, sessionId: payload.session_id || null }
    });

    return {
        orgSlug: org.slug,
        checkoutUrl: payload.checkout_url,
        // Dodo's default for a checkout session; each link is single use.
        expiresInHours: 24
    };
}
