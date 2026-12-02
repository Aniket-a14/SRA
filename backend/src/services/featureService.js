import { analyzeText } from './aiService.js';
import { asAiSettings } from './providers/providerKeyService.js';
import { FEATURE_EXPANSION_PROMPT } from '../utils/prompts.js';
import { OUTPUT_TOKEN_LIMITS, TEMPERATURES } from '../utils/llmGenerationConfig.js';

/**
 * Standalone (no-SRS-validation) AI helpers used by single-purpose controller endpoints.
 * Extracted from analysisController so the controllers stay thin request/response adapters.
 */

/**
 * Expand a single feature idea into structured detail. Uses a task-specific system prompt and
 * intentionally skips SRS Zod validation (zodSchema: null).
 */
export async function expandFeatureContent(name, prompt, settings = {}, providerConfig) {
    // `settings` arrives from the request body. analyzeText treats a `systemPrompt` key as a
    // verbatim override of the system role — no sanitization applied — so a client-supplied
    // one must never reach it. Discarded explicitly rather than relying on this endpoint's own
    // `systemPrompt` (below) simply being spread later in the object literal: that ordering is
    // correct today but is a property a future edit could silently invert.
    const { systemPrompt: _clientSystemPrompt, ...safeSettings } = settings;

    const systemPrompt = FEATURE_EXPANSION_PROMPT
        .replace('{{name}}', 'Provided in user input')
        .replace('{{prompt}}', 'Provided in user input');

    const result = await analyzeText(`Feature Name: ${name}\nDescription/Prompt: ${prompt}`, {
        ...safeSettings,
        // providerConfig was accepted and then never applied, so this endpoint ran on
        // whatever the request happened to carry rather than on the user's own stored key —
        // a BYOK bypass. It is spread after `settings` so the resolved credential wins.
        ...asAiSettings(providerConfig),
        systemPrompt,
        temperature: TEMPERATURES.developer,
        maxOutputTokens: OUTPUT_TOKEN_LIMITS.mediumJson,
        zodSchema: null
    });

    if (result.error) throw new Error(result.error);
    return result;
}
