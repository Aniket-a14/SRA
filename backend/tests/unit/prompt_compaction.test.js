import { describe, it, expect } from '@jest/globals';
import {
    compactShellForFeatures,
    compactSectionsForRequirements,
    compactSectionsForAppendices,
    createReviewSnapshot
} from '../../src/utils/promptCompaction.js';

describe('promptCompaction cross-stage helpers', () => {
    const sampleSrs = {
        projectTitle: 'SignalDesk',
        revisionHistory: [{ version: '1.0', description: 'Initial draft', author: 'SRA' }],
        introduction: {
            purpose: 'Define requirements for SignalDesk.',
            productScope: 'Multi-tenant incident response and SLO alerting portal.'
        },
        overallDescription: {
            productFunctions: ['Ingest webhook alerts', 'Page on-call responders'],
            userClassesAndCharacteristics: [{ userClass: 'SRE On-Call', characteristics: 'Expert operator' }]
        },
        systemFeatures: [
            {
                name: 'Alert Ingestion',
                description: 'A'.repeat(1000),
                stimulusResponseSequences: ['Stimulus: webhook POST Response: 202 Accepted'],
                functionalRequirements: ['REQ-001', 'REQ-002', 'REQ-003', 'REQ-004', 'REQ-005', 'REQ-006']
            }
        ],
        externalInterfaceRequirements: {
            userInterfaces: 'Responsive web dashboard for alert triage.',
            softwareInterfaces: 'Prometheus Alertmanager webhook v4 API.',
            communicationsInterfaces: 'HTTPS TLS 1.3 and Slack webhook delivery.'
        },
        nonFunctionalRequirements: {
            securityRequirements: ['Encrypt webhook secrets at rest. TBD encryption rotation period.']
        }
    };

    it('compactShellForFeatures retains scope/functions/userClasses while stripping revision history prose', () => {
        const compact = compactShellForFeatures(sampleSrs);
        expect(compact.projectTitle).toBe('SignalDesk');
        expect(compact.productFunctions).toEqual(['Ingest webhook alerts', 'Page on-call responders']);
        expect(compact.userClasses).toEqual(['SRE On-Call']);
        expect(compact).not.toHaveProperty('revisionHistory');
    });

    it('compactSectionsForRequirements shrinks multi-paragraph feature descriptions drastically', () => {
        const compact = compactSectionsForRequirements(sampleSrs);
        expect(compact.systemFeatures).toHaveLength(1);
        expect(compact.systemFeatures[0].name).toBe('Alert Ingestion');
        expect(compact.systemFeatures[0].summary.length).toBeLessThan(200);
        expect(compact.systemFeatures[0].functionalRequirements).toHaveLength(2);
    });

    it('compactSectionsForAppendices extracts TBD mentions and interface/NFR highlights', () => {
        const compact = compactSectionsForAppendices(sampleSrs);
        expect(compact.externalInterfaces.softwareInterfaces).toContain('Prometheus');
        expect(compact.nfrHighlights.securityRequirements).toHaveLength(1);
        expect(compact.tbdMentions).toEqual([
            'Encrypt webhook secrets at rest. TBD encryption rotation period.'
        ]);
    });

    it('createReviewSnapshot attaches compact rawInputExcerpt and [REF] headers when evidence is provided', () => {
        const snapshot = createReviewSnapshot(
            { projectTitle: 'SignalDesk', scopeSummary: 'Alerting' },
            sampleSrs,
            {
                rawInput: 'Stakeholder requires PagerDuty webhook v2 signature validation.',
                ragContext: '--- REFERENCE 1 [REF a1b2c3d4] (FEATURE (from AuthCore)) [GOLD STANDARD] ---\n{"name":"HMAC"}'
            }
        );

        expect(snapshot.evidence.rawInputExcerpt).toContain('PagerDuty webhook');
        expect(snapshot.evidence.retrievedRefs).toHaveLength(1);
        expect(snapshot.evidence.retrievedRefs[0]).toContain('[REF a1b2c3d4]');
    });
});
