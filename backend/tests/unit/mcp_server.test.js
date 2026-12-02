import { describe, test, expect } from '@jest/globals';
import { createSraMcpServer } from '@sra/mcp-server';

describe('Phase 5: Native SRA MCP Server', () => {
    test('registers all 6 architecture/traceability tools and enforces scope checks cleanly', async () => {
        const calls = [];
        const server = createSraMcpServer({
            scopes: ['read'], // read-only key
            handlers: {
                listProjects: async ({ limit }) => {
                    calls.push(['listProjects', limit]);
                    return { projects: [{ id: 'p-1', name: 'Vault' }] };
                },
                getSpec: async ({ analysisId }) => ({ analysisId, baselineState: 'APPROVED' }),
                searchGraph: async ({ projectId }) => ({ projectId, nodes: [], edges: [] }),
                getImpact: async ({ analysisId }) => ({ analysisId, impactedFiles: [] }),
                generateContracts: async ({ analysisId }) => ({ analysisId, files: [] }),
                checkTraceability: async ({ analysisId, links }) => {
                    calls.push(['checkTraceability', analysisId, links]);
                    return { analysisId, links: [] };
                }
            }
        });

        // Access internal registered tool table cleanly via SDK's _registeredTools
        const registered = server._registeredTools || {};
        expect(Object.keys(registered)).toEqual(expect.arrayContaining([
            'sra_list_projects',
            'sra_get_spec',
            'sra_search_graph',
            'sra_get_impact',
            'sra_generate_contracts',
            'sra_check_traceability'
        ]));

        const listResult = await registered.sra_list_projects.handler({ limit: 5 });
        expect(listResult.isError).toBeUndefined();
        expect(JSON.parse(listResult.content[0].text).projects[0].name).toBe('Vault');

        // Read-only call to sra_check_traceability succeeds with read scope
        const readTrace = await registered.sra_check_traceability.handler({ analysisId: 'a-1' });
        expect(readTrace.isError).toBeUndefined();

        // Write call to sra_check_traceability must be rejected for read-only API key
        const writeTrace = await registered.sra_check_traceability.handler({
            analysisId: 'a-1',
            links: [{ reqId: 'FR-1', filePath: 'src/index.js', status: 'VERIFIED' }]
        });
        expect(writeTrace.isError).toBe(true);
        expect(writeTrace.content[0].text).toContain('Missing required API key scope: \\"write\\"');
    });
});
