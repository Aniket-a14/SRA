import { analyzeText } from './aiService.js';
import { asAiSettings } from './providers/providerKeyService.js';
import { attachMermaidToDfd, normalizeDirection } from '../utils/dfdMermaid.js';
import { inspectDiagramSyntax } from '../utils/mermaidUtils.js';
import logger from '../config/logger.js';
import { FEATURE_EXPANSION_PROMPT, DFD_STRUCT_GEN_PROMPT } from '../utils/prompts.js';
import { stringifyForPrompt } from '../utils/promptCompaction.js';
import { fillTemplate } from '../utils/promptSanitizer.js';
import { OUTPUT_TOKEN_LIMITS, TEMPERATURES } from '../utils/llmGenerationConfig.js';

/**
 * Standalone (no-SRS-validation) AI helpers used by single-purpose controller endpoints.
 * Extracted from analysisController so the controllers stay thin request/response adapters.
 * Each returns the raw analyzeText result object; the controller decides how to shape the
 * HTTP response (their response shapes differ and are part of the frozen API contract).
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

/**
 * Generate a multi-level Data Flow Diagram structure (Level 0, Level 1, and optional Level 2+)
 * and deterministically compile each level to validated Mermaid 12.4 flowchart syntax.
 */
export async function generateDfdStructure(
    projectName,
    description,
    srsContent,
    settings = {},
    providerConfig,
    options = {}
) {
    // Same reasoning as expandFeatureContent: a client-supplied settings.systemPrompt must
    // never reach analyzeText, so it's discarded explicitly rather than relying on this
    // function's own systemPrompt (below) being spread later in the object literal.
    const { systemPrompt: _clientSystemPrompt, ...safeSettings } = settings;

    const requestedMaxLevel = Number.isInteger(Number(options?.maxLevel))
        ? Math.min(3, Math.max(1, Number(options.maxLevel)))
        : 1;
    const requestedDirection = options?.direction
        ? normalizeDirection(options.direction, 'LR')
        : null;
    const focusProcess = typeof options?.focusProcess === 'string'
        ? options.focusProcess.trim().slice(0, 200)
        : '';

    // Keep user-supplied strings (projectName, focusProcess) out of systemPrompt so
    // prompt-injection boundaries stay airtight; pass only fixed literals / enums into it.
    let systemPrompt = fillTemplate(
        DFD_STRUCT_GEN_PROMPT,
        '{{projectName}}',
        'the project named in the user message'
    );
    systemPrompt = systemPrompt
        .replace(/\{\{maxLevel\}\}/g, String(requestedMaxLevel))
        .replace(/\{\{direction\}\}/g, requestedDirection || 'LR');

    const userLines = [
        `Project: ${projectName}`,
        `Description: ${description}`,
        `Target Max DFD Level: Level ${requestedMaxLevel} (generate all levels from Level 0 through Level ${requestedMaxLevel})`,
        ...(requestedDirection ? [`Preferred Flowchart Direction: ${requestedDirection}`] : []),
        ...(focusProcess ? [`Focus Subsystem/Process for deeper decomposition: ${focusProcess}`] : []),
        `SRS Content Reference: ${stringifyForPrompt(srsContent || 'N/A', 12000)}`,
    ];

    const result = await analyzeText(
        userLines.join('\n'),
        {
            ...safeSettings,
            ...asAiSettings(providerConfig),
            systemPrompt,
            temperature: TEMPERATURES.architect,
            maxOutputTokens: OUTPUT_TOKEN_LIMITS.architectSection,
            zodSchema: null
        }
    );

    if (result.error) throw new Error(result.error);

    if (result.success && result.srs) {
        const compiled = attachMermaidToDfd(
            result.srs,
            requestedDirection ? { direction: requestedDirection } : {}
        );
        if (Array.isArray(compiled?.levels)) {
            for (const lvl of compiled.levels) {
                const issues = inspectDiagramSyntax(lvl.mermaidCode, 'flowchartDiagram');
                if (issues.length > 0) {
                    logger.warn({ level: lvl.level, issues }, 'Compiled DFD Mermaid reported syntax warnings');
                }
            }
        }
        result.srs = compiled;
    }
    return result;
}
