import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockResolveProviderKey = jest.fn();
const mockListProviderKeys = jest.fn();
const mockGenerate = jest.fn();
const mockGetAdapter = jest.fn(() => ({ generateContent: mockGenerate }));

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderKey: mockResolveProviderKey,
    listProviderKeys: mockListProviderKeys
}));
jest.unstable_mockModule('../../src/services/providers/index.js', () => ({
    getAdapter: mockGetAdapter,
    DEFAULT_MODELS: { GEMINI: 'default-model' },
    normalizeProvider: (p) => String(p || 'GEMINI').toUpperCase()
}));

const { detectPersonNames } = await import('../../src/services/knowledge/personalData.js');

describe('detectPersonNames', () => {
    const RULES_ONLY = { names: [], method: 'rules_only' };
    const ask = (text) => detectPersonNames(text, { userId: 'u1', organizationId: 'org', provider: 'GEMINI', modelName: 'm' });
    const prevMock = process.env.MOCK_AI;

    beforeEach(() => {
        process.env.MOCK_AI = 'false';
        mockResolveProviderKey.mockResolvedValue({ provider: 'GEMINI', apiKey: 'k', modelName: 'm' });
        mockGenerate.mockResolvedValue('{"names":["Zanele Dube"]}');
        mockListProviderKeys.mockReset().mockResolvedValue([]);
    });
    afterEach(() => { process.env.MOCK_AI = prevMock; });

    it('uses the caller\'s own key under the organization\'s rules and keeps only names in the text', async () => {
        mockGenerate.mockResolvedValue('```json\n{"names":["Zanele Dube","Invented Person"]}\n```');
        // A name that cannot be found may be one written differently, so the text is not called checked.
        expect(await ask('Zanele Dube approves the count.')).toEqual({ names: ['Zanele Dube'], method: 'partial' });
        expect(mockResolveProviderKey).toHaveBeenCalledWith('u1', 'GEMINI', 'm', { organizationId: 'org' });
    });

    it('matches a name the model wrote in another case', async () => {
        expect(await ask('ZANELE DUBE approves.')).toEqual({ names: ['Zanele Dube'], method: 'ai' });
    });

    it('does not call the text checked when it could not act on a name it was given', async () => {
        mockGenerate.mockResolvedValue('{"names":["L"]}');
        expect(await ask('L approves.')).toEqual({ names: [], method: 'partial' });
    });

    it('acts on a two letter name', async () => {
        mockGenerate.mockResolvedValue('{"names":["Li"]}');
        expect(await ask('Li approves.')).toEqual({ names: ['Li'], method: 'ai' });
    });

    it.each([
        ['a curly apostrophe', 'Sean O\u2019Brien approves.', "Sean O'Brien"],
        ['a line break', 'Ask Sean\nBrien today.', 'Sean Brien'],
    ])('finds a name in text written with %s', async (_, text, name) => {
        mockGenerate.mockResolvedValue(JSON.stringify({ names: [name] }));
        expect(await ask(text)).toEqual({ names: [name], method: 'ai' });
    });

    it('lets each piece overlap the next so a name on the cut is read whole', async () => {
        mockGenerate.mockResolvedValue('{"names":[]}');
        await ask(`${'x '.repeat(11997)}Zanele Dube ${'y '.repeat(500)}`);
        expect(mockGenerate.mock.calls.some(([call]) => call.prompt.includes('Zanele Dube'))).toBe(true);
    });

    it('uses another of the caller\'s keys when the document names a provider they have none for', async () => {
        mockResolveProviderKey
            .mockRejectedValueOnce(new Error('No GEMINI API key configured'))
            .mockResolvedValueOnce({ provider: 'OPENAI', apiKey: 'o', modelName: 'gpt-x' });
        mockListProviderKeys.mockResolvedValue([
            { provider: 'CLAUDE', isActive: false, availableModels: [{ id: 'c' }] },
            { provider: 'OPENAI', isActive: true, availableModels: [{ id: 'gpt-x' }] }
        ]);
        expect((await ask('Zanele Dube approves.')).method).toBe('ai');
        expect(mockResolveProviderKey).toHaveBeenLastCalledWith('u1', 'OPENAI', 'gpt-x', { organizationId: 'org' });
        expect(mockListProviderKeys).toHaveBeenCalledWith('u1', { organizationId: 'org' });
    });

    it('leaves a reasoning model room to finish its list', async () => {
        await ask('Zanele Dube approves.');
        expect(mockGenerate.mock.calls[0][0].maxOutputTokens).toBeGreaterThanOrEqual(8192);
    });

    describe('which model it asks', () => {
        const names = ['GEMINI_UTILITY_MODEL_NAME', 'GEMINI_MODEL_NAME'];
        let saved;
        beforeEach(() => { saved = names.map((n) => process.env[n]); });
        afterEach(() => names.forEach((n, i) => {
            if (saved[i] === undefined) delete process.env[n];
            else process.env[n] = saved[i];
        }));
        const asked = async () => {
            await ask('Zanele Dube approves.');
            return mockGenerate.mock.calls.at(-1)[0].modelName;
        };

        it('uses the Gemini utility model, not the document\'s large one', async () => {
            process.env.GEMINI_UTILITY_MODEL_NAME = 'utility-model';
            expect(await asked()).toBe('utility-model');
        });

        it('keeps the caller\'s model on other providers, which have no server default', async () => {
            process.env.GEMINI_UTILITY_MODEL_NAME = 'utility-model';
            mockResolveProviderKey.mockResolvedValue({ provider: 'OPENAI', apiKey: 'o', modelName: 'gpt-x' });
            expect(await asked()).toBe('gpt-x');
        });

        it('falls back to the caller\'s model when the server has no Gemini model configured', async () => {
            names.forEach((n) => delete process.env[n]);
            expect(await asked()).toBe('m');
        });
    });

    it('sends no contact details to the model', async () => {
        await ask('Zanele Dube, zanele@acme.io, +91 98765 43210.');
        const { prompt } = mockGenerate.mock.calls[0][0];
        expect(prompt).not.toContain('zanele@acme.io');
        expect(prompt).not.toContain('98765 43210');
    });

    it('splits a long document into at most four calls', async () => {
        mockGenerate.mockResolvedValue('{"names":[]}');
        const out = await ask('x'.repeat(200000));
        expect(mockGenerate).toHaveBeenCalledTimes(4);
        // The model saw only the start, so the caller must not treat the whole text as checked.
        expect(out.method).toBe('partial');
    });

    it('reports a full check when the text just fits', async () => {
        mockGenerate.mockResolvedValue('{"names":[]}');
        expect((await ask('x'.repeat(95400))).method).toBe('ai');
        expect(mockGenerate).toHaveBeenCalledTimes(4);
    });

    it.each([
        ['there is no key', () => mockResolveProviderKey.mockRejectedValue(new Error('No GEMINI API key configured'))],
        ['the provider fails', () => mockGenerate.mockRejectedValue(new Error('429'))],
        ['the reply is not JSON', () => mockGenerate.mockResolvedValue('Sure! Here are the names')],
        ['the reply is a bare list', () => mockGenerate.mockResolvedValue('["Zanele Dube"]')],
        ['the reply uses another key', () => mockGenerate.mockResolvedValue('{"people":["Zanele Dube"]}')],
        ['the names are objects', () => mockGenerate.mockResolvedValue('{"names":[{"name":"Zanele Dube"}]}')],
        ['the names are one string', () => mockGenerate.mockResolvedValue('{"names":"Zanele Dube"}')],
        ['the reply is empty', () => mockGenerate.mockResolvedValue('{}')],
    ])('falls back to rules when %s', async (_, arrange) => {
        arrange();
        expect(await ask('Zanele Dube approves.')).toEqual(RULES_ONLY);
    });

    it('gives up after twenty seconds so finalize is not held', async () => {
        jest.useFakeTimers();
        try {
            mockGenerate.mockReturnValue(new Promise(() => {}));
            const pending = ask('Zanele Dube approves.');
            await jest.advanceTimersByTimeAsync(20001);
            expect(await pending).toEqual(RULES_ONLY);
        } finally {
            jest.useRealTimers();
        }
    });

    it('makes no call under MOCK_AI or for empty text', async () => {
        expect(await ask('')).toEqual(RULES_ONLY);
        process.env.MOCK_AI = 'true';
        expect(await ask('Zanele Dube')).toEqual(RULES_ONLY);
        expect(mockGenerate).not.toHaveBeenCalled();
    });
});
