import { describe, it, expect } from '@jest/globals';
import { extractCanonicalRequirements, requirementToText, userStoryParts } from '../../src/contracts/requirements.js';
import { deterministicReqId } from '../../src/contracts/requirements.js';
import { getFormat } from '../../src/formats/index.js';

// The shape a model actually returned: each field carries its own lead-in.
const story = {
    role: 'As a clinician',
    action: 'I want to receive alerts when thresholds are breached',
    benefit: 'so that I can act immediately.'
};

describe('user stories read once, not "As a As a"', () => {
    it('drops lead-ins from the fields', () => {
        expect(userStoryParts(story)).toEqual({
            role: 'clinician',
            action: 'to receive alerts when thresholds are breached',
            benefit: 'I can act immediately'
        });
        expect(requirementToText(story)).toBe('As a clinician, I want to receive alerts when thresholds are breached, so that I can act immediately.');
    });

    it('leaves clean fields and words that only look like lead-ins alone', () => {
        expect(userStoryParts({ role: 'Assembler', action: 'to export', benefit: 'sorting works' }))
            .toEqual({ role: 'Assembler', action: 'to export', benefit: 'sorting works' });
        expect(userStoryParts(null)).toEqual({ role: '', action: '', benefit: '' });
    });

    it('keeps the derived ID an existing document already has', () => {
        const spec = getFormat('agile-prd');
        const [req] = extractCanonicalRequirements({ formatId: 'agile-prd', userStories: [story] }, spec);
        const stored = `As a ${story.role}, I want ${story.action}, so that ${story.benefit}.`;
        expect(req.reqId).toBe(deterministicReqId('US', stored, 'userStories:User Stories'));
        expect(req.text).not.toMatch(/As a As a|I want I want|so that so that/);
    });
});
