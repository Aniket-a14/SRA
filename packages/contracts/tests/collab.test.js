import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import {
    hydrateYDocFromResultJson,
    yDocToResultJson,
    applyChangedResultSectionsToYDoc,
    applyTextDiffToYText,
    addCollectionRecord,
    deleteCollectionRecord,
    validateAndApplyUntrustedUpdate,
    hasMinimumRole,
    COLLAB_LIMITS
} from '../src/collab.js';

const FIXTURES = {
    ieee830: {
        formatId: 'ieee830',
        projectTitle: 'Fleet Command',
        introduction: {
            purpose: 'Dispatch vehicles reliably.',
            documentConventions: 'IEEE 830',
            intendedAudience: 'Engineers',
            productScope: 'Global logistics',
            references: ['IEEE 830', 'IEEE 830']
        },
        overallDescription: {
            productPerspective: 'Cloud platform',
            productFunctions: ['Route assignment', 'Telemetry'],
            userClassesAndCharacteristics: [{ userClass: 'Admin', characteristics: 'Full control' }],
            operatingEnvironment: 'Linux',
            designAndImplementationConstraints: ['Node 26'],
            userDocumentation: ['Guide'],
            assumptionsAndDependencies: ['GPS feed']
        },
        externalInterfaceRequirements: {
            userInterfaces: 'Web SPA',
            hardwareInterfaces: 'OBD-II',
            softwareInterfaces: 'REST',
            communicationsInterfaces: 'HTTPS'
        },
        systemFeatures: [
            {
                name: 'Auto Dispatch',
                description: 'Assigns nearest driver',
                stimulusResponseSequences: ['Order created -> match driver'],
                functionalRequirements: ['System shall assign driver within 3s.']
            }
        ],
        nonFunctionalRequirements: {
            performanceRequirements: ['p95 < 200ms'],
            safetyRequirements: [],
            securityRequirements: ['TLS 1.3'],
            softwareQualityAttributes: ['High availability'],
            businessRules: ['Max 8h shift']
        },
        otherRequirements: ['GDPR'],
        glossary: [{ term: 'SLA', definition: 'Service Level Agreement' }],
        appendices: {
            analysisModels: {
                flowchartDiagram: 'flowchart TD\nA-->B',
                dataFlowDiagram: { dfd_level_0: { title: 'Ctx', nodes: [], edges: [] } }
            },
            tbdList: ['Region rollout']
        },
        qualityAudit: { score: 92 }
    },
    iso29148: {
        formatId: 'iso29148',
        projectTitle: 'Insulin Controller',
        introduction: { purpose: 'Meter basal insulin.', scope: 'Pump control' },
        references: ['IEC 62304'],
        specificRequirements: { userInterfaces: 'OLED' },
        systemFunctions: [
            {
                name: 'Basal Delivery',
                description: 'Continuous metering',
                functionalRequirements: [
                    {
                        id: 'ISO-1',
                        description: 'Pump shall deliver 0.05 U/h.',
                        rationale: 'Safety',
                        verificationMethod: 'Test',
                        source: 'Spec'
                    }
                ]
            }
        ],
        systemAttributes: { performance: ['< 1% error'] },
        verification: 'Verified via automated bench.',
        glossary: [{ term: 'Basal', definition: 'Background rate' }],
        appendices: { analysisModels: { sequenceDiagram: { code: 'sequenceDiagram\nA->>B: ping', caption: 'Ping' } } }
    },
    volere: {
        formatId: 'volere',
        projectTitle: 'Volunteer Scheduler',
        purpose: { businessProblem: 'Manual shift spreadsheets.', goals: ['Zero conflicts'] },
        stakeholders: [{ role: 'Coordinator', interest: 'Fast assignment' }],
        constraints: { solutionConstraints: ['SMS API'], implementationEnvironment: 'Cloud', assumptions: [] },
        namingConventions: [{ term: 'Shift', definition: '4h block' }],
        functionalRequirements: [
            {
                name: 'Notify Volunteer',
                description: 'Send SMS',
                functionalRequirements: [
                    { id: 'VOL-1', description: 'Send alert < 5m', rationale: 'Attendance', fitCriterion: '99% < 5m', source: 'Ops' }
                ]
            }
        ],
        nonFunctionalRequirements: {
            lookAndFeel: [{ id: 'NFR-1', description: 'Accessible contrast', fitCriterion: 'WCAG AA' }]
        },
        projectIssues: [{ issue: 'SMS quota', impact: 'Delays', mitigation: 'Backoff' }],
        appendices: { analysisModels: {} }
    },
    'agile-prd': {
        formatId: 'agile-prd',
        projectTitle: 'Kudos Hub',
        overview: { vision: 'Fast team recognition', problem: 'Lost messages' },
        objectives: ['40% WAU'],
        personas: [{ name: 'Priya', description: 'EM', goals: ['Trends', 'Recognition'] }],
        userStories: [
            { id: 'US-1', role: 'Engineer', action: 'send kudos', benefit: 'boost morale', acceptanceCriteria: ['< 1s render'] }
        ],
        nonFunctionalRequirements: ['99.9% uptime'],
        openQuestions: ['Anonymous mode?'],
        glossary: [{ term: 'Kudos', definition: 'Recognition note' }]
    }
};

describe('@sra/contracts collaborative Yjs codec', () => {
    it('enforces hierarchical project roles', () => {
        assert.equal(hasMinimumRole('OWNER', 'OWNER'), true);
        assert.equal(hasMinimumRole('EDITOR', 'OWNER'), false);
        assert.equal(hasMinimumRole('EDITOR', 'EDITOR'), true);
        assert.equal(hasMinimumRole('VIEWER', 'EDITOR'), false);
        assert.equal(hasMinimumRole('VIEWER', 'VIEWER'), true);
    });

    for (const [formatId, fixture] of Object.entries(FIXTURES)) {
        it(`round-trips ${formatId} resultJson cleanly including duplicates, DFDs, and server metadata`, () => {
            const doc = hydrateYDocFromResultJson(new Y.Doc(), fixture, formatId);
            const projected = yDocToResultJson(doc, fixture, formatId);
            assert.equal(projected.formatId, formatId);
            assert.equal(projected.projectTitle, fixture.projectTitle);

            if (formatId === 'ieee830') {
                assert.deepEqual(projected.introduction.references, ['IEEE 830', 'IEEE 830']);
                assert.deepEqual(projected.appendices.analysisModels.dataFlowDiagram, fixture.appendices.analysisModels.dataFlowDiagram);
                assert.deepEqual(projected.qualityAudit, fixture.qualityAudit);
            }
            if (formatId === 'volere') {
                assert.equal(projected.functionalRequirements[0].functionalRequirements[0].fitCriterion, '99% < 5m');
                assert.equal(projected.nonFunctionalRequirements.lookAndFeel[0].fitCriterion, 'WCAG AA');
            }
            if (formatId === 'agile-prd') {
                assert.equal(projected.personas[0].name, 'Priya');
                assert.deepEqual(projected.userStories[0].acceptanceCriteria, ['< 1s render']);
            }
        });
    }

    it('merges concurrent non-overlapping text edits and enforces delete-wins over concurrent edits', () => {
        const baseDoc = hydrateYDocFromResultJson(new Y.Doc(), FIXTURES.volere, 'volere');
        const initialBytes = Y.encodeStateAsUpdate(baseDoc);

        const docA = new Y.Doc();
        const docB = new Y.Doc();
        Y.applyUpdate(docA, initialBytes);
        Y.applyUpdate(docB, initialBytes);

        // User A edits Business Problem; User B edits Stakeholders + adds an NFR simultaneously.
        const probA = docA.getMap('srs').get('purpose').get('businessProblem');
        applyTextDiffToYText(docA, probA, 'Manual shift spreadsheets cause frequent scheduling errors.');

        const stakeholdersB = docB.getMap('srs').get('stakeholders');
        addCollectionRecord(docB, stakeholdersB, 'stakeholders', { role: 'Volunteer', interest: 'SMS reminders' });

        // User A deletes Stakeholder 1 while User B edits Stakeholder 1's interest concurrently -> delete wins.
        const firstStakeholderId = 'stakeholders-1';
        applyTextDiffToYText(docB, stakeholdersB.get(firstStakeholderId).get('interest'), 'Updated interest');
        deleteCollectionRecord(docA, docA.getMap('srs').get('stakeholders'), firstStakeholderId);

        const updateA = Y.encodeStateAsUpdate(docA, Y.encodeStateVector(baseDoc));
        const updateB = Y.encodeStateAsUpdate(docB, Y.encodeStateVector(baseDoc));

        Y.applyUpdate(docA, updateB);
        Y.applyUpdate(docB, updateA);

        const projA = yDocToResultJson(docA, FIXTURES.volere, 'volere');
        const projB = yDocToResultJson(docB, FIXTURES.volere, 'volere');
        assert.deepEqual(projA, projB);
        assert.equal(projA.purpose.businessProblem, 'Manual shift spreadsheets cause frequent scheduling errors.');
        assert.deepEqual(projA.stakeholders.map((s) => s.role), ['Volunteer']);
    });

    it('rejects untrusted updates creating rogue Yjs roots or exceeding byte limits', () => {
        const baseBytes = Y.encodeStateAsUpdate(hydrateYDocFromResultJson(new Y.Doc(), FIXTURES.ieee830, 'ieee830'));
        const maliciousDoc = new Y.Doc();
        maliciousDoc.getMap('evil_root').set('pwned', true);
        const maliciousUpdate = Y.encodeStateAsUpdate(maliciousDoc);

        assert.throws(
            () => validateAndApplyUntrustedUpdate(baseBytes, maliciousUpdate, FIXTURES.ieee830, 'ieee830'),
            (err) => err.statusCode === 400 && /Disallowed Yjs root/.test(err.message)
        );

        const oversized = new Uint8Array(COLLAB_LIMITS.MAX_UPDATE_BYTES + 1);
        assert.throws(
            () => validateAndApplyUntrustedUpdate(baseBytes, oversized, FIXTURES.ieee830, 'ieee830'),
            (err) => err.statusCode === 413
        );
    });

    it('re-applies only locally modified sections across docEpoch baselines and decodes legacy DFD strings', () => {
        const baseSnap = {
            formatId: 'iso29148',
            projectTitle: 'Edge System',
            introduction: {
                purpose: 'Original purpose',
                scope: 'Original scope'
            },
            appendices: {
                analysisModels: {
                    flowchartDiagram: { code: 'graph TD; A-->B;', caption: 'Flow' },
                    dataFlowDiagram: { dfd_level_0: 'graph LR; U-->S;' }
                }
            }
        };
        const legacyDoc = hydrateYDocFromResultJson(new Y.Doc(), baseSnap, 'iso29148');
        // Simulate v1 legacy plain string in dataFlowDiagramJson
        legacyDoc.transact(() => {
            legacyDoc.getMap('srs').get('appendices').get('analysisModels').set('dataFlowDiagramJson', '{"dfd_level_0":"graph LR; Legacy-->S;"}');
        });
        const decodedLegacy = yDocToResultJson(legacyDoc, baseSnap, 'iso29148');
        assert.equal(decodedLegacy.appendices.analysisModels.dataFlowDiagram.dfd_level_0, 'graph LR; Legacy-->S;');

        // User A edited `introduction.purpose` offline; meanwhile server epoch moved `introduction.scope`
        const newServerBaseline = {
            ...baseSnap,
            introduction: { ...baseSnap.introduction, scope: 'Updated Remote Scope' }
        };
        const serverDoc = hydrateYDocFromResultJson(new Y.Doc(), newServerBaseline, 'iso29148');
        const userEditedSnap = {
            ...baseSnap,
            introduction: { ...baseSnap.introduction, purpose: 'My Recovered Offline Purpose' }
        };

        const changed = applyChangedResultSectionsToYDoc(serverDoc, baseSnap, userEditedSnap, 'iso29148');
        assert.equal(changed, true);

        const merged = yDocToResultJson(serverDoc, newServerBaseline, 'iso29148');
        assert.equal(merged.introduction.purpose, 'My Recovered Offline Purpose');
        assert.equal(merged.introduction.scope, 'Updated Remote Scope');

        // Diagram recovery also updates syntaxExplanation, clears removed slots/DFD, and updates tbdList
        const diagEdited = {
            ...baseSnap,
            appendices: {
                analysisModels: {
                    flowchartDiagram: { code: 'graph TD; A-->C;', caption: 'Updated Flow', syntaxExplanation: 'Flow grammar' },
                    additionalDiagrams: []
                },
                tbdList: ['Confirm SLA']
            }
        };
        const diagChanged = applyChangedResultSectionsToYDoc(serverDoc, baseSnap, diagEdited, 'iso29148');
        assert.equal(diagChanged, true);
        const recoveredDiag = yDocToResultJson(serverDoc, newServerBaseline, 'iso29148');
        assert.equal(recoveredDiag.appendices.analysisModels.flowchartDiagram.syntaxExplanation, 'Flow grammar');
        assert.equal(recoveredDiag.appendices.analysisModels.dataFlowDiagram, undefined);
        assert.deepEqual(recoveredDiag.appendices.tbdList, ['Confirm SLA']);
    });
});
