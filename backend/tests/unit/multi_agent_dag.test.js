import { jest, describe, it, expect } from '@jest/globals';
import { generateSrsSections } from '../../src/services/pipeline/developerStage.js';

describe('Bounded-Concurrency Multi-Agent DAG Stage Execution', () => {
    it('executes feature chunks concurrently when concurrency > 1 while preserving strict deterministic feature ordering', async () => {
        let activeCalls = 0;
        let maxObservedConcurrency = 0;
        const checkpoints = [];

        const devAgent = {
            getSystemInstruction: jest.fn().mockResolvedValue('sys'),
            generateShell: jest.fn().mockResolvedValue({
                projectTitle: 'Parallel Hub',
                introduction: { productScope: 'Scope' },
                overallDescription: { productFunctions: ['F1', 'F2', 'F3', 'F4', 'F5'] }
            }),
            generateFeatures: jest.fn(async (_raw, _shell, _po, _arch, chunk) => {
                activeCalls++;
                maxObservedConcurrency = Math.max(maxObservedConcurrency, activeCalls);
                // Invert finish order deliberately (first chunk finishes slowest)
                const delayMs = chunk[0].name === 'F1' ? 35 : 5;
                await new Promise((r) => setTimeout(r, delayMs));
                activeCalls--;
                return { systemFeatures: chunk.map((c) => ({ name: `${c.name}-spec` })) };
            }),
            generateRequirements: jest.fn().mockResolvedValue({ nonFunctionalRequirements: {}, glossary: [] }),
            generateAppendices: jest.fn().mockResolvedValue({ appendices: { analysisModels: {}, tbdList: [] } })
        };

        const featureList = [{ name: 'F1' }, { name: 'F2' }, { name: 'F3' }, { name: 'F4' }, { name: 'F5' }];
        const res = await generateSrsSections({
            text: 'Parallel Hub spec',
            poOutput: { features: featureList },
            archOutput: {},
            featureList,
            devAgent,
            projectName: 'Parallel Hub',
            promptVersion: '2.1.0',
            ragContext: '',
            sleep: () => Promise.resolve(),
            emitProgress: () => {},
            cooldownMs: 0,
            concurrency: 2,
            onCheckpoint: async (state, stage) => { checkpoints.push({ stage, nextFeatureIndex: state.nextFeatureIndex }); }
        });

        expect(maxObservedConcurrency).toBe(2);
        expect(res.allFeatures.map((f) => f.name)).toEqual(['F1-spec', 'F2-spec', 'F3-spec', 'F4-spec', 'F5-spec']);
        expect(res.srsDraft.systemFeatures.map((f) => f.name)).toEqual(['F1-spec', 'F2-spec', 'F3-spec', 'F4-spec', 'F5-spec']);
        expect(checkpoints.some((c) => c.stage === 'developer_features')).toBe(true);
    });
});
