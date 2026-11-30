import prisma from '../config/prisma.js';
import { assertAnalysisAccess } from '../utils/ownership.js';
import { publishRoomEvent } from './collabService.js';

const COMMENT_SELECT = {
    id: true,
    analysisId: true,
    parentId: true,
    sectionId: true,
    fieldPath: true,
    anchorQuote: true,
    anchorStartRel: true,
    anchorEndRel: true,
    anchorEpoch: true,
    body: true,
    status: true,
    authorId: true,
    authorName: true,
    resolvedById: true,
    resolvedAt: true,
    createdAt: true,
    updatedAt: true,
    author: { select: { id: true, name: true, email: true } },
    resolvedBy: { select: { id: true, name: true, email: true } }
};

function serializeComment(row) {
    return {
        id: row.id,
        analysisId: row.analysisId,
        parentId: row.parentId || null,
        sectionId: row.sectionId,
        fieldPath: row.fieldPath || null,
        anchorQuote: row.anchorQuote || null,
        anchorStartRel: row.anchorStartRel || null,
        anchorEndRel: row.anchorEndRel || null,
        anchorEpoch: row.anchorEpoch || null,
        body: row.body,
        status: row.status,
        authorId: row.authorId || null,
        authorName: row.author?.name || row.authorName || 'Collaborator',
        resolvedById: row.resolvedById || null,
        resolvedByName: row.resolvedBy?.name || null,
        resolvedAt: row.resolvedAt ? new Date(row.resolvedAt).toISOString() : null,
        createdAt: new Date(row.createdAt).toISOString(),
        updatedAt: new Date(row.updatedAt).toISOString(),
        replies: Array.isArray(row.replies) ? row.replies.map(serializeComment) : []
    };
}

export async function listAnalysisComments(userId, analysisId, { status = 'ALL', sectionId } = {}) {
    await assertAnalysisAccess(analysisId, userId, 'VIEWER');

    const where = {
        analysisId,
        parentId: null,
        ...(status && status !== 'ALL' ? { status } : {}),
        ...(sectionId ? { sectionId } : {})
    };

    const rows = await prisma.analysisComment.findMany({
        where,
        select: {
            ...COMMENT_SELECT,
            replies: {
                select: COMMENT_SELECT,
                orderBy: { createdAt: 'asc' }
            }
        },
        orderBy: { createdAt: 'asc' }
    });

    return rows.map(serializeComment);
}

function finalizedError(message = 'Finalized analyses cannot be modified') {
    const err = new Error(message);
    err.statusCode = 409;
    err.code = 'ANALYSIS_FINALIZED';
    return err;
}

/**
 * Lock the parent Analysis row inside a transaction so concurrent finalization
 * cannot race past comment creation, update, or deletion.
 */
async function lockUnfinalizedAnalysisTx(tx, analysisId, message) {
    if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "Analysis" WHERE id = ${analysisId} FOR UPDATE`;
    }
    const latest = await tx.analysis.findUnique({
        where: { id: analysisId },
        select: { isFinalized: true }
    });
    if (latest?.isFinalized) {
        throw finalizedError(message);
    }
}

export async function createAnalysisComment(userId, analysisId, payload) {
    const { analysis } = await assertAnalysisAccess(analysisId, userId, 'EDITOR');
    if (analysis.isFinalized) {
        throw finalizedError('Finalized analyses cannot be commented on');
    }

    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { name: true, email: true }
    });

    const created = await prisma.$transaction(async (tx) => {
        await lockUnfinalizedAnalysisTx(tx, analysisId, 'Finalized analyses cannot be commented on');

        let resolvedSectionId = payload.sectionId;
        let resolvedFieldPath = payload.fieldPath || null;

        if (payload.parentId) {
            const parent = await tx.analysisComment.findUnique({
                where: { id: payload.parentId },
                select: { id: true, analysisId: true, parentId: true, sectionId: true, fieldPath: true }
            });
            if (!parent || parent.analysisId !== analysisId) {
                const err = new Error('Parent comment thread not found');
                err.statusCode = 404;
                throw err;
            }
            if (parent.parentId) {
                const err = new Error('Replies are limited to one level per review thread');
                err.statusCode = 400;
                throw err;
            }
            resolvedSectionId = parent.sectionId;
            resolvedFieldPath = parent.fieldPath;
        }

        let initialStatus = 'OPEN';
        let resolvedAnchorEpoch = payload.parentId ? null : (payload.anchorEpoch || null);
        if (!payload.parentId && payload.anchorStartRel && typeof tx.analysisCollabDoc?.findUnique === 'function') {
            const collabDoc = await tx.analysisCollabDoc.findUnique({
                where: { analysisId },
                select: { docEpoch: true }
            });
            if (collabDoc) {
                if (!resolvedAnchorEpoch) {
                    resolvedAnchorEpoch = collabDoc.docEpoch;
                } else if (resolvedAnchorEpoch !== collabDoc.docEpoch) {
                    initialStatus = 'ORPHANED';
                }
            }
        }

        return await tx.analysisComment.create({
            data: {
                analysisId,
                parentId: payload.parentId || null,
                sectionId: resolvedSectionId,
                fieldPath: resolvedFieldPath,
                anchorQuote: payload.parentId ? null : (payload.anchorQuote || null),
                anchorStartRel: payload.parentId ? null : (payload.anchorStartRel || null),
                anchorEndRel: payload.parentId ? null : (payload.anchorEndRel || null),
                anchorEpoch: resolvedAnchorEpoch,
                body: payload.body.trim(),
                status: initialStatus,
                authorId: userId,
                authorName: user?.name || user?.email || 'Collaborator'
            },
            select: {
                ...COMMENT_SELECT,
                replies: { select: COMMENT_SELECT }
            }
        });
    });

    await publishRoomEvent(analysisId, {
        type: 'comments_changed',
        action: 'created',
        commentId: created.id,
        sectionId: created.sectionId,
        actorId: userId
    });

    return serializeComment(created);
}

export async function updateAnalysisComment(userId, analysisId, commentId, { status, body }) {
    const { analysis, role } = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
    const existing = await prisma.analysisComment.findUnique({
        where: { id: commentId },
        select: { id: true, analysisId: true, authorId: true, sectionId: true, status: true }
    });
    if (!existing || existing.analysisId !== analysisId) {
        const err = new Error('Comment not found');
        err.statusCode = 404;
        throw err;
    }
    if (role === 'VIEWER') {
        const err = new Error('Viewers cannot modify review comments');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }
    if (analysis.isFinalized) {
        const err = new Error('Finalized analyses cannot be modified');
        err.statusCode = 409;
        err.code = 'ANALYSIS_FINALIZED';
        throw err;
    }

    const isAuthor = Boolean(existing.authorId && existing.authorId === userId);
    const isOwner = role === 'OWNER';

    if (body !== undefined && !isAuthor) {
        const err = new Error('Only the comment author can edit comment text');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }
    if (status !== undefined && !isAuthor && !isOwner) {
        const err = new Error('Only the comment author or project owner can resolve or reopen this thread');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    const updateData = {};
    if (body !== undefined) {
        updateData.body = body.trim();
    }
    if (status !== undefined) {
        updateData.status = status;
        if (status === 'RESOLVED') {
            updateData.resolvedById = userId;
            updateData.resolvedAt = new Date();
        } else {
            updateData.resolvedById = null;
            updateData.resolvedAt = null;
        }
    }

    const updated = await prisma.$transaction(async (tx) => {
        await lockUnfinalizedAnalysisTx(tx, analysisId);
        return await tx.analysisComment.update({
            where: { id: commentId },
            data: updateData,
            select: {
                ...COMMENT_SELECT,
                replies: {
                    select: COMMENT_SELECT,
                    orderBy: { createdAt: 'asc' }
                }
            }
        });
    });

    await publishRoomEvent(analysisId, {
        type: 'comments_changed',
        action: 'updated',
        commentId: updated.id,
        sectionId: updated.sectionId,
        actorId: userId
    });

    return serializeComment(updated);
}

export async function deleteAnalysisComment(userId, analysisId, commentId) {
    const { analysis, role } = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
    const existing = await prisma.analysisComment.findUnique({
        where: { id: commentId },
        select: { id: true, analysisId: true, authorId: true, sectionId: true }
    });
    if (!existing || existing.analysisId !== analysisId) {
        const err = new Error('Comment not found');
        err.statusCode = 404;
        throw err;
    }
    if (role === 'VIEWER') {
        const err = new Error('Viewers cannot delete review comments');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }
    if (analysis.isFinalized) {
        const err = new Error('Finalized analyses cannot be modified');
        err.statusCode = 409;
        err.code = 'ANALYSIS_FINALIZED';
        throw err;
    }
    const isAuthor = Boolean(existing.authorId && existing.authorId === userId);
    if (!isAuthor && role !== 'OWNER') {
        const err = new Error('Only the comment author or project owner can delete this comment');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    await prisma.$transaction(async (tx) => {
        await lockUnfinalizedAnalysisTx(tx, analysisId);
        await tx.analysisComment.delete({ where: { id: commentId } });
    });

    await publishRoomEvent(analysisId, {
        type: 'comments_changed',
        action: 'deleted',
        commentId,
        sectionId: existing.sectionId,
        actorId: userId
    });

    return { deleted: true, id: commentId };
}
