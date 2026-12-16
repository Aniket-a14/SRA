import fs from 'fs/promises';
import path from 'path';
import { createSraMcpServer, StdioServerTransport } from '../lib/contracts/mcpServer.js';
import { api, describeError } from '../api/api-client.js';
import { readSpec } from '../lib/spec.js';
import { getFallbackFormatSpec } from '../lib/formats.js';
import { extractCanonicalRequirements } from '../lib/contracts/requirements.js';
import { buildReqIfPayload, buildRequirementSheet, buildSpecSheets } from '../lib/contracts/sheet.js';
import { serializeDelimitedTable } from '../lib/contracts/spreadsheet.js';
import { buildXlsxWorkbook } from '../lib/contracts/xlsx.js';
import { serializeReqIf } from '../lib/contracts/reqif.js';
import { generateContractsBundle } from '../lib/contracts/codegen.js';
import { logger } from '../utils/logger.js';
import { CLI_VERSION } from '../lib/version.js';
import { DEFAULT_BACKEND_URL } from '../lib/url.js';

/**
 * An assistant reads a tool error literally. A raw axios failure says "Request failed with
 * status code 400" and nothing more, so each handler re-throws with the platform's own
 * sentence (the same one the CLI prints in a terminal).
 */
function withReadableErrors(handlers) {
    return Object.fromEntries(Object.entries(handlers).map(([name, handler]) => [
        name,
        async (...args) => {
            try {
                return await handler(...args);
            } catch (err) {
                throw new Error(describeError(err), { cause: err });
            }
        }
    ]));
}

export function buildCliMcpHandlers() {
    const unwrap = (res) => (res == null ? null : (res?.data ?? res));

    return withReadableErrors({
        async listProjects({ limit = 20 }) {
            const projects = unwrap(await api.get('/api/projects'));
            const list = Array.isArray(projects) ? projects.slice(0, limit) : [];
            return { projects: list };
        },

        async getSpec({ analysisId }) {
            const encodedId = encodeURIComponent(analysisId);
            try {
                const analysis = unwrap(await api.get(`/api/analyze/${encodedId}?mode=sync`));
                let baselineState = 'UNAVAILABLE';
                try {
                    const baseline = unwrap(await api.get(`/api/analyze/${encodedId}/baseline`));
                    if (baseline?.state) baselineState = baseline.state;
                } catch {
                    baselineState = 'UNAVAILABLE';
                }
                const doc = analysis?.resultJson || analysis || {};
                const formatId = doc.formatId || 'ieee830';
                const formatSpec = getFallbackFormatSpec(formatId);
                return {
                    analysisId,
                    title: analysis?.title || doc.projectTitle || 'Specification',
                    formatId,
                    baselineState,
                    requirements: extractCanonicalRequirements(doc, formatSpec),
                    resultJson: doc
                };
            } catch (err) {
                const local = await readSpec().catch(() => null);
                if (!analysisId || local?.analysisId !== analysisId) {
                    throw err;
                }
                return {
                    analysisId: local.analysisId || analysisId,
                    title: local.projectTitle,
                    formatId: local.formatId,
                    offline: true,
                    features: local.features
                };
            }
        },

        async searchGraph({ projectId, query = '' }) {
            const graph = unwrap(await api.get(`/api/projects/${encodeURIComponent(projectId)}/graph`));
            const qLower = String(query || '').trim().toLowerCase();
            const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
            const filteredNodes = qLower
                ? nodes.filter((n) => String(n.name || '').toLowerCase().includes(qLower) || String(n.type || '').toLowerCase().includes(qLower))
                : nodes;
            return {
                projectId,
                nodes: filteredNodes,
                edges: Array.isArray(graph?.edges) ? graph.edges : []
            };
        },

        async getImpact({ analysisId, reqIds = [], maxDepth = 3 }) {
            return unwrap(await api.post(`/api/analyze/${encodeURIComponent(analysisId)}/impact`, { reqIds, maxDepth }));
        },

        async generateContracts({ analysisId, type = 'all' }) {
            try {
                return unwrap(await api.get(`/api/analyze/${encodeURIComponent(analysisId)}/contracts?type=${encodeURIComponent(type)}`));
            } catch (err) {
                const local = await readSpec().catch(() => null);
                if (!analysisId || local?.analysisId !== analysisId) {
                    throw err;
                }
                const formatSpec = getFallbackFormatSpec(local.formatId || 'ieee830');
                return generateContractsBundle({
                    doc: { projectTitle: local.projectTitle, formatId: local.formatId, systemFeatures: local.features },
                    formatSpec,
                    types: [type]
                });
            }
        },

        async checkTraceability({ analysisId, links = null }) {
            const encodedId = encodeURIComponent(analysisId);
            if (Array.isArray(links) && links.length > 0) {
                await api.post(`/api/analyze/${encodedId}/traceability/links`, {
                    links: links.map((l) => ({
                        reqId: l.reqId,
                        filePath: l.filePath,
                        status: String(l.status || 'VERIFIED').toUpperCase()
                    }))
                });
            }
            const baseline = unwrap(await api.get(`/api/analyze/${encodedId}/baseline`));
            return { analysisId, links: baseline?.requirementLinks || [] };
        },

        async listTemplates({ organizationId = null, category = null }) {
            const qs = new URLSearchParams();
            if (organizationId) qs.set('organizationId', organizationId);
            if (category) qs.set('category', category);
            const suffix = qs.toString() ? `?${qs.toString()}` : '';
            return unwrap(await api.get(`/api/templates${suffix}`));
        },

        // The same builders as `sra export` and the web app, so table sections are never dropped.
        async exportTable({ analysisId, format = 'csv' }) {
            const analysis = unwrap(await api.get(`/api/analyze/${encodeURIComponent(analysisId)}?mode=sync`));
            const doc = analysis?.resultJson || analysis || {};
            const formatId = doc.formatId || 'ieee830';
            const spec = doc.formatSpecSnapshot || getFallbackFormatSpec(formatId) || { id: formatId, name: formatId, sections: [] };
            if (format === 'reqif') {
                const payload = buildReqIfPayload(doc, spec);
                return {
                    analysisId,
                    format,
                    content: serializeReqIf({
                        identifier: analysisId,
                        projectTitle: doc.projectTitle || 'Untitled Specification',
                        formatName: spec.name || spec.id,
                        ...payload
                    }),
                    rowCount: payload.requirements.length
                };
            }
            const { columns, rows } = buildRequirementSheet(doc, spec);
            if (format === 'xlsx') {
                const bytes = buildXlsxWorkbook(buildSpecSheets(doc, spec));
                return { analysisId, format, base64: Buffer.from(bytes).toString('base64'), rowCount: rows.length };
            }
            return {
                analysisId,
                format,
                content: serializeDelimitedTable(
                    columns.map((c) => c.header),
                    rows.map((r) => columns.map((c) => r[c.key] ?? '')),
                    { delimiter: format === 'tsv' ? '\t' : ',' }
                ),
                rowCount: rows.length
            };
        },

        async getSuiteTraces({ suiteId }) {
            const detail = unwrap(await api.get(`/api/suites/${encodeURIComponent(suiteId)}`));
            const suite = detail?.suite || detail;
            return {
                suiteId: suite?.id || suiteId,
                name: suite?.name || '',
                suspectCount: suite?.suspectCount || 0,
                slots: suite?.slots || [],
                traces: suite?.traces || []
            };
        }
    });
}

/**
 * Run SRA MCP server over stdio. Diagnostics go strictly to stderr so stdout
 * remains valid JSON-RPC 2.0 frames for Codex CLI, Claude Code, and Cursor.
 */
export async function mcpServe() {
    logger.setStderrMode(true);
    const server = createSraMcpServer({
        handlers: buildCliMcpHandlers(),
        scopes: ['read', 'write'],
        version: CLI_VERSION
    });
    const transport = new StdioServerTransport();
    await server.connect(transport);
    process.stderr.write('[sra-mcp] listening on stdio\n');
}

/**
 * The environment block written for Claude Code. Both variables carry a default
 * because Claude Code warns "Missing environment variables" about a bare `${NAME}` that is
 * unset, and an editor that cannot expand one passes the text through. The CLI treats an
 * empty key as "use the stored sign-in" and resolves the address default itself.
 */
function mcpClientEnv() {
    return {
        SRA_API_KEY: '${SRA_API_KEY:-}',
        SRA_BACKEND_URL: `\${SRA_BACKEND_URL:-${DEFAULT_BACKEND_URL}}`
    };
}

/**
 * The environment block written for Cursor. Cursor's documented interpolation is
 * `${env:NAME}`; it does not read the shell form above, and a stdio server's `env` entry
 * replaces what the editor inherited. So the shell form would hand the server the literal
 * text in place of a key set in the user's shell. When Cursor leaves a reference unresolved
 * (an unset variable, or a name it withholds), `usableEnv` sees the leftover `${...}` and
 * the CLI falls back to the stored sign-in and the default address.
 */
function cursorClientEnv() {
    return {
        SRA_API_KEY: '${env:SRA_API_KEY}',
        SRA_BACKEND_URL: '${env:SRA_BACKEND_URL}'
    };
}

/**
 * Write env-var-only MCP config files for Codex CLI, Claude Code, and Cursor.
 * Never persists API tokens in repository files.
 */
export async function mcpSetup(options = {}) {
    if (options.json !== undefined) logger.setJsonMode(options.json);
    const rootDir = path.resolve(options.dir || process.cwd());
    const written = [];

    // 1. Codex CLI (.codex/config.toml)
    const codexDir = path.join(rootDir, '.codex');
    await fs.mkdir(codexDir, { recursive: true });
    const codexTomlPath = path.join(codexDir, 'config.toml');
    const codexBlock = [
        '[mcp_servers.sra]',
        'command = "sra"',
        'args = ["mcp"]',
        'env_vars = ["SRA_API_KEY", "SRA_BACKEND_URL"]',
        ''
    ].join('\n');
    const existingToml = await fs.readFile(codexTomlPath, 'utf8').catch(() => '');
    if (!existingToml.includes('[mcp_servers.sra]')) {
        await fs.writeFile(codexTomlPath, existingToml ? `${existingToml.trimEnd()}\n\n${codexBlock}` : codexBlock, 'utf8');
        written.push('.codex/config.toml');
    }

    // 2. Claude Code (.mcp.json)
    const claudePath = path.join(rootDir, '.mcp.json');
    const existingClaude = JSON.parse(await fs.readFile(claudePath, 'utf8').catch(() => '{}'));
    existingClaude.mcpServers = {
        ...(existingClaude.mcpServers || {}),
        sra: {
            command: 'sra',
            args: ['mcp'],
            env: mcpClientEnv()
        }
    };
    await fs.writeFile(claudePath, `${JSON.stringify(existingClaude, null, 2)}\n`, 'utf8');
    written.push('.mcp.json');

    // 3. Cursor (.cursor/mcp.json)
    const cursorDir = path.join(rootDir, '.cursor');
    await fs.mkdir(cursorDir, { recursive: true });
    const cursorPath = path.join(cursorDir, 'mcp.json');
    const existingCursor = JSON.parse(await fs.readFile(cursorPath, 'utf8').catch(() => '{}'));
    existingCursor.mcpServers = {
        ...(existingCursor.mcpServers || {}),
        sra: {
            command: 'sra',
            args: ['mcp'],
            env: cursorClientEnv()
        }
    };
    await fs.writeFile(cursorPath, `${JSON.stringify(existingCursor, null, 2)}\n`, 'utf8');
    written.push('.cursor/mcp.json');

    logger.success(`Configured MCP client integration (env-var-only credentials): ${written.join(', ')}`);
    if (options.json) logger.json({ rootDir, files: written });
    return { rootDir, files: written };
}
