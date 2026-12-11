import { readFileSync } from 'node:fs';
import { ORG_INCLUDED_PEOPLE } from '../../src/config/orgPlan.js';
import { ORG_INCLUDED_PEOPLE as FROM_PRICING, MIN_ORG_SEATS, extraOrgPeople } from '../../src/services/billing/orgPricing.js';

// The Organization base plan covers 20 people. The number lives in one module; these checks make
// sure the database default and the browser copy cannot drift away from it.
describe('Organization included people', () => {
    it('is 20, and pricing re-exports the same value', () => {
        expect(ORG_INCLUDED_PEOPLE).toBe(20);
        expect(FROM_PRICING).toBe(ORG_INCLUDED_PEOPLE);
        expect(MIN_ORG_SEATS).toBe(20);
        expect(extraOrgPeople(20)).toBe(0);
        expect(extraOrgPeople(21)).toBe(1);
    });

    it('matches the seatLimit default in the Prisma schema, so a new trial gets the same seats', () => {
        const schema = readFileSync(new URL('../../prisma/schema.prisma', import.meta.url), 'utf8');
        const block = schema.slice(schema.indexOf('model OrganizationBilling'));
        const match = block.match(/seatLimit\s+Int\s+@default\((\d+)\)/);
        expect(Number(match[1])).toBe(ORG_INCLUDED_PEOPLE);
    });

    it('matches the number the website mirrors in frontend/lib/org-billing.ts', () => {
        const web = readFileSync(new URL('../../../frontend/lib/org-billing.ts', import.meta.url), 'utf8');
        expect(Number(web.match(/export const ORG_INCLUDED_PEOPLE = (\d+)/)[1])).toBe(ORG_INCLUDED_PEOPLE);
    });
});
