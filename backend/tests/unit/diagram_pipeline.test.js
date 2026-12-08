import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockRepairDiagram = jest.fn();

jest.unstable_mockModule('../../src/services/aiService.js', () => ({
    repairDiagram: mockRepairDiagram
}));

const {
    sanitizeMermaidCode,
    inspectDiagramSyntax,
    extractAnalysisModels,
    validateAndAutoRepairDiagrams
} = await import('../../src/services/pipeline/diagramRepair.js');
const { getFormat, buildFormatSchema } = await import('../../src/formats/index.js');
const {
    compileDfdLevelToMermaid,
    normalizeDfdLevels,
    attachMermaidToDfd
} = await import('../../src/utils/dfdMermaid.js');

describe('Diagram Pipeline, Contracts, Sanitizer & Linter (Mermaid 12.4)', () => {
    beforeEach(() => {
        mockRepairDiagram.mockReset();
    });

    it('gives Volere and ISO 29148 a dedicated appendices chunk and marks diagrams required for that chunk', () => {
        for (const formatId of ['volere', 'iso29148']) {
            const spec = getFormat(formatId);
            expect(spec.chunks[spec.chunks.length - 1]).toEqual(['appendices']);
            const schema = buildFormatSchema(spec, ['appendices']);
            expect(schema.required).toContain('appendices');
            expect(schema.properties.appendices).toBeDefined();
            expect(schema.properties.appendices.properties.analysisModels.properties.dataFlowDiagram).toBeDefined();
        }
    });

    it('sanitizes fences, escaped newlines, legacy headers, sequence activations, and ERD NN deterministically while preserving UTF-8', () => {
        const flow = sanitizeMermaidCode('```mermaid\ngraph TD\n  A["Start — Check (≤ 10ms)"] --> B["Done"]\n```');
        expect(flow).toBe('flowchart TD\n  A["Start — Check (≤ 10ms)"] --> B["Done"]');

        const escaped = sanitizeMermaidCode('stateDiagram\\n  [*] --> IDLE\\n  IDLE --> ACTIVE');
        expect(escaped).toBe('stateDiagram-v2\n  [*] --> IDLE\n  IDLE --> ACTIVE');

        const seq = sanitizeMermaidCode('sequenceDiagram\n  participant U as "User"\n  activate U\n  U->>+API: POST /pay\n  deactivate U');
        expect(seq).toContain('participant U as User');
        expect(seq).toContain('U->>API: POST /pay');
        expect(seq).not.toMatch(/\bactivate\b|\bdeactivate\b/);

        const erd = sanitizeMermaidCode('erDiagram\n  USER ||--o{ ORDER : "places"\n  USER {\n    string id PK, NOT NULL\n    string email NN\n  }');
        expect(erd).not.toMatch(/\b(?:NN|NOT\s+NULL)\b/);
        expect(erd).toContain('PK');
        expect(erd).not.toContain('PK,');
    });

    it('accepts valid Mermaid 12 diagrams across all 20 supported diagram types', () => {
        const validSamples = {
            flowchart: 'flowchart LR\n  Start([Start]) --> End([End])',
            sequenceDiagram: 'sequenceDiagram\n  participant U as User\n  participant API\n  U->>API: GET /status',
            erDiagram: 'erDiagram\n  USER ||--o{ SESSION : "owns"',
            'stateDiagram-v2': 'stateDiagram-v2\n  [*] --> PENDING\n  PENDING --> COMPLETED',
            classDiagram: 'classDiagram\n  class Analysis {\n    +String id\n  }\n  Project <|-- Analysis',
            journey: 'journey\n  title Checkout\n  section Pay\n    Confirm: 5: User',
            gantt: 'gantt\n  dateFormat YYYY-MM-DD\n  title Delivery\n  section Core\n    Build :a1, 2026-12-01, 5d',
            mindmap: 'mindmap\n  root((SRA))\n    Formats\n    Diagrams',
            timeline: 'timeline\n  title Rollout\n  2026-Q4 : Production Launch',
            quadrantChart: 'quadrantChart\n  title Impact\n  x-axis Low --> High\n  y-axis Low --> High\n  Feature A: [0.8, 0.9]',
            requirementDiagram: 'requirementDiagram\n  requirement req1 {\n    id: "REQ-01"\n    text: Fast sync\n    risk: medium\n    verifymethod: test\n  }',
            C4Context: 'C4Context\n  Person(u, "User", "Stakeholder")\n  System(s, "SRA", "Platform")\n  Rel(u, s, "Authors SRS")',
            C4Container: 'C4Container\n  System_Boundary(b1, "SRA") {\n    Container(api, "API", "Node.js", "Backend")\n  }',
            C4Component: 'C4Component\n  Component(svc, "Repair", "Service", "Fixes syntax")',
            C4Dynamic: 'C4Dynamic\n  Rel(u, api, "Submits SRS")',
            C4Deployment: 'C4Deployment\n  Deployment_Node(cloud, "Vercel", "Cloud") {\n    Container(web, "Next.js", "App")\n  }',
            gitGraph: 'gitGraph\n  commit\n  branch feat\n  checkout feat\n  commit\n  checkout main\n  merge feat',
            pie: 'pie showData\n  title Distribution\n  "Auth" : 40\n  "Billing" : 60',
            'architecture-beta': 'architecture-beta\n  service api(server)[API]\n  service db(database)[DB]\n  api:R -- L:db',
            'block-beta': 'block-beta\n  columns 2\n  A["Input"] B["Engine"]'
        };

        for (const [type, code] of Object.entries(validSamples)) {
            expect(inspectDiagramSyntax(code, type)).toEqual([]);
        }
    });

    it('sanitizes and validates tricky Mermaid edge cases without false positives', () => {
        // Sequence prose containing "activate" must not trigger activation-marker false positive
        const seqWithProse = 'sequenceDiagram\n  actor U as "End User"\n  U->>API: Request to deactivate session';
        const cleanedSeq = sanitizeMermaidCode(seqWithProse, 'sequenceDiagram');
        expect(cleanedSeq).toContain('actor U as End User');
        expect(inspectDiagramSyntax(cleanedSeq, 'sequenceDiagram')).toEqual([]);

        // Multiline %%{init}%% directive + trailing end comment
        const withInit = '%%{\n  init: { "theme": "base" }\n}%%\nflowchart LR\n  subgraph Auth\n    A --> B\n  end %% close auth';
        expect(inspectDiagramSyntax(withInit, 'flowchart')).toEqual([]);

        // Hyphenated requirementDiagram id sanitized into quoted form
        const reqRaw = 'requirementDiagram\n  functionalRequirement req1 {\n    id: REQ-101\n    text: Must sync\n    risk: low\n    verifymethod: test\n  }';
        const reqCleaned = sanitizeMermaidCode(reqRaw, 'requirementDiagram');
        expect(reqCleaned).toContain('id: "REQ-101"');
        expect(inspectDiagramSyntax(reqCleaned, 'requirementDiagram')).toEqual([]);

        // Quoted NN comment inside ERD attribute preserved cleanly
        const erdComment = 'erDiagram\n  USER {\n    string ssn "Stored NOT NULL in vault"\n  }\n  USER ..o{ KEY : "owns"';
        expect(inspectDiagramSyntax(sanitizeMermaidCode(erdComment, 'erDiagram'), 'erDiagram')).toEqual([]);
    });

    it('rejects unrecognized diagram headers, unbalanced blocks, reserved flowchart IDs, invalid C4 arrows, and unquoted ERD relation labels', () => {
        expect(inspectDiagramSyntax('unknownDiagram\n  A --> B')[0]).toMatch(/Unrecognized Mermaid diagram header/i);
        expect(inspectDiagramSyntax('C4Context\n  User --> API')[0]).toMatch(/Rel\(\.\.\.\)/i);
        expect(inspectDiagramSyntax('flowchart TD\n  subgraph A\n    X --> Y')[0]).toMatch(/unclosed subgraph/i);
        expect(inspectDiagramSyntax('flowchart TD\n  end[Finish] --> B')[0]).toMatch(/reserved keyword/i);
        expect(inspectDiagramSyntax('erDiagram\n  USER ||--o{ ORDER : places an order')[0]).toMatch(/double quotes/i);
        expect(inspectDiagramSyntax('classDiagram\n  class Order {\n    +id')[0]).toMatch(/unbalanced/i);
    });

    it('repairs deterministic defects without calling the LLM and invokes AI repair only when structural errors remain', async () => {
        const srsDeterministicOnly = {
            diagrams: {
                analysisModels: {
                    flowchartDiagram: { code: 'graph TD\n  A[Start] --> B[Done]' },
                    sequenceDiagram: { code: 'sequenceDiagram\n  participant U as "User"\n  U->>+API: Ping' },
                    entityRelationshipDiagram: { code: 'erDiagram\n  USER ||--o{ TOKEN : "owns"\n  USER {\n    string id PK NN\n  }' }
                }
            }
        };

        await validateAndAutoRepairDiagrams(srsDeterministicOnly, {});
        expect(extractAnalysisModels(srsDeterministicOnly)).toBe(srsDeterministicOnly.diagrams.analysisModels);
        expect(mockRepairDiagram).not.toHaveBeenCalled();
        expect(srsDeterministicOnly.diagrams.analysisModels.flowchartDiagram.code.startsWith('flowchart TD')).toBe(true);
        expect(srsDeterministicOnly.diagrams.analysisModels.sequenceDiagram.code).not.toContain('->>+');
        expect(srsDeterministicOnly.diagrams.analysisModels.entityRelationshipDiagram.code).not.toContain('NN');

        mockRepairDiagram.mockResolvedValueOnce('flowchart TD\n  subgraph S1\n    A --> B\n  end');
        const srsStructuralError = {
            appendices: {
                analysisModels: {
                    flowchartDiagram: { code: 'flowchart TD\n  subgraph S1\n    A --> B' }
                }
            }
        };
        await validateAndAutoRepairDiagrams(srsStructuralError, { modelProvider: 'GEMINI', modelName: 'gemini-3.5-flash-lite' });
        expect(mockRepairDiagram).toHaveBeenCalledTimes(1);
        expect(srsStructuralError.appendices.analysisModels.flowchartDiagram.code).toContain('end');
    });

    it('ignores dangling DFD edge endpoints and compiles multi-level DFDs cleanly to valid Mermaid', () => {
        const attached = attachMermaidToDfd({
            levels: [
                {
                    level: 0,
                    title: 'Context Diagram (Level 0)',
                    nodes: [
                        { id: 'EE1', type: 'external_entity', label: 'Commuter' },
                        { id: 'P0', type: 'process', label: 'RailPulse "Live" <Core>' }
                    ],
                    flows: [
                        { from: 'EE1', to: 'P0', label: 'Tap & Ride' },
                        { from: 'EE1', to: 'MISSING_NODE', label: 'Invalid' }
                    ]
                },
                {
                    level: 1,
                    title: 'System Decomposition (Level 1)',
                    nodes: [
                        { id: 'EE1', type: 'external_entity', label: 'Commuter' },
                        { id: 'P1', type: 'process', label: 'Process Fare' },
                        { id: 'D1', type: 'data_store', label: 'Ledger DB' }
                    ],
                    flows: [
                        { from: 'EE1', to: 'P1', label: 'Card Token' },
                        { from: 'P1', to: 'D1', label: 'Fare Entry' }
                    ]
                },
                {
                    level: 2,
                    parentProcessId: 'P1',
                    title: 'Level 2: Process Fare',
                    nodes: [
                        { id: 'P1.1', type: 'process', label: 'Validate Token' },
                        { id: 'D1', type: 'data_store', label: 'Ledger DB' }
                    ],
                    flows: [
                        { from: 'P1.1', to: 'D1', label: 'Check Balance' }
                    ]
                }
            ]
        });

        expect(attached.renderer).toBe('mermaid');
        expect(attached.levels).toHaveLength(3);
        expect(attached.dfd_level_0.flows).toEqual([{ from: 'EE1', to: 'P0', label: 'Tap & Ride' }]);
        expect(attached.dfd_level_2.parentProcessId).toBe('P1');

        for (const lvl of attached.levels) {
            expect(inspectDiagramSyntax(lvl.mermaidCode, 'flowchartDiagram')).toEqual([]);
        }
        expect(attached.dfd_level_0.mermaidCode).toContain('flowchart LR');
        expect(attached.dfd_level_0.mermaidCode).not.toContain('MISSING_NODE');
        expect(attached.dfd_level_2.mermaidCode).toContain('P1_1(["P1.1: Validate Token"]):::processNode');
    });

    it('normalizes legacy { dfd_level_0, dfd_level_1 } JSON into ordered Mermaid levels seamlessly', () => {
        const normalized = normalizeDfdLevels({
            dfd_level_1: {
                nodes: [
                    { id: 'P1', type: 'process', label: 'Ingest' },
                    { id: 'D1', type: 'data_store', label: 'Store' }
                ],
                flows: [{ from: 'P1', to: 'D1', label: 'Save' }]
            },
            dfd_level_0: {
                nodes: [
                    { id: 'end', type: 'external_entity', label: 'Client' },
                    { id: 'P0', type: 'process', label: 'Portal' }
                ],
                flows: [{ from: 'end', to: 'P0', label: 'Submit' }]
            }
        });

        expect(normalized.map((l) => l.level)).toEqual([0, 1]);
        expect(normalized[0].mermaidCode).toContain('dfd_end');
        expect(inspectDiagramSyntax(normalized[0].mermaidCode, 'flowchartDiagram')).toEqual([]);
        expect(inspectDiagramSyntax(normalized[1].mermaidCode, 'flowchartDiagram')).toEqual([]);
        expect(compileDfdLevelToMermaid({ nodes: [], flows: [] })).toBe('');
    });

    it('preserves DFD flows authored with source/target aliases and skips markCompleted on transient repair error', async () => {
        const normalized = normalizeDfdLevels({
            levels: [
                {
                    level: 0,
                    nodes: [
                        { id: 'EE1', type: 'external_entity', label: 'User' },
                        { id: 'P0', type: 'process', label: 'API' }
                    ],
                    flows: [{ source: 'EE1', target: 'P0', label: 'Request' }]
                }
            ]
        });
        expect(normalized).toHaveLength(1);
        expect(normalized[0].flows).toHaveLength(1);
        expect(normalized[0].mermaidCode).toContain('EE1 -->|"Request"| P0');

        const onCompleted = jest.fn();
        mockRepairDiagram.mockRejectedValueOnce(new Error('Rate limit'));
        const srsFailing = {
            appendices: {
                analysisModels: {
                    flowchartDiagram: { code: 'flowchart TD\n  subgraph Unclosed\n    A --> B' }
                }
            }
        };
        await validateAndAutoRepairDiagrams(srsFailing, {}, { completed: [], onCompleted });
        expect(onCompleted).not.toHaveBeenCalled();
    });

    it('invokes repairSlot for compiled DFD levels with structural syntax warnings', async () => {
        mockRepairDiagram.mockResolvedValueOnce('flowchart LR\n  P0(["Fixed DFD"])');
        const srsDfd = {
            appendices: {
                analysisModels: {
                    dataFlowDiagram: {
                        levels: [
                            { level: 0, title: 'Level 0', mermaidCode: 'flowchart LR\n  end[Bad] --> P0' }
                        ]
                    }
                }
            }
        };
        await validateAndAutoRepairDiagrams(srsDfd, {});
        expect(mockRepairDiagram).toHaveBeenCalledTimes(1);
        expect(srsDfd.appendices.analysisModels.dataFlowDiagram.levels[0].mermaidCode).toContain('Fixed DFD');
    });

    it('retries diagram repair once when the first AI repair response still fails syntax inspection and uses balanced LR editorial palette for Level 1 <= 8 nodes', async () => {
        mockRepairDiagram
            .mockResolvedValueOnce('flowchart TD\n  subgraph Unclosed2\n    A --> B')
            .mockResolvedValueOnce('flowchart LR\n  subgraph Clean\n    A --> B\n  end');

        const srsRetry = {
            appendices: {
                analysisModels: {
                    additionalDiagrams: [
                        { type: 'flowchart', title: 'Flow', code: 'flowchart TD\n  subgraph Unclosed1\n    A --> B', caption: 'Broken' }
                    ]
                }
            }
        };
        const onCompleted = jest.fn();
        await validateAndAutoRepairDiagrams(srsRetry, {}, { completed: [], onCompleted });
        expect(mockRepairDiagram).toHaveBeenCalledTimes(2);
        expect(srsRetry.appendices.analysisModels.additionalDiagrams[0].code).toContain('end');
        expect(onCompleted).toHaveBeenCalledWith(['extra:0']);

        const attached = attachMermaidToDfd({
            levels: [
                {
                    level: 1,
                    nodes: [
                        { id: 'P1', type: 'process', label: 'Validate' },
                        { id: 'D1', type: 'data_store', label: 'Store' }
                    ],
                    flows: [{ from: 'P1', to: 'D1', label: 'Write' }]
                }
            ]
        });
        expect(attached.dfd_level_1.direction).toBe('LR');
        expect(attached.dfd_level_1.mermaidCode).toContain('flowchart LR');
        expect(attached.dfd_level_1.mermaidCode).toContain('stroke:#1f1e1b');
    });
});
