import { getDefaultModel } from '../../config/models.js';
import { OpenAICompatibleAdapter } from './OpenAICompatibleAdapter.js';

export const XAI_BASE_URL = 'https://api.x.ai/v1';

/** xAI Grok adapter using xAI's OpenAI-compatible Chat Completions endpoint. */
export class GrokAdapter extends OpenAICompatibleAdapter {
    constructor(apiKey) {
        super({
            apiKey,
            baseURL: XAI_BASE_URL,
            providerLabel: 'Grok',
            defaultModel: () => getDefaultModel('GROK'),
            missingKeyMessage: 'Grok API key is required — add one in Settings before selecting Grok as the provider.'
        });
    }
}
