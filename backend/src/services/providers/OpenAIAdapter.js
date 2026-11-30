import { getDefaultModel } from '../../config/models.js';
import { OpenAICompatibleAdapter } from './OpenAICompatibleAdapter.js';

/** OpenAI Chat Completions adapter (BYOK-only; caller must supply modelName). */
export class OpenAIAdapter extends OpenAICompatibleAdapter {
    constructor(apiKey) {
        super({
            apiKey,
            providerLabel: 'OpenAI',
            defaultModel: () => getDefaultModel('OPENAI'),
            missingKeyMessage: 'OpenAI API key is required — add one in Settings before selecting OpenAI as the provider.',
            supportsJsonSchema: true
        });
    }
}
