/**
 * Whose indexing choice governs a document's text when it is embedded.
 *
 * Organization work follows the organization's policy, so the person pressing Finalize only
 * identifies the caller there. Anywhere else the text belongs to the document's author, and a
 * person may have chosen to send their own text only to their own key. Another member of a shared
 * workspace finalizing it must not move that text somewhere the author did not choose.
 */
export function embeddingOwnerId({ organizationId = null, analysisUserId = null, actorId = null } = {}) {
    if (organizationId) return actorId || analysisUserId || null;
    return analysisUserId || actorId || null;
}
