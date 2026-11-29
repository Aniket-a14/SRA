import { getDefaultModel } from '../../config/models.js';
import { OpenAICompatibleAdapter } from './OpenAICompatibleAdapter.js';

export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

/** Groq adapter using Groq's OpenAI-compatible Chat Completions endpoint. */
export class GroqAdapter extends OpenAICompatibleAdapter {
    constructor(apiKey) {
        super({
            apiKey,
            baseURL: GROQ_BASE_URL,
            providerLabel: 'Groq',
            defaultModel: () => getDefaultModel('GROQ'),
            missingKeyMessage: 'Groq API key is required — add one in Settings before selecting Groq as the provider.'
        });
    }
}
