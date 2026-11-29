import { BaseAgent } from '../../agents/BaseAgent.js';
import { OUTPUT_TOKEN_LIMITS, TEMPERATURES } from '../../utils/llmGenerationConfig.js';
import { stringifyForPrompt } from '../../utils/promptCompaction.js';

/**
 * RAG Evaluation Service (Simplified RAGAS)
 * Evaluates the quality of generated requirements based on retrieved context.
 */

export class EvalService extends BaseAgent {
    /**
     * @param {{ provider?: string, apiKey?: string, modelName?: string }} [providerConfig] -
     *   the run's resolved user key. This is a real LLM call, so it is funded by the user
     *   like every other one; without a key it runs only under MOCK_AI.
     */
    constructor(providerConfig = {}) {
        super("QA Judge", providerConfig);
    }

    async evaluateRAG(query, context, response, { required = false } = {}) {
        const isGreenfield = !context || (Array.isArray(context) && context.length === 0);
        const effectiveContext = isGreenfield
            ? `[USER_ORIGINAL_SPECIFICATION_BRIEF]\n${typeof query === 'string' ? query : stringifyForPrompt(query)}`
            : (typeof context === 'string' ? context : stringifyForPrompt(context));

        const prompt = `
<role>
You are an expert Quality Assurance Judge for RAG (Retrieval-Augmented Generation) systems.
Your goal is to evaluate the quality of a generated response based on the provided context.
</role>

<task>
Analyze the provided context and the generated response. Evaluate the response against key RAG metrics (Faithfulness, Context Precision, Answer Relevancy) and assign a score from 0 to 100 for each.
${isGreenfield ? "NOTE: This is a greenfield project without prior database chunks. Faithfulness measures adherence to the user's initial specification brief." : ""}
</task>

<constraints>
[METRICS (Score 0 to 100)]
1. Faithfulness: Is the response factually grounded ONLY in the retrieved context/user brief? (100 = Highly Faithful, 0 = Hallucinated)
2. Context Precision: How much of the retrieved context/brief was relevant to the user's intent? (100 = Highly Precise, 0 = Noise)
3. Answer Relevancy: Does the response directly and exhaustively address the user's core request? (100 = Highly Relevant, 0 = Off-topic)
</constraints>

<output_format>
Return ONLY a valid JSON object matching this schema. No markdown wrappers.
{
  "faithfulness": 0,
  "contextPrecision": 0,
  "answerRelevancy": 0,
  "reasoning": "Brief explanation for the scores."
}
</output_format>

<input>
Context:
${effectiveContext}

Generated Response:
${typeof response === 'string' ? response : stringifyForPrompt(response)}
</input>
`;

        try {
            const result = await this.callLLM(prompt, TEMPERATURES.evaluator, true, null, 3, 5000, {
                maxOutputTokens: OUTPUT_TOKEN_LIMITS.smallJson
            });
            return result;
        } catch (error) {
            if (required || error.invocationDeadline) throw error;
            console.error("Evaluation Error:", error);
            return {
                faithfulness: 0.0,
                contextPrecision: 0.0,
                answerRelevancy: 0.0,
                reasoning: "Evaluation failed."
            };
        }
    }
}

/**
 * Keyless singleton kept only for the manual benchmark scripts. Production callers must
 * construct their own `new EvalService(providerConfig)` so the call is funded by the user.
 */
export const evalService = new EvalService();
