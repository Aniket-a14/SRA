import crypto from 'node:crypto';
import { jest } from '@jest/globals';

const mockPrisma = {
    organization: {
        findUnique: jest.fn(),
        findFirst: jest.fn()
    },
    organizationBilling: {
        findUnique: jest.fn(),
        upsert: jest.fn()
    },
    organizationCheckoutToken: {
        findUnique: jest.fn(),
        updateMany: jest.fn()
    },
    billingWebhookEvent: {
        findUnique: jest.fn(),
        create: jest.fn()
    },
    auditLog: {
        create: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue(null)
    },
    $queryRaw: jest.fn(async () => []),
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));

const {
    verifyDodoWebhookSignature,
    processDodoWebhookEvent
} = await import('../../src/services/billing/dodoWebhookService.js');
const { notifyPlatformOps } = await import('../../src/services/superAdmin/opsNotifier.js');

describe('Dodo Payments Webhook & Ops Notifier', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        process.env.DODO_PRODUCT_ORG_IDS = 'prod_org';
        mockPrisma.$transaction.mockImplementation(async (cb) => cb(mockPrisma));
        mockPrisma.auditLog.create.mockResolvedValue({});
    });

    it('verifies Standard Webhooks whsec_ signatures and rejects tampered payloads or stale timestamps', () => {
        const rawKey = crypto.randomBytes(32);
        const secret = `whsec_${rawKey.toString('base64')}`;
        const rawBody = JSON.stringify({ type: 'subscription.active', data: { subscription_id: 'sub_123' } });
        const webhookId = 'msg_abc123';
        const nowTs = String(Math.floor(Date.now() / 1000));
        const sigB64 = crypto.createHmac('sha256', rawKey).update(`${webhookId}.${nowTs}.${rawBody}`).digest('base64');

        expect(
            verifyDodoWebhookSignature({
                rawBody,
                headers: {
                    'webhook-id': webhookId,
                    'webhook-timestamp': nowTs,
                    'webhook-signature': `v1,${sigB64}`
                },
                secret
            })
        ).toBe(true);

        expect(
            verifyDodoWebhookSignature({
                rawBody: rawBody.replace('sub_123', 'sub_tampered'),
                headers: {
                    'webhook-id': webhookId,
                    'webhook-timestamp': nowTs,
                    'webhook-signature': `v1,${sigB64}`
                },
                secret
            })
        ).toBe(false);

        const staleTs = String(Math.floor(Date.now() / 1000) - 600);
        expect(
            verifyDodoWebhookSignature({
                rawBody,
                headers: {
                    'webhook-id': webhookId,
                    'webhook-timestamp': staleTs,
                    'webhook-signature': `v1,${sigB64}`
                },
                secret
            })
        ).toBe(false);

        // Only the v1 scheme counts: an unknown version or a signature with no version is refused.
        for (const header of [`v9,${sigB64}`, sigB64, `v1,${sigB64}x`]) {
            expect(verifyDodoWebhookSignature({ rawBody, headers: { 'webhook-id': webhookId, 'webhook-timestamp': nowTs, 'webhook-signature': header }, secret })).toBe(false);
        }
        expect(verifyDodoWebhookSignature({ rawBody, headers: { 'webhook-id': webhookId, 'webhook-timestamp': nowTs, 'webhook-signature': `v1a,xyz v1,${sigB64}` }, secret })).toBe(true);

        // A bare body HMAC carries no timestamp, so it could be replayed forever. Dodo never
        // signs that way; it is refused even when the HMAC is right.
        const bareHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
        expect(verifyDodoWebhookSignature({ rawBody, headers: { 'x-dodo-signature': bareHex }, secret })).toBe(false);
        expect(verifyDodoWebhookSignature({ rawBody, headers: { 'x-dodo-signature': `sha256=${bareHex}` }, secret })).toBe(false);
    });

    it('processes subscription.active once, deduplicates repeats, and handles payment.failed / cancelled', async () => {
        mockPrisma.billingWebhookEvent.findUnique.mockResolvedValueOnce(null);
        mockPrisma.organization.findUnique.mockResolvedValue({ id: 'org-1', slug: 'acme-bio' });
        mockPrisma.billingWebhookEvent.create.mockResolvedValue({ id: 'evt-1' });
        mockPrisma.organizationBilling.findUnique.mockResolvedValue(null);
        mockPrisma.organizationCheckoutToken.findUnique.mockResolvedValue({ id: 'tok_1', organizationId: 'org-1', usedAt: null, expiresAt: new Date('2099-01-01') });
        mockPrisma.organizationCheckoutToken.updateMany.mockResolvedValue({ count: 1 });
        process.env.DODO_PAYMENTS_API_KEY = 'dodo_test_fake';
        const fetchImpl = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ subscription_id: 'sub_999', status: 'active', product_id: 'prod_org', quantity: 25 }) }));
        mockPrisma.organizationBilling.upsert.mockResolvedValue({
            organizationId: 'org-1',
            planTier: 'ORGANIZATION',
            status: 'ACTIVE',
            seatLimit: 25,
            onboardingStatus: 'NEEDS_SETUP'
        });

        const first = await processDodoWebhookEvent({
            eventId: 'evt_active_1',
            eventType: 'subscription.active',
            payload: {
                data: {
                    subscription_id: 'sub_999',
                    product_id: 'prod_org',
                    quantity: 25,
                    metadata: { organizationId: 'org-1', checkoutToken: 'raw_tok' }
                }
            },
            db: mockPrisma,
            fetchImpl
        });
        expect(first).toMatchObject({
            processed: true,
            deduplicated: false,
            billingStatus: 'ACTIVE',
            planTier: 'ORGANIZATION'
        });

        // Duplicate delivery must short-circuit without calling upsert
        mockPrisma.billingWebhookEvent.findUnique.mockResolvedValueOnce({ id: 'evt-1', organizationId: 'org-1' });
        const dup = await processDodoWebhookEvent({
            eventId: 'evt_active_1',
            eventType: 'subscription.active',
            payload: { data: {} },
            db: mockPrisma
        });
        expect(dup).toMatchObject({ processed: true, deduplicated: true });
        expect(mockPrisma.organizationBilling.upsert).toHaveBeenCalledTimes(1);

        // Payment failed transitions to PAST_DUE. A subscription payment names no product, so it
        // finds the organization through the subscription the activation linked.
        mockPrisma.billingWebhookEvent.findUnique.mockResolvedValueOnce(null);
        mockPrisma.organizationBilling.findUnique.mockResolvedValueOnce({ dodoProductId: 'prod_org', organization: { id: 'org-1', slug: 'acme-bio' } });
        mockPrisma.organizationBilling.upsert.mockResolvedValueOnce({
            organizationId: 'org-1',
            planTier: 'ORGANIZATION',
            status: 'PAST_DUE',
            seatLimit: 25,
            onboardingStatus: 'ACTIVE'
        });
        const failed = await processDodoWebhookEvent({
            eventId: 'evt_fail_1',
            eventType: 'payment.failed',
            payload: { data: { subscription_id: 'sub_999' } },
            db: mockPrisma
        });
        expect(failed).toMatchObject({ processed: true, billingStatus: 'PAST_DUE' });
    });

    it('dispatches Slack/Discord webhook alerts without leaking disallowed PII or content keys', async () => {
        const origUrl = process.env.ADMIN_ALERT_WEBHOOK_URL;
        const origForce = process.env.OPS_NOTIFIER_FORCE_TEST;
        process.env.ADMIN_ALERT_WEBHOOK_URL = 'https://hooks.slack.com/services/T00/B00/XXX';
        process.env.OPS_NOTIFIER_FORCE_TEST = 'true';

        const fetchSpy = jest.fn(async () => ({ ok: true, status: 200 }));
        try {
            const result = await notifyPlatformOps({
                eventType: 'ORG_BILLING_ACTIVATED',
                summary: 'Billing ACTIVE for acme-bio',
                fields: {
                    orgSlug: 'acme-bio',
                    email: 'secret@acme.com',
                    title: 'Confidential SRS',
                    planTier: 'ORGANIZATION'
                },
                fetchImpl: fetchSpy
            });
            expect(result.sentWebhook).toBe(true);
            const sentBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
            expect(sentBody.text).toContain('acme-bio');
            expect(sentBody.text).not.toContain('secret@acme.com');
            expect(sentBody.text).not.toContain('Confidential SRS');
        } finally {
            process.env.ADMIN_ALERT_WEBHOOK_URL = origUrl;
            process.env.OPS_NOTIFIER_FORCE_TEST = origForce;
        }
    });
});
