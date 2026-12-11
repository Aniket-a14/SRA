import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
    REFUND_WINDOW_DAYS,
    BILLING_RECORD_RETENTION_YEARS,
    planRefundWindow,
    setupFeeRefundStatus,
    serverWorkStarted,
    billingRecordCutoff
} from '../../src/services/billing/refundPolicy.js';

const DAY = 24 * 60 * 60 * 1000;
const paid = new Date('2026-12-01T10:00:00.000Z');

describe('plan refund window', () => {
    it('is open on the day of payment and counts down', () => {
        const out = planRefundWindow({ firstPaymentAt: paid, now: new Date(paid.getTime() + 2 * DAY) });
        expect(out).toMatchObject({ known: true, eligible: true, daysLeft: 12, deadline: '2026-12-15T10:00:00.000Z' });
    });

    it('still counts the last instant of day 14, and refuses one millisecond later', () => {
        const edge = new Date(paid.getTime() + REFUND_WINDOW_DAYS * DAY);
        expect(planRefundWindow({ firstPaymentAt: paid, now: edge }).eligible).toBe(true);
        const late = planRefundWindow({ firstPaymentAt: paid, now: new Date(edge.getTime() + 1) });
        expect(late.eligible).toBe(false);
        expect(late.reason).toContain('law requires it or we charged in error');
    });

    it('says how long ago the window ended', () => {
        const out = planRefundWindow({ firstPaymentAt: paid, now: new Date(paid.getTime() + 20 * DAY) });
        expect(out).toMatchObject({ eligible: false, daysLeft: 0 });
        expect(out.reason).toContain('6 day(s) ago');
    });

    it('never guesses when the date is missing or not a date', () => {
        for (const firstPaymentAt of [undefined, null, '', 'not a date']) {
            const out = planRefundWindow({ firstPaymentAt, now: paid });
            expect(out).toMatchObject({ known: false, eligible: false, deadline: null });
        }
    });

    it('accepts the ISO string Dodo sends', () => {
        expect(planRefundWindow({ firstPaymentAt: '2026-12-01T10:00:00Z', now: new Date('2026-12-02T10:00:00Z') }).eligible).toBe(true);
    });
});

describe('setup fee refund rule', () => {
    it('is refundable until ops record that work started', () => {
        expect(setupFeeRefundStatus({ policies: { embeddings: { mode: 'lexical_only' } }, dedicatedServerRegion: 'EU' })).toMatchObject({ eligible: true, workStarted: false });
        expect(setupFeeRefundStatus({ policies: null })).toMatchObject({ eligible: true });
    });

    it.each([
        ['ops ticked work started', { serverWorkStartedAt: '2026-12-03T00:00:00.000Z' }],
        ['a server address was saved', { opsManagedTeiUrl: 'https://tei.example.com' }],
        ['it was provisioned', { provisionedAt: '2026-12-03T00:00:00.000Z' }],
        ['ops ticked server ready', { serverReadyAt: '2026-12-03T00:00:00.000Z' }]
    ])('is not refundable once %s', (_label, embeddings) => {
        const out = setupFeeRefundStatus({ policies: { embeddings }, dedicatedServerRegion: 'US' });
        expect(out).toMatchObject({ eligible: false, workStarted: true });
    });

    it('does not read the customer submitting the setup form as work starting', () => {
        // Submitting the form sets onboardingStatus IN_PROGRESS on the billing row, not any of these.
        expect(serverWorkStarted({ embeddings: { mode: 'zero_third_party_tei', provisioningStatus: 'PENDING_DEDICATED_TEI' } }).started).toBe(false);
    });
});

describe('billing record retention', () => {
    it('cuts off exactly 7 calendar years back', () => {
        expect(BILLING_RECORD_RETENTION_YEARS).toBe(7);
        expect(billingRecordCutoff(new Date('2033-12-11T10:00:00Z')).toISOString()).toBe('2026-12-11T10:00:00.000Z');
    });
});

describe('the Terms and Privacy pages say what this file enforces', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../frontend/app');
    const squash = (file) => readFileSync(path.join(root, file), 'utf8').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

    it('Terms gives the same refund window', () => {
        expect(squash('terms/page.tsx')).toContain(`within ${REFUND_WINDOW_DAYS} days of your first payment`);
    });

    it('Terms ties the setup fee to our team starting work', () => {
        expect(squash('terms/page.tsx')).toContain('refundable until our team starts work on the server');
    });

    it('Privacy gives the same retention period for billing records', () => {
        const privacy = squash('privacy/page.tsx');
        expect(privacy).toMatch(new RegExp(`Billing records .{0,6}${BILLING_RECORD_RETENTION_YEARS} years`));
    });
});
