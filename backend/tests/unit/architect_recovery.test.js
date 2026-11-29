import { expect, it, jest } from '@jest/globals';

jest.unstable_mockModule('../../src/utils/prompts.js', () => ({
    constructMasterPrompt: async () => 'architect system prompt'
}));

const { ArchitectAgent } = await import('../../src/agents/ArchitectAgent.js');

it('reuses saved components and entities when resuming the architecture stage', async () => {
    const agent = new ArchitectAgent();
    agent.analyzeSystemComponents = jest.fn(async () => ({ systemComponents: ['Maintenance intake'] }));
    agent.modelEntities = jest.fn(async () => ({ entities: ['Work order'] }));
    agent.identifyPrinciples = jest.fn(async () => ({ principles: ['Audit assignment changes'] }));
    let checkpoint;
    await expect(agent.designSystem({}, {
        onCheckpoint: (state, stage) => {
            checkpoint = JSON.parse(JSON.stringify(state));
            if (stage === 'architect_data') throw new Error('invocation ended');
        }
    })).rejects.toThrow('invocation ended');

    expect(await agent.designSystem({}, { resumeFrom: checkpoint })).toEqual({
        systemComponents: ['Maintenance intake'],
        entities: ['Work order'],
        principles: ['Audit assignment changes']
    });
    expect(agent.analyzeSystemComponents).toHaveBeenCalledTimes(1);
    expect(agent.modelEntities).toHaveBeenCalledTimes(1);
    expect(agent.identifyPrinciples).toHaveBeenCalledTimes(1);
});
