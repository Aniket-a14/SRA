import { describe, it, expect } from '@jest/globals';
import { embeddingOwnerId } from '../../src/services/knowledge/embeddings/owner.js';

describe('embeddingOwnerId: whose indexing choice governs a document', () => {
    it('a teammate finalizing a shared workspace document does not override the author', () => {
        expect(embeddingOwnerId({ organizationId: null, analysisUserId: 'author', actorId: 'teammate' })).toBe('author');
    });

    it('the author finalizing their own document is the author', () => {
        expect(embeddingOwnerId({ analysisUserId: 'author', actorId: 'author' })).toBe('author');
    });

    it('organization work keeps the caller, because the organization policy decides there', () => {
        expect(embeddingOwnerId({ organizationId: 'org-1', analysisUserId: 'author', actorId: 'member' })).toBe('member');
    });

    it('falls back to the caller when the document has no owner on record', () => {
        expect(embeddingOwnerId({ analysisUserId: null, actorId: 'caller' })).toBe('caller');
    });

    it('returns null when nobody is known, so the router uses the shared default', () => {
        expect(embeddingOwnerId({})).toBeNull();
    });
});
