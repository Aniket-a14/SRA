import { expect, it, jest } from '@jest/globals';
import { generateSrsSections } from '../../src/services/pipeline/developerStage.js';
import { generateFormatDoc } from '../../src/services/pipeline/formatGenerator.js';
import { getFormat } from '../../src/formats/index.js';
import { PipelinePausedError } from '../../src/services/pipelineBudget.js';

const fixture = () => ({
    text: 'Maintenance requests and work orders',
    featureList: Array.from({ length: 17 }, (_, i) => 'Feature ' + i),
    devAgent: {
        getSystemInstruction: jest.fn(),
        generateShell: jest.fn(async () => ({ projectTitle: 'Maintenance' })),
        generateFeatures: jest.fn(async (_text, _shell, _po, _arch, features) => ({ systemFeatures: features })),
        generateRequirements: jest.fn(async () => ({ glossary: [] })),
        generateAppendices: jest.fn(async () => ({ appendices: {} })),
        generateFormatChunk: jest.fn(async (_text, { sectionIds }) =>
            Object.fromEntries(sectionIds.map(id => [id, { content: 'fixture' }])))
    },
    sleep: async () => {},
    emitProgress: jest.fn()
});

it('retains eight of nine feature chunks and appends only the remaining chunk on resume', async () => {
    const input = fixture();
    let saved;
    await expect(generateSrsSections({
        ...input,
        onCheckpoint: async state => {
            saved = JSON.parse(JSON.stringify(state));
            if (saved.nextFeatureIndex === 16) throw new PipelinePausedError('developer_features');
        }
    })).rejects.toMatchObject({ paused: true });
    expect(input.devAgent.generateFeatures).toHaveBeenCalledTimes(8);
    const resumed = fixture();
    const { srsDraft } = await generateSrsSections({ ...resumed, resumeFrom: saved });
    expect(resumed.devAgent.generateShell).not.toHaveBeenCalled();
    expect(resumed.devAgent.generateFeatures).toHaveBeenCalledTimes(1);
    expect(srsDraft.systemFeatures).toEqual(input.featureList);
});

it('retains completed format sections and passes them as context to the next group', async () => {
    const input = { ...fixture(), spec: getFormat('iso29148') };
    let saved;
    await expect(generateFormatDoc({
        ...input,
        onCheckpoint: async state => {
            saved = JSON.parse(JSON.stringify(state));
            throw new PipelinePausedError('developer_format');
        }
    })).rejects.toMatchObject({ paused: true });
    input.devAgent.generateFormatChunk.mockClear();
    const result = await generateFormatDoc({ ...input, resumeFrom: saved });
    expect(input.devAgent.generateFormatChunk.mock.calls[0][1].priorSections).toEqual(saved.doc);
    expect(Object.keys(result)).toEqual(expect.arrayContaining(Object.keys(saved.doc)));
});
