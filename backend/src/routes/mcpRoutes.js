import express from 'express';
import { createSraMcpServer, StreamableHTTPServerTransport } from '@sra/mcp-server';
import { authenticate } from '../middleware/authMiddleware.js';
import prisma from '../config/prisma.js';
import { projectAccessWhere, assertAnalysisAccess, assertProjectAccess } from '../utils/ownership.js';
import { getBaselineForAnalysis } from '../services/baselineService.js';
import { analyzeChangeImpact } from '../services/impactService.js';
import { buildContractsForAnalysis } from '../services/codegen/index.js';
import { getFormat, resolveFormatId, resolveFormatSpec } from '../formats/index.js';
import { extractCanonicalRequirements } from '../contracts/requirements.js';
import { serializeDelimitedTable } from '../contracts/spreadsheet.js';
import { buildXlsxWorkbook } from '../contracts/xlsx.js';
import { serializeReqIf } from '../contracts/reqif.js';
import { listTemplates } from '../services/templateService.js';
import { getSuite } from '../services/suiteService.js';

export function buildBackendMcpHandlers(userId) {
    return {
        async listProjects({ limit = 20 }) {
            const projects = await prisma.project.findMany({
                where: projectAccessWhere(userId),
                take: Math.min(50, Math.max(1, limit)),
                orderBy: { updatedAt: 'desc' },
                select: {
                    id: true,
                    name: true,
                    description: true,
                    teamId: true,
                    updatedAt: true,
                    analyses: {
                        take: 5,
                        orderBy: { version: 'desc' },
                        select: { id: true, title: true, version: true, status: true, isFinalized: true }
                    }
                }
            });
            return { projects };
        },

        async getSpec({ analysisId }) {
            const { analysis } = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
            const doc = analysis.resultJson || {};
            const formatId = resolveFormatId(doc);
            const formatSpec = getFormat(formatId);
            const baseline = await getBaselineForAnalysis({ analysisId, userId });
            return {
                analysisId: analysis.id,
                projectId: analysis.projectId,
                title: analysis.title || doc.projectTitle || 'Untitled Specification',
                formatId,
                version: analysis.version,
                status: analysis.status,
                baselineState: baseline.state,
                requirements: extractCanonicalRequirements(doc, formatSpec),
                resultJson: doc
            };
        },

        async searchGraph({ projectId, query = '' }) {
            await assertProjectAccess(projectId, userId, 'VIEWER');
            const rawQuery = String(query || '').trim();
            const qLower = rawQuery.toLowerCase();
            const nodes = await prisma.graphNode.findMany({
                where: {
                    projectId,
                    ...(rawQuery ? {
                        OR: [
                            { name: { contains: rawQuery, mode: 'insensitive' } },
                            { type: { contains: rawQuery, mode: 'insensitive' } }
                        ]
                    } : {})
                },
                orderBy: { updatedAt: 'desc' },
                take: 250
            });
            const filteredNodes = qLower
                ? nodes.filter((n) => n.name.toLowerCase().includes(qLower) || n.type.toLowerCase().includes(qLower))
                : nodes;
            const nodeIds = new Set(filteredNodes.map((n) => n.id));
            const nodeIdList = [...nodeIds];
            const edges = qLower && nodeIdList.length === 0
                ? []
                : await prisma.graphEdge.findMany({
                    where: {
                        projectId,
                        isActive: true,
                        ...(qLower ? {
                            OR: [
                                { sourceId: { in: nodeIdList } },
                                { targetId: { in: nodeIdList } }
                            ]
                        } : {})
                    },
                    take: 500
                });
            return {
                projectId,
                nodes: filteredNodes,
                edges: edges.filter((e) => !qLower || nodeIds.has(e.sourceId) || nodeIds.has(e.targetId))
            };
        },

        async getImpact({ analysisId, reqIds = [], maxDepth = 3 }) {
            return analyzeChangeImpact({ analysisId, userId, reqIds, maxDepth });
        },

        async generateContracts({ analysisId, type = 'all' }) {
            const { analysis } = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
            return buildContractsForAnalysis(analysis, type);
        },

        async checkTraceability({ analysisId, links = null }) {
            if (Array.isArray(links) && links.length > 0) {
                const { analysis } = await assertAnalysisAccess(analysisId, userId, 'EDITOR');
                for (const item of links) {
                    await prisma.requirementLink.upsert({
                        where: { analysisId_reqId_filePath: { analysisId, reqId: item.reqId, filePath: item.filePath } },
                        create: {
                            analysisId,
                            projectId: analysis.projectId || null,
                            reqId: item.reqId,
                            filePath: item.filePath,
                            status: item.status || 'VERIFIED',
                            evidenceType: 'mcp-agent',
                            lastCheckedAt: new Date()
                        },
                        update: {
                            status: item.status || 'VERIFIED',
                            evidenceType: 'mcp-agent',
                            lastCheckedAt: new Date()
                        }
                    });
                }
            } else {
                await assertAnalysisAccess(analysisId, userId, 'VIEWER');
            }

            const rows = await prisma.requirementLink.findMany({
                where: { analysisId },
                orderBy: [{ reqId: 'asc' }, { filePath: 'asc' }]
            });
            return { analysisId, links: rows };
        },

        async listTemplates({ organizationId = null, category = null }) {
            const templates = await listTemplates(userId, { organizationId, category, includeSystem: true });
            return {
                templates: templates.map((t) => ({
                    id: t.id,
                    slug: t.slug,
                    name: t.name,
                    category: t.category,
                    scope: t.scope,
                    isSystem: Boolean(t.isSystem),
                    version: t.version
                }))
            };
        },

        async exportTable({ analysisId, format = 'csv' }) {
            const { analysis } = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
            const doc = analysis.resultJson || {};
            const spec = resolveFormatSpec(doc);
            const reqs = extractCanonicalRequirements(doc, spec);
            const columns = [
                { key: 'reqId', header: 'Requirement ID' },
                { key: 'sectionTitle', header: 'Section' },
                { key: 'text', header: 'Description' },
                { key: 'priority', header: 'Priority' },
                { key: 'verificationMethod', header: 'Verification' }
            ];
            if (format === 'reqif') {
                const xml = serializeReqIf({
                    identifier: analysisId,
                    projectTitle: doc.projectTitle || 'Untitled Specification',
                    formatName: spec.name || spec.id,
                    requirements: reqs,
                    customAttributeKeys: (spec.customAttributes || []).map((a) => a.label || a.id)
                });
                return { analysisId, format, contentType: 'application/xml', content: xml, rowCount: reqs.length };
            }
            if (format === 'xlsx') {
                const bytes = buildXlsxWorkbook([
                    { name: spec.idPrefix || 'Requirements', columns, rows: reqs }
                ]);
                return {
                    analysisId,
                    format,
                    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    base64: Buffer.from(bytes).toString('base64'),
                    rowCount: reqs.length
                };
            }
            const delimiter = format === 'tsv' ? '\t' : ',';
            const text = serializeDelimitedTable(
                columns.map((c) => c.header),
                reqs.map((r) => columns.map((c) => r[c.key] ?? '')),
                { delimiter }
            );
            return {
                analysisId,
                format,
                contentType: format === 'tsv' ? 'text/tab-separated-values' : 'text/csv',
                content: text,
                rowCount: reqs.length
            };
        },

        async getSuiteTraces({ suiteId }) {
            const suite = await getSuite(userId, suiteId);
            return {
                suiteId: suite.id,
                name: suite.name,
                suspectCount: suite.suspectCount,
                slots: (suite.slots || []).map((s) => ({
                    slotKey: s.slotKey,
                    label: s.label,
                    category: s.category,
                    status: s.status,
                    analysisId: s.analysisId
                })),
                traces: suite.traces || []
            };
        }
    };
}

const router = express.Router();
router.use(authenticate);

router.post('/', async (req, res, next) => {
    try {
        const mcpServer = createSraMcpServer({
            handlers: buildBackendMcpHandlers(req.user.userId),
            scopes: req.user.scopes || []
        });
        const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: undefined
        });
        res.on('close', () => {
            void transport.close().catch(() => {});
            void mcpServer.close().catch(() => {});
        });
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, req.body);
    } catch (error) {
        next(error);
    }
});

router.get('/', (_req, res) => {
    res.status(405).json({ success: false, message: 'Use POST /mcp (stateless Streamable HTTP JSON-RPC)' });
});

router.delete('/', (_req, res) => {
    res.status(200).json({ success: true });
});

export default router;
