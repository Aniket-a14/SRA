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
    // Eval: whatever Cursor hands the server for each variable it was given, the CLI ends up
    // with the real value or falls back to the stored sign-in and the default address. It never
    // sends leftover `${...}` text to the platform as a key or an address.
    test.each([
        ['the key set in the shell', 'sra_live_abc123', 'sra_live_abc123'],
        ['an unresolved reference', '${env:SRA_API_KEY}', undefined],
        ['an empty value', '', undefined],
        ['whitespace', '   ', undefined],
        ['a reference to an unset variable left inside text', 'Bearer ${env:SRA_API_KEY}', undefined]
    ])('eval: Cursor passes %s for SRA_API_KEY', async (_, passed, expected) => {
        const { usableEnv } = await import('../src/lib/url.js');
        expect(usableEnv(passed)).toBe(expected);
    });

    test.each([
        ['a URL set in the shell', 'https://sra.example.com/api/', 'https://sra.example.com'],
        ['an unresolved reference', '${env:SRA_BACKEND_URL}', 'https://sra-backend-six.vercel.app'],
        ['an empty value', '', 'https://sra-backend-six.vercel.app']
    ])('eval: Cursor passes %s for SRA_BACKEND_URL', async (_, passed, expected) => {
        const { resolveBackendUrl } = await import('../src/lib/url.js');
        const before = process.env.SRA_BACKEND_URL;
        process.env.SRA_BACKEND_URL = passed;
        try {
            expect(resolveBackendUrl({})).toBe(expected);
        } finally {
            if (before === undefined) delete process.env.SRA_BACKEND_URL;
            else process.env.SRA_BACKEND_URL = before;
        }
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
            // Cursor reads `${env:NAME}`, not the shell form Claude Code uses.
            expect(cursorJson.mcpServers.sra.env).toEqual({
                SRA_API_KEY: '${env:SRA_API_KEY}',
                SRA_BACKEND_URL: '${env:SRA_BACKEND_URL}'
            });
            expect(JSON.stringify(cursorJson)).not.toMatch(/:-/);
        } finally {
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });
});
