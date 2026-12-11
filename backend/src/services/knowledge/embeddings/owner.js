/**
 * Whose indexing choice governs a document's text when it is embedded.
 *
 * Organization work follows the organization's policy, so the person pressing Finalize only
 * identifies the caller there. Anywhere else the text belongs to the document's author, and a
 * person may have chosen to send their own text only to their own key. Another member of a shared
 * workspace finalizing, editing or regenerating it must not move that text somewhere the author did not
 * choose. `authorId` is the author of the first version in the chain, not of the latest one.
 */
export function embeddingOwnerId({ organizationId = null, authorId = null, actorId = null } = {}) {
    if (organizationId) return actorId || authorId || null;
    return authorId || actorId || null;
}
