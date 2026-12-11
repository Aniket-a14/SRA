import { describe, test, expect, jest } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const mockGet = jest.fn();
const mockPut = jest.fn();
const mockPost = jest.fn();

jest.unstable_mockModule('../src/api/api-client.js', () => ({
    api: { get: mockGet, put: mockPut, post: mockPost },
    describeError: (e) => e?.message || 'err'
}));

const { mcpSetup, buildCliMcpHandlers } = await import('../src/commands/mcp.js');

describe('Phase 5 CLI: MCP client configuration generator & handlers', () => {
    test('buildCliMcpHandlers preserves APPROVED baseline state and returns post-write links', async () => {
        mockGet
            .mockResolvedValueOnce({ data: { title: 'Spec', version: 2, resultJson: { formatId: 'ieee830', systemFeatures: [] } } })
            .mockResolvedValueOnce({ data: { state: 'APPROVED' } })
            .mockResolvedValueOnce({ data: { requirementLinks: [{ reqId: 'FR-1', filePath: 'src/a.js', status: 'VERIFIED' }] } });
        mockPost.mockResolvedValueOnce({ data: { upsertedCount: 1 } });

        const handlers = buildCliMcpHandlers();
        const spec = await handlers.getSpec({ analysisId: 'a-1' });
        expect(spec.baselineState).toBe('APPROVED');

        const updated = await handlers.checkTraceability({
            analysisId: 'a-1',
            links: [{ reqId: 'FR-1', filePath: 'src/a.js', status: 'VERIFIED' }]
        });
        expect(mockPost).toHaveBeenCalledWith('/api/analyze/a-1/traceability/links', {
            links: [{ reqId: 'FR-1', filePath: 'src/a.js', status: 'VERIFIED' }]
        });
        expect(updated.links).toEqual([{ reqId: 'FR-1', filePath: 'src/a.js', status: 'VERIFIED' }]);

        // Volere spec passes bundled descriptor and returns UNAVAILABLE when /baseline fails
        mockGet
            .mockResolvedValueOnce({
                data: {
                    title: 'Volere Spec',
                    resultJson: {
                        formatId: 'volere',
                        functionalRequirements: [{ id: 'VFR-1', description: 'Encrypt telemetry.' }]
                    }
                }
            })
            .mockRejectedValueOnce(new Error('503 Unavailable'));
        const volere = await handlers.getSpec({ analysisId: 'a-vol' });
        expect(volere.baselineState).toBe('UNAVAILABLE');
        expect(volere.requirements.map((r) => r.reqId)).toEqual(['VFR-1']);
    });
    test('mcpSetup generates env-var-only configs for Codex CLI, Claude Code, and Cursor without leaking secrets', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-mcp-setup-'));
        try {
            const res = await mcpSetup({ dir: tmpDir });
            expect(res.files).toEqual(['.codex/config.toml', '.mcp.json', '.cursor/mcp.json']);

            const codexToml = await fs.readFile(path.join(tmpDir, '.codex/config.toml'), 'utf8');
            expect(codexToml).toContain('[mcp_servers.sra]');
            expect(codexToml).toContain('env_vars = ["SRA_API_KEY", "SRA_BACKEND_URL"]');
            expect(codexToml).not.toContain('sra_live_');

            const claudeJson = JSON.parse(await fs.readFile(path.join(tmpDir, '.mcp.json'), 'utf8'));
            expect(claudeJson.mcpServers.sra.env.SRA_API_KEY).toBe('${SRA_API_KEY:-}');
            // Claude Code warns "Missing environment variables" about a bare ${NAME} that is unset,
            // so both variables carry a default.
            expect(claudeJson.mcpServers.sra.env.SRA_BACKEND_URL).toBe('${SRA_BACKEND_URL:-https://sra-backend-six.vercel.app}');
            for (const value of Object.values(claudeJson.mcpServers.sra.env)) {
                expect(value).toMatch(/^\$\{[A-Z_]+:-.*\}$/);
            }

            const cursorJson = JSON.parse(await fs.readFile(path.join(tmpDir, '.cursor/mcp.json'), 'utf8'));
            expect(cursorJson.mcpServers.sra.args).toEqual(['mcp']);
            expect(cursorJson.mcpServers.sra.env).toEqual(claudeJson.mcpServers.sra.env);
        } finally {
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });
});
