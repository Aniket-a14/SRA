import crypto from 'node:crypto';
import prisma from '../config/prisma.js';
import logger from '../config/logger.js';
import { getFormatSpec } from '../formats/index.js';
import { normalizeFormatDoc } from '../formats/normalize.js';
import { resetCollabEpochTx } from './collabService.js';
import { invalidateProjectMembersCaches } from '../utils/ownership.js';
import { SAMPLE_BRIEF, SAMPLE_DOCUMENT, SAMPLE_TITLE } from '../samples/clinicBookingSrs.js';

/** Marks the sample in Analysis.metadata.source, which is also how "already has one" is answered. */
export const SAMPLE_SOURCE = 'sample_document';
const SAMPLE_FORMAT_ID = 'ieee830';

/**
 * Opens the finished sample specification in the user's own workspace, so someone with no AI key
 * can see what SRA produces. Nothing here calls a model, and the document is written straight to
 * the database, so it never passes through addAnalysisJob and never counts toward a plan's daily
 * allowance.
 *
 * One sample per user: a second call returns the one already there, at its newest version (a chat
 * edit or regeneration makes a new version that no longer carries the sample marker). The
 * per-user advisory lock makes two clicks at the same moment produce one document, not two. A
 * user who deletes their sample gets a fresh copy next time, in the same sample project, so
 * delete-and-reopen never piles up empty projects.
 *
 * @returns {Promise<{ id: string, created: boolean }>}
 */
export async function openSampleDocument(userId, { db = prisma } = {}) {
    if (!userId) throw new Error('openSampleDocument needs a userId');

    const result = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`sample-document:${userId}`}, 0))::text AS locked`;

        const existing = await tx.analysis.findFirst({
            where: { userId, metadata: { path: ['source'], equals: SAMPLE_SOURCE } },
            select: { id: true, rootId: true, projectId: true },
            orderBy: { createdAt: 'desc' }
        });
        if (existing) {
            const head = await tx.analysis.findFirst({
                where: { rootId: existing.rootId || existing.id },
                select: { id: true },
                orderBy: { version: 'desc' }
            });
            return { id: head?.id || existing.id, projectId: existing.projectId, created: false };
        }

        const spec = getFormatSpec(SAMPLE_FORMAT_ID);
        const resultJson = normalizeFormatDoc({
            ...structuredClone(SAMPLE_DOCUMENT),
            formatId: spec.id,
            formatName: spec.name
        }, spec);

        // Reuse the sample project left empty when the user deleted their sample, if there is one.
        const project = await tx.project.findFirst({
            where: { userId, teamId: null, organizationId: null, name: SAMPLE_TITLE, analyses: { none: {} } },
            select: { id: true },
            orderBy: { createdAt: 'asc' }
        }) || await tx.project.create({
            data: {
                name: SAMPLE_TITLE,
                description: 'A finished example specification to explore. Delete it whenever you like.',
                userId
            }
        });

        const analysisId = crypto.randomUUID();
        await tx.analysis.create({
            data: {
                id: analysisId,
                userId,
                projectId: project.id,
                documentCategory: spec.category || 'SRS',
                inputText: SAMPLE_BRIEF,
                resultJson,
                version: 1,
                rootId: analysisId,
                title: SAMPLE_TITLE,
                status: 'COMPLETED',
                resultQuality: 'FULL',
                metadata: {
                    trigger: 'sample',
                    source: SAMPLE_SOURCE,
                    promptSettings: { format: spec.id }
                }
            }
        });

        await resetCollabEpochTx(tx, analysisId, resultJson, userId);
        return { id: analysisId, projectId: project.id, created: true };
    });

    if (result.created) await invalidateProjectMembersCaches(result.projectId, userId, db);
    logger.info({ msg: 'Sample document opened', created: result.created, analysisId: result.id });
    return { id: result.id, created: result.created };
}
