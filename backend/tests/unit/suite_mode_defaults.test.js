import { describe, it, expect } from '@jest/globals';
import {
    generateSuiteChainSchema,
    generateSuiteNodeSchema,
    generateAllNodesSchema
} from '../../src/utils/validationSchemas.js';

// docs/ORGANIZATIONS.md ("Suites") states these defaults. A whole set is written by the model;
// a single slot is a free scaffold unless the caller asks for `ai` (the studio and the CLI rely on it).
const id = '00000000-0000-4000-8000-000000000001';

describe('suite generation mode defaults', () => {
    it('whole set: chain defaults to ai', () => {
        const parsed = generateSuiteChainSchema.parse({ body: { name: 'Suite', systemBrief: 'A system brief' } });
        expect(parsed.body.mode).toBe('ai');
    });

    it('whole set: generate-all defaults to ai', () => {
        const parsed = generateAllNodesSchema.parse({ params: { id }, body: {} });
        expect(parsed.body.mode).toBe('ai');
    });

    it('single slot: defaults to scaffold, and a body is optional', () => {
        const withBody = generateSuiteNodeSchema.parse({ params: { id, slotKey: 'urs' }, body: {} });
        expect(withBody.body.mode).toBe('scaffold');
        const parsedNoBody = generateSuiteNodeSchema.safeParse({ params: { id, slotKey: 'urs' } });
        expect(parsedNoBody.success).toBe(true);
    });

    it('single slot: ai must be asked for', () => {
        const parsed = generateSuiteNodeSchema.parse({ params: { id, slotKey: 'urs' }, body: { mode: 'ai' } });
        expect(parsed.body.mode).toBe('ai');
    });
});
