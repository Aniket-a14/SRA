import { describe, it, expect } from '@jest/globals';
import { assertWithinOrderLimit, orderLimitCents, teamRecurringCents } from '../../src/services/billing/orderLimit.js';

describe('online order limit', () => {
    it('reads the cap in cents, and treats unset, zero or garbage as no cap', () => {
        expect(orderLimitCents({ BILLING_MAX_ORDER_CENTS: '300000' })).toBe(300000);
        for (const v of [undefined, '', '0', '-5', 'abc']) expect(orderLimitCents({ BILLING_MAX_ORDER_CENTS: v })).toBeNull();
    });

    it('allows a total exactly at the cap and refuses one cent over, with a 422 that says what to do', () => {
        const env = { BILLING_MAX_ORDER_CENTS: '300000' };
        expect(() => assertWithinOrderLimit(300000, env)).not.toThrow();
        let err;
        try { assertWithinOrderLimit(300001, env); } catch (e) { err = e; }
        expect(err.statusCode).toBe(422);
        expect(err.message).toBe('Online checkout is limited to $3,000 per order for now, and this plan is over it. Choose monthly billing or fewer people, or request a quote and we will set it up for you.');
    });

    it('never refuses anything without a cap', () => {
        expect(() => assertWithinOrderLimit(99_999_999, {})).not.toThrow();
    });

    it('prices Team the way the pricing page does: $49 and $10 a person monthly, $468 and $96 yearly', () => {
        expect(teamRecurringCents('monthly', 0)).toBe(4900);
        expect(teamRecurringCents('monthly', 3)).toBe(7900);
        expect(teamRecurringCents('annual', 0)).toBe(46800);
        expect(teamRecurringCents('annual', 26)).toBe(46800 + 26 * 9600);
        expect(teamRecurringCents('annual', -4)).toBe(46800);
    });
});
