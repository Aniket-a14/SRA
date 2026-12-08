import {
    ALL_BUILTIN_FORMAT_SPECS,
    BUILTIN_SUITE_BLUEPRINTS,
    buildFormatSchema,
    buildFormatGuidelines,
    validateFormatSpecV2,
    resolveFormatSpec
} from '../../src/formats/index.js';
import { normalizeFormatDoc } from '../../src/formats/normalize.js';

describe('FormatSpecV2 & Template Engine', () => {
    it('registers built-in GxP and V-Model document formats alongside core 4 SRS standards', () => {
        expect(Object.keys(ALL_BUILTIN_FORMAT_SPECS)).toEqual(
            expect.arrayContaining(['ieee830', 'iso29148', 'volere', 'agile-prd', 'urs', 'frs', 'ds', 'iq', 'oq', 'pq', 'rtm'])
        );
        const gamp5 = BUILTIN_SUITE_BLUEPRINTS.find((b) => b.id === 'gamp5-validation');
        expect(gamp5).toBeDefined();
        expect(gamp5.nodes.map((d) => d.slotKey)).toEqual([
            'urs', 'frs', 'ds', 'iq', 'oq', 'pq', 'rtm'
        ]);
    });

    it('validates FormatSpecV2 definitions and compiles JSON schemas + guidelines for table, traceability-matrix, and customAttributes', () => {
        const customSpec = {
            id: 'gxp-urs',
            name: 'Company GxP URS',
            category: 'URS',
            idPrefix: 'URS',
            customAttributes: [
                { key: 'riskClass', label: 'Risk Class', kind: 'enum', options: ['High', 'Medium', 'Low'] },
                { key: 'regulatoryRef', label: 'Regulatory Reference', kind: 'string' }
            ],
            sections: [
                {
                    id: 'purpose',
                    number: '1',
                    title: 'Scope',
                    kind: 'group',
                    fields: [{ id: 'summary', label: 'Summary', kind: 'prose' }]
                },
                {
                    id: 'userRequirements',
                    number: '2',
                    title: 'User Requirements',
                    kind: 'feature-list',
                    requirementModel: 'iso-29148'
                },
                {
                    id: 'testCases',
                    number: '3',
                    title: 'Verification Matrix',
                    kind: 'table',
                    columns: [
                        { key: 'tcId', label: 'TC ID', kind: 'string', required: true },
                        { key: 'status', label: 'Status', kind: 'enum', options: ['Pass', 'Fail', 'Pending'] }
                    ]
                },
                {
                    id: 'traceMatrix',
                    number: '4',
                    title: 'RTM',
                    kind: 'traceability-matrix',
                    sourceSection: 'userRequirements',
                    targetSection: 'testCases'
                }
            ]
        };

        const check = validateFormatSpecV2(customSpec);
        expect(check.valid).toBe(true);

        const resolved = resolveFormatSpec({ formatSpecSnapshot: check.normalizedSpec });
        const schema = buildFormatSchema(resolved);
        expect(schema.properties.userRequirements).toBeDefined();
        expect(schema.properties.userRequirements.items.properties.functionalRequirements.items.properties.riskClass).toBeDefined();
        expect(schema.properties.testCases.type).toBe('array');
        expect(schema.properties.traceMatrix.type).toBe('array');

        const promptText = buildFormatGuidelines(resolved);
        expect(promptText).toContain('URS-');
        expect(promptText).toContain('riskClass');
        expect(promptText).toContain('Verification Matrix');
        expect(promptText).toContain('Traceability Matrix');

        const normalized = normalizeFormatDoc({
            testCases: [{ tcId: 'TC-1', status: 'pass' }]
        }, resolved);
        expect(normalized.testCases[0].status).toBe('Pass');
    });

    it('rejects invalid FormatSpecV2 inputs deterministically', () => {
        const bad = validateFormatSpecV2({
            id: 'BAD ID',
            name: '',
            sections: [{ id: 't1', kind: 'table', title: 'Bad Table', columns: [] }]
        });
        expect(bad.valid).toBe(false);
        expect(bad.errors.length).toBeGreaterThanOrEqual(2);
    });
});
