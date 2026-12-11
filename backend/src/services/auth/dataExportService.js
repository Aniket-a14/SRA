import prisma from '../../config/prisma.js';
import { analysisAccessWhere, projectAccessWhere } from '../../utils/ownership.js';

/**
 * Everything the platform holds about one user, assembled for that user.
 *
 * This exists for GDPR Art. 15 (access) and Art. 20 (portability), and CCPA's equivalent
 * right to know. There was no way to answer either request short of someone running SQL by
 * hand, which is not a process that survives contact with a deadline.
 *
 * Two rules govern what goes in:
 *
 *  1. Secrets are described, never disclosed. A user is entitled to know that they have a
 *     stored OpenAI key, when it was added and which models it can reach — they are not
 *     entitled to have the ciphertext handed back, and neither is anyone who gets hold of
 *     the export file. Encrypted OAuth tokens, provider-key ciphertext and API-key hashes
 *     are represented by their existence and metadata only. Note that these are the user's
 *     *own* credentials: the risk being managed is the export file itself becoming a
 *     credential store that outlives the account.
 *
 *  2. It is the user's own data, so the free-text they authored — analysis input, chat
 *     messages, generated documents — is included in full. Redacting that would defeat the
 *     purpose of a portability export.
 */
export async function exportUserData(userId) {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, name: true, image: true, createdAt: true, indexingProvider: true, contributeToPool: true, usePool: true }
    });

    if (!user) {
        const error = new Error('User not found');
        error.statusCode = 404;
        throw error;
    }

    const [
        projects,
        analyses,
        sessions,
        accounts,
        apiKeys,
        providerKeys,
        knowledgeChunks,
        qualityMetrics,
        modelQuotas,
        auditLogs
    ] = await Promise.all([
        prisma.project.findMany({
            where: projectAccessWhere(userId),
            select: { id: true, name: true, description: true, settings: true, teamId: true, createdAt: true, updatedAt: true }
        }),
        prisma.analysis.findMany({
            where: analysisAccessWhere(userId),
            select: {
                id: true, title: true, inputText: true, resultJson: true, metadata: true,
                status: true, version: true, rootId: true, parentId: true, projectId: true,
                isFinalized: true, createdAt: true, updatedAt: true
            },
            orderBy: { createdAt: 'asc' }
        }),
        prisma.session.findMany({
            where: { userId },
            // `token` / `tokenHash` are never exported — session metadata only.
            select: { id: true, userAgent: true, ipAddress: true, location: true, createdAt: true, lastUsedAt: true, expiresAt: true }
        }),
        prisma.account.findMany({
            where: { userId },
            select: { id: true, provider: true, providerAccountId: true }
        }),
        prisma.apiKey.findMany({
            where: { userId },
            select: { id: true, name: true, scopes: true, createdAt: true, lastUsed: true, expiresAt: true }
        }),
        prisma.userProviderKey.findMany({
            where: { userId },
            select: { id: true, provider: true, maskedKey: true, label: true, isActive: true, createdAt: true, updatedAt: true }
        }),
        prisma.knowledgeChunk?.findMany
            ? prisma.knowledgeChunk.findMany({
                where: { userId, sourceAnalysis: analysisAccessWhere(userId) },
                select: { id: true, type: true, content: true, hash: true, tags: true, qualityScore: true, sourceAnalysisId: true, createdAt: true }
            })
            : Promise.resolve([]),
        prisma.qualityMetricRecord?.findMany
            ? prisma.qualityMetricRecord.findMany({
                where: { userId },
                select: { id: true, analysisId: true, version: true, promptVersion: true, modelProvider: true, modelName: true, overallScore: true, clarity: true, completeness: true, conciseness: true, consistency: true, correctness: true, context: true, ragFaithfulness: true, createdAt: true }
            })
            : Promise.resolve([]),
        prisma.modelQuotaState?.findMany
            ? prisma.modelQuotaState.findMany({
                where: { userId },
                select: { provider: true, modelName: true, source: true, requestLimit: true, requestsRemaining: true, requestsUsed: true, usageDate: true, exhaustedAt: true, exhaustionKind: true, resetsAt: true }
            })
            : Promise.resolve([]),
        prisma.auditLog?.findMany
            ? prisma.auditLog.findMany({
                where: { userId },
                select: { id: true, action: true, resource: true, resourceId: true, status: true, metadata: true, createdAt: true },
                orderBy: { createdAt: 'desc' }
            })
            : Promise.resolve([])
    ]);

    const projectIds = projects.map(p => p.id);
    const graphNodes = projectIds.length > 0 && prisma.graphNode?.findMany
        ? await prisma.graphNode.findMany({
            where: { projectId: { in: projectIds } },
            select: { id: true, projectId: true, name: true, type: true, metadata: true, createdAt: true }
        })
        : [];
    const graphNodeIds = graphNodes.map(n => n.id);
    const graphEdges = graphNodeIds.length > 0 && prisma.graphEdge?.findMany
        ? await prisma.graphEdge.findMany({
            where: { sourceId: { in: graphNodeIds } },
            select: { id: true, sourceId: true, targetId: true, relation: true, metadata: true, createdAt: true }
        })
        : [];

    const analysisIds = analyses.map(a => a.id);
    const chatMessages = analysisIds.length > 0
        ? await prisma.chatMessage.findMany({
            where: { analysisId: { in: analysisIds } },
            select: { id: true, analysisId: true, role: true, content: true, createdAt: true },
            orderBy: { createdAt: 'asc' }
        })
        : [];

    return {
        exportedAt: new Date().toISOString(),
        format: 'sra-user-export/v1',
        notice: 'Credentials are represented by metadata only. Stored API keys, OAuth tokens and refresh tokens are deliberately excluded.',
        user,
        projects,
        analyses,
        chatMessages,
        knowledgeChunks,
        graphNodes,
        graphEdges,
        qualityMetrics,
        modelQuotas,
        auditLogs,
        sessions,
        linkedAccounts: accounts,
        apiKeys,
        providerKeys
    };
}
