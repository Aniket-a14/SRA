import { describe, it, expect } from '@jest/globals';
import fs from 'fs';
import { analyzeSchema } from '../../src/utils/validationSchemas.js';

/**
 * The website's "start an analysis" example sent `inputText` and `projectTitle`, which the API
 * rejects. The published request body is checked against the schema the route really uses.
 */
const docs = fs.readFileSync(new URL('../../../frontend/lib/docs-data.ts', import.meta.url), 'utf8');

describe('published API example', () => {
    it('sends a body the analyze route accepts', () => {
        // The cURL tab is a template literal: `\\\n` is a shell line break, `\n` a newline.
        const match = /curl -X POST [^`]*?\/api\/v1\/analyze [^`]*?-d '(\{[^']*\})'/.exec(docs);
        expect(match).not.toBeNull();
        const body = JSON.parse(match[1].replace(/\\n/g, '\n'));

        const result = analyzeSchema.safeParse({ body });
        expect(result.error?.issues ?? []).toEqual([]);
        expect(Object.keys(result.data.body).sort()).toEqual(Object.keys(body).sort());
    });

    it('would catch the example that was wrong', () => {
        expect(analyzeSchema.safeParse({ body: { inputText: 'x', format: 'ieee830' } }).success).toBe(false);
    });
});
