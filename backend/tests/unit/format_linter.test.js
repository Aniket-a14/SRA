import { describe, it, expect } from '@jest/globals';
import { lintRequirements } from '../../src/services/qualityService.js';
import { getFormat } from '../../src/formats/index.js';

describe('Universal Deterministic Format Linter (all 4 standards)', () => {
    it('flags missing verificationMethod and duplicate requirement IDs in ISO 29148', () => {
        const spec = getFormat('iso29148');
        const doc = {
            introduction: { purpose: 'P', scope: 'S' },
            references: ['IEEE 29148'],
            specificRequirements: { userInterfaces: 'UI' },
            systemFunctions: [
                {
                    name: 'Auth',
                    description: 'Login workflow',
                    functionalRequirements: [
                        { id: 'REQ-1', description: 'The system shall authenticate users.', verificationMethod: 'Test' },
                        { id: 'REQ-1', description: 'The system shall lock out failed logins.', verificationMethod: 'InvalidMethod' }
                    ]
                }
            ],
            systemAttributes: { performance: ['Load < 200ms'] },
            verification: 'Integration suite verifies REQ-1.',
            glossary: [{ term: 'JWT', definition: 'Token' }]
        };

        const report = lintRequirements(doc, null, spec);
        expect(report.deterministicFindings.some((f) => f.code === 'DUP_REQ_ID' && f.targetSectionId === 'systemFunctions')).toBe(true);
        expect(report.deterministicFindings.some((f) => f.code === 'MISSING_VERIFICATION_METHOD')).toBe(true);
        expect(report.status).toBe('NEEDS_WORK');
    });

    it('flags missing fitCriterion in Volere functionalRequirements and shell-lists', () => {
        const spec = getFormat('volere');
        const doc = {
            purpose: { businessProblem: 'Automate billing' },
            stakeholders: [{ role: 'CFO', interest: 'Audit' }],
            constraints: { solutionConstraints: ['GDPR'] },
            namingConventions: [{ term: 'Ledger', definition: 'Account book' }],
            functionalRequirements: [
                {
                    name: 'Invoicing',
                    description: 'Generate PDF invoices',
                    functionalRequirements: [{ id: 'VR-1', description: 'Create invoice', fitCriterion: '' }]
                }
            ],
            nonFunctionalRequirements: {
                performance: [{ id: 'NFR-1', description: 'Response time', fitCriterion: '' }]
            },
            projectIssues: ['ERP sync TBD']
        };

        const report = lintRequirements(doc, null, spec);
        expect(report.deterministicFindings.filter((f) => f.code === 'MISSING_FIT_CRITERION')).toHaveLength(2);
        expect(report.status).toBe('NEEDS_WORK');
    });

    it('flags empty acceptanceCriteria on Agile PRD user stories and skips cleanly when semanticAudit says skipped', () => {
        const spec = getFormat('agile-prd');
        const doc = {
            overview: { vision: 'Fast team sync' },
            objectives: ['Reduce meeting load by 50%'],
            personas: [{ name: 'PM', description: 'Lead', goals: ['Track sprints'] }],
            userStories: [{ id: 'US-1', role: 'PM', action: 'export sprint board', benefit: 'share status', acceptanceCriteria: [] }],
            nonFunctionalRequirements: ['P95 response < 300ms'],
            openQuestions: ['Mobile app scope?'],
            glossary: [{ term: 'Sprint', definition: '2-week cycle' }]
        };

        const det = lintRequirements(doc, null, spec);
        expect(det.deterministicFindings.some((f) => f.code === 'MISSING_ACCEPTANCE_CRITERIA' && f.targetSectionId === 'userStories')).toBe(true);

        const skipped = lintRequirements(doc, { skipped: true, overallScore: 0 }, spec);
        expect(skipped.status).toBe('SKIPPED');
        expect(skipped.deterministicFindings.length).toBeGreaterThan(0);
    });

    it('catches legacy graph prefix, sequence activations, and NN ERD keys across fixed and additional diagrams', () => {
        const spec = getFormat('ieee830');
        const doc = {
            introduction: { purpose: 'Telemetry platform' },
            overallDescription: { productFunctions: ['Ingest metrics'] },
            systemFeatures: [{ name: 'Ingest', description: 'Handles events', functionalRequirements: ['FR-1: System shall ingest telemetry within 50ms.'] }],
            appendices: {
                analysisModels: {
                    flowchartDiagram: { code: 'graph TD\n A --> B' },
                    sequenceDiagram: { code: 'sequenceDiagram\n A->>+B: Call' },
                    entityRelationshipDiagram: { code: 'erDiagram\n USER { string id NN }' },
                    additionalDiagrams: [{ type: 'stateDiagram-v2', code: '' }]
                }
            }
        };

        const report = lintRequirements(doc, null, spec);
        const diagramFindings = report.deterministicFindings.filter((f) => f.code === 'DIAGRAM_SYNTAX');
        expect(diagramFindings.length).toBeGreaterThanOrEqual(3);
    });
});
