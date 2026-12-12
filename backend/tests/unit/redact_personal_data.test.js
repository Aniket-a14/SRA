import { describe, expect, it } from '@jest/globals';
import { redactPersonalData, readBrief, briefToText, personMatcher } from '../../src/services/knowledge/redactPersonalData.js';

const textOf = (doc) => JSON.stringify(redactPersonalData(doc).doc);
const run = (text) => redactPersonalData({ text }).doc.text;

const planted = () => ({
    projectTitle: 'Cold chain tracker',
    overview: { purpose: 'Mail priya.raman@acme.io or ops@vendor.example.com, call +91 98765 43210 or (415) 555-0199 or 212-555-0143.' },
    features: [{ name: 'Temperature alerts', functionalRequirements: [
        { id: 'FR-001', description: 'The system shall alert within 30 s when a sensor at 192.168.10.44 reports above 8 C.' },
        { id: 'FR-002', description: 'The system shall comply with 21 CFR Part 11, ISO/IEC 27001:2022 and IEEE 830, and run version 2.0.0.1 on port 8443.' },
        { id: 'FR-003', description: 'The system shall store up to 1073741824 bytes per tenant and keep 2000000000 records, effective 2026-12-12.' },
        { id: 'FR-005', description: 'Test data uses card 4111 1111 1111 1111, SSN 123-45-6789, Aadhaar 2345 6789 0124 and PAN ABCDE1234F.' },
    ] }],
});

describe('redactPersonalData removes contact details and ID numbers', () => {
    const text = textOf(planted());

    it.each([
        'priya.raman@acme.io', 'ops@vendor.example.com', '98765 43210', '555-0199', '555-0143',
        '192.168.10.44', '4111 1111 1111 1111', '123-45-6789', '2345 6789 0124', 'ABCDE1234F',
    ])('identifier %s', (value) => expect(text).not.toContain(value));

    it.each([
        'Cold chain tracker', 'within 30 s', 'above 8 C', '21 CFR Part 11', 'ISO/IEC 27001:2022', 'IEEE 830', '2.0.0.1',
        'port 8443', '1073741824', '2000000000', '2026-12-12', 'FR-001', 'Temperature alerts',
    ])('keeps %s', (value) => expect(text).toContain(value));

    it.each([
        ['an address with an apostrophe', "Mail mary.o'brien@acme.com now", 'mary'],
        ['an obfuscated address', 'Ping jsmith [at] acme [dot] com today', 'acme'],
        ['a bare mobile number', 'My number is 9876543210.', '9876543210'],
        ['an Indian toll-free number', 'Call 1800-123-4567 for help', '123-4567'],
        ['a passport', 'Passport no: K1234567', 'K1234567'],
        ['a date of birth', 'Date of birth: 04/07/1991', '1991'],
        ['a bank account', 'Account number 123456789012 is credited', '123456789012'],
        ['an employee ID', 'Employee ID EMP004521 is blocked', 'EMP004521'],
        ['a UPI handle', 'Pay rahul@okaxis today', 'okaxis'],
        ['a profile link', 'See linkedin.com/in/rahul-verma', 'rahul-verma'],
    ])('removes %s', (_, source, secret) => expect(run(source)).not.toContain(secret));

    it.each([
        ['a Singapore NRIC', 'NRIC S1234567D'], ['a Brazilian CPF', 'CPF 123.456.789-09'], ['an Emirates ID', 'ID 784-1987-1234567-1'],
        ['a Canadian SIN', 'SIN: 046 454 286'], ['a lower-case NINO', 'ni ab123456c'],
    ])('removes %s', (_, source) => expect(run(source)).toContain('[nationalId]'));

    it.each([
        'allow inbound traffic only from 203.0.113.45', 'Allowed IP addresses: 52.14.33.21, 34.201.10.5',
        'The SFTP server 52.14.33.21 receives the nightly file', 'Whitelist 8.8.8.8',
    ])('removes the public address in %p', (source) => expect(run(source)).not.toMatch(/\d+\.\d+\.\d+\.\d+/));

    it.each([
        'support +10 000 000 records', 'Order IDs range 6000000001 to 6999999999', 'build tools 34.0.0.1',
        'expose ports 8080 8443 9090 only', 'retry on HTTP status 5023 5024 5025', 'part number 4000-1234-5678',
        'as defined in 10.2.1.3 of this document', 'requirement 10.4.2.1 applies', 'Firmware 10.15.7.1 or later',
        'Support contact 2024-2025 cohort', 'Chrome 120.0.6099.71 and .NET 4.8.0.52', 'version 6.1.7601.0',
    ])('leaves %p alone', (source) => expect(run(source)).toBe(source));

    it('removes a value by what its field is called', () => {
        expect(redactPersonalData({ contactPhone: 9876501234, dob: '04071991' }).doc).toEqual({ contactPhone: expect.anything(), dob: '[personal]' });
        expect(redactPersonalData({ phone: ['080 1234 5678'] }).doc.phone).toEqual(['[phone]']);
    });
});

describe('redactPersonalData leaves names as written', () => {
    // Telling a name from a product or role name is guesswork, so it is not attempted. Users are told.
    it('changes nothing in a document that holds names and no contact details', () => {
        const doc = {
            author: 'Asha Rao', approvedBy: 'Kwabena Osei',
            stakeholders: [{ name: 'Sunita Verma', role: 'QA Lead' }],
            text: 'Sarah Jenkins owns builds on Jenkins. Amazon Aurora stores data. Mark the order as paid.\nApproved by: Priya Sharma',
        };
        expect(redactPersonalData(doc).doc).toEqual(doc);
    });
});

describe('personMatcher', () => {
    const mentions = personMatcher(['Priya Sharma', 'Mr. Kwabena Osei', 'Mark', 'tendai', "Sean O'Brien", 'Jan van der Berg', '王伟']);

    it.each([
        'Priya Sharma approves.', 'PRIYA SHARMA approves.', 'priya sharma approves.', 'Ask Priya.', 'Sharma signs.',
        'Osei receives the report.', 'Mark wants a CSV.', 'Sean O’Brien signs.', 'Ask Priya\nSharma.', '担当者は王伟です', 'Berg checks it.', 'ask tendai first', 'Tendai approves.',
    ])('finds a person in %p', (text) => expect(mentions(text)).toBe(true));

    it.each([
        'The system shall export a report.', 'The van shall be tracked.', 'Press the mr button.', 'A Berglund gauge.', 'Operators mark an order as paid.',
    ])('finds nobody in %p', (text) => expect(mentions(text)).toBe(false));

    it.each([undefined, null, [], ['', '  ']])('finds nobody when given %p', (names) => {
        expect(personMatcher(names)('Priya Sharma approves.')).toBe(false);
    });
});

describe('readBrief', () => {
    const spoken = 'Call +91 98765 43210 about stock.';

    it('joins the web app\'s list of words, so a number split across words is seen', () => {
        const brief = readBrief(JSON.stringify(spoken.split(' ')));
        expect(brief).toBe(spoken);
        expect(run(brief)).toBe('Call [phone] about stock.');
    });

    it('reads the structured form with its field names', () => {
        const brief = readBrief(JSON.stringify({ details: { note: spoken }, contactPhone: '080 1234 5678' }));
        const { doc } = redactPersonalData({ brief });
        expect(briefToText(doc.brief)).toBe('Call [phone] about stock.\n[phone]');
    });

    it.each(['plain text', '[not json', '[1, 2]', '  spaced  '])('leaves %p as text', (stored) => {
        expect(briefToText(readBrief(stored))).toBe(stored.trim());
    });

    it('has nothing to say about a missing brief', () => {
        expect(briefToText(readBrief(undefined))).toBe('');
        expect(briefToText(undefined)).toBe('');
    });
});

describe('redactPersonalData is safe to call in the finalize path', () => {
    it('does not change its input, keeps the shape and is deterministic', () => {
        const input = planted();
        const first = redactPersonalData(input);
        expect(input).toEqual(planted());
        expect(Object.keys(first.doc)).toEqual(Object.keys(input));
        expect(redactPersonalData(planted())).toEqual(first);
        expect(first.counts.email).toBeGreaterThan(0);
    });

    it.each([null, undefined, {}, { features: null }, { features: [null, 'plain string requirement'] }])(
        'accepts %p', (doc) => expect(redactPersonalData(doc).failed).toBeUndefined(),
    );

    it.each([
        ['a class instance', new (class Row { constructor() { this.note = 'mail a@b.com'; } })()],
        ['an object with its own prototype', Object.assign(Object.create({ kind: 'row' }), { note: 'mail a@b.com' })],
        ['an object from another realm', structuredClone({ note: 'mail a@b.com' })],
    ])('never passes %s through unread', (_, row) => {
        expect(textOf({ rows: [row] })).toBe('{"rows":[{"note":"mail [email]"}]}');
    });

    it('removes addresses used as keys without losing entries', () => {
        const { doc } = redactPersonalData({ raci: { 'a@x.io': 'Responsible', 'b@x.io': 'Accountable' } });
        expect(Object.keys(doc.raci)).toEqual(['[email]', '[email] 2']);
    });

    it('reaches values nested far deeper than the call stack', () => {
        let deep = 'mail a@b.com';
        for (let i = 0; i < 5000; i++) deep = { x: deep };
        const { doc, failed } = redactPersonalData({ overview: deep });
        expect(failed).toBeUndefined();
        let leaf = doc.overview;
        while (typeof leaf === 'object') leaf = leaf.x;
        expect(leaf).toBe('mail [email]');
    });

    it('returns nothing to index when it cannot finish', () => {
        const hostile = { note: 'priya@acme.io', get broken() { throw new Error('boom'); } };
        const out = redactPersonalData(hostile);
        expect(out.failed).toBe(true);
        expect(out.doc).toEqual({});
        expect(JSON.stringify(out)).not.toContain('priya');
    });

    it('stays fast on a large document and hostile strings', () => {
        const rows = Array.from({ length: 500 }, () => ({ statement: 'The system shall record every movement with time and quantity. '.repeat(4) }));
        const started = performance.now();
        redactPersonalData({ rows });
        redactPersonalData({ purpose: '1'.repeat(20000) + '@'.repeat(2000) + 'a.'.repeat(20000) });
        expect(performance.now() - started).toBeLessThan(5000);
    });
});
