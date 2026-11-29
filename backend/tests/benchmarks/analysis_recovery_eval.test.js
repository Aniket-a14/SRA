import { expect, it, jest } from '@jest/globals';
import { generateSrsSections, FEATURE_CHUNK_SIZE } from '../../src/services/pipeline/developerStage.js';
import { createStageBudget, STAGE_COST_MS } from '../../src/services/pipelineBudget.js';

/**
 * Replays documents of increasing size using simulated provider timings. The pass threshold
 * is zero missing or repeated features, and no invocation exceeding 240 seconds.
 */
it.each([
    { features: 2, latency: 5000, minInvocations: 1 },
    { features: 17, latency: 28000, minInvocations: 2 },
    { features: 34, latency: 42000, minInvocations: 3 }
])('replays $features features at $latency ms per call', async ({ features, latency, minInvocations }) => {
    let now = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const featureList = Array.from({ length: features }, (_, index) => `Feature ${index + 1}`);
    const response = output => {
        now += latency;
        return output;
    };
    const devAgent = {
        getSystemInstruction: jest.fn(),
        generateShell: async () => response({ projectTitle: 'Recovery eval' }),
        generateFeatures: jest.fn(async (_text, _shell, _po, _arch, chunk) => response({ systemFeatures: chunk })),
        generateRequirements: async () => response({ glossary: [] }),
        generateAppendices: async () => response({ appendices: {} })
    };
    let checkpoint;
    let result;
    const limit = 240000;
    let invocations = 0;

    while (!result && invocations < 10) {
        const start = now;
        const budget = createStageBudget(limit);
        invocations++;
        try {
            result = await generateSrsSections({
                featureList, devAgent, sleep: async () => {}, emitProgress: () => {},
                resumeFrom: checkpoint,
                beforeSection: stage => budget.assertBudgetFor(stage, STAGE_COST_MS.model_section),
                onCheckpoint: async state => { checkpoint = JSON.parse(JSON.stringify(state)); }
            });
        } catch (error) {
            if (!error.paused) throw error;
        }
        expect(now - start).toBeLessThanOrEqual(limit);
    }

    expect(invocations).toBeGreaterThanOrEqual(minInvocations);
    expect(result?.allFeatures).toEqual(featureList);
    expect(devAgent.generateFeatures).toHaveBeenCalledTimes(Math.ceil(features / FEATURE_CHUNK_SIZE));
});
