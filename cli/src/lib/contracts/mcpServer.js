// AUTO-GENERATED from @sra/mcp-server — run "pnpm run contracts:sync" to update.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
export { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

const asText = (payload) => ({
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }]
});

const asError = (message) => ({
    isError: true,
    content: [{ type: 'text', text: JSON.stringify({ error: message }) }]
});

/**
 * Create a scoped SRA MCP Server backed by either direct backend Prisma/service handlers
 * (for authenticated Streamable HTTP) or SRA CLI HTTP client handlers (for local stdio).
 *
 * @param {object} params
 * @param {object} params.handlers - Platform operations bound cleanly to caller identity
 * @param {string[]} [params.scopes] - Caller API key scopes (`read`, `write`, `admin`)
 * @param {string} [params.version]
 */
export function createSraMcpServer({ handlers, scopes = ['read', 'write'], version = '5.0.3' }) {
    const server = new McpServer({
        name: 'sra-mcp-server',
        version
    });

    const requireScope = (scope) => {
        if (Array.isArray(scopes) && scopes.includes(scope)) return null;
        return `Missing required API key scope: "${scope}"`;
    };

    server.registerTool(
        'sra_list_projects',
        {
            description: 'List SRA projects and latest analyses accessible to the authenticated user.',
            inputSchema: {
                limit: z.number().int().min(1).max(50).optional()
            }
        },
        async ({ limit = 20 }) => {
            const scopeErr = requireScope('read');
            if (scopeErr) return asError(scopeErr);
            const data = await handlers.listProjects({ limit });
            return asText(data);
        }
    );

    server.registerTool(
        'sra_get_spec',
        {
            description: 'Fetch a specification by analysisId including canonical requirement IDs (reqId) and formal baseline approval status.',
            inputSchema: {
                analysisId: z.string().min(1)
            }
        },
        async ({ analysisId }) => {
            const scopeErr = requireScope('read');
            if (scopeErr) return asError(scopeErr);
            const data = await handlers.getSpec({ analysisId });
            return asText(data);
        }
    );

    server.registerTool(
        'sra_search_graph',
        {
            description: 'Query a project Knowledge Graph (nodes and active dependency edges) for architectural context.',
            inputSchema: {
                projectId: z.string().min(1),
                query: z.string().max(200).optional()
            }
        },
        async ({ projectId, query }) => {
            const scopeErr = requireScope('read');
            if (scopeErr) return asError(scopeErr);
            const data = await handlers.searchGraph({ projectId, query: query || '' });
            return asText(data);
        }
    );

    server.registerTool(
        'sra_get_impact',
        {
            description: 'Compute candidate downstream requirement, Knowledge Graph, diagram, and repository file impact for changed reqIds.',
            inputSchema: {
                analysisId: z.string().min(1),
                reqIds: z.array(z.string().min(1)).max(50).optional(),
                maxDepth: z.number().int().min(1).max(5).optional()
            }
        },
        async ({ analysisId, reqIds = [], maxDepth = 3 }) => {
            const scopeErr = requireScope('read');
            if (scopeErr) return asError(scopeErr);
            const data = await handlers.getImpact({ analysisId, reqIds, maxDepth });
            return asText(data);
        }
    );

    server.registerTool(
        'sra_generate_contracts',
        {
            description: 'Generate deterministic OpenAPI 3.1 YAML, Prisma/SQL schema drafts, and Vitest/Playwright/Gherkin test stubs for an analysis.',
            inputSchema: {
                analysisId: z.string().min(1),
                type: z.string().optional()
            }
        },
        async ({ analysisId, type = 'all' }) => {
            const scopeErr = requireScope('read');
            if (scopeErr) return asError(scopeErr);
            const data = await handlers.generateContracts({ analysisId, type });
            return asText(data);
        }
    );

    server.registerTool(
        'sra_check_traceability',
        {
            description: 'Read or record requirement-to-code file verification links for an analysis.',
            inputSchema: {
                analysisId: z.string().min(1),
                links: z.array(z.object({
                    reqId: z.string().min(1),
                    filePath: z.string().min(1),
                    status: z.enum(['PROPOSED', 'PARTIAL', 'VERIFIED', 'FAILED', 'PENDING']).optional()
                })).max(100).optional()
            }
        },
        async ({ analysisId, links }) => {
            const required = links && links.length > 0 ? 'write' : 'read';
            const scopeErr = requireScope(required);
            if (scopeErr) return asError(scopeErr);
            const data = await handlers.checkTraceability({ analysisId, links: links || null });
            return asText(data);
        }
    );

    server.registerTool(
        'sra_list_templates',
        {
            description: 'List system, team, and organization FormatSpecV2 document templates and categories.',
            inputSchema: {
                organizationId: z.string().min(1).optional(),
                category: z.string().min(1).optional()
            }
        },
        async ({ organizationId, category }) => {
            const scopeErr = requireScope('read');
            if (scopeErr) return asError(scopeErr);
            const data = await handlers.listTemplates({ organizationId: organizationId || null, category: category || null });
            return asText(data);
        }
    );

    server.registerTool(
        'sra_export_table',
        {
            description: 'Export an analysis specification into canonical CSV, TSV, ReqIF 1.2 XML, or base64 XLSX workbook.',
            inputSchema: {
                analysisId: z.string().min(1),
                format: z.enum(['csv', 'tsv', 'reqif', 'xlsx']).optional()
            }
        },
        async ({ analysisId, format = 'csv' }) => {
            const scopeErr = requireScope('read');
            if (scopeErr) return asError(scopeErr);
            const data = await handlers.exportTable({ analysisId, format });
            return asText(data);
        }
    );

    server.registerTool(
        'sra_suite_traces',
        {
            description: 'Fetch a multi-document suite DAG status, deliverables, and cross-document traceability suspect links.',
            inputSchema: {
                suiteId: z.string().min(1)
            }
        },
        async ({ suiteId }) => {
            const scopeErr = requireScope('read');
            if (scopeErr) return asError(scopeErr);
            const data = await handlers.getSuiteTraces({ suiteId });
            return asText(data);
        }
    );

    return server;
}
