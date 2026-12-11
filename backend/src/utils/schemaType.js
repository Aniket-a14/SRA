/**
 * JSON-schema type names used by the declarative Gemini `responseSchema` descriptors
 * (utils/aiSchemas.js, formats/schemaBuilder.js, agents/ArchitectAgent.js) and read back by
 * geminiSchemaToZod. Lowercase, exactly what the retired @google/generative-ai `SchemaType`
 * enum held, so the schemas that reach the API are unchanged by the move to @google/genai
 * (whose own `Type` enum is uppercase and would have changed every descriptor).
 */
export const SchemaType = Object.freeze({
    STRING: 'string',
    NUMBER: 'number',
    INTEGER: 'integer',
    BOOLEAN: 'boolean',
    ARRAY: 'array',
    OBJECT: 'object'
});
