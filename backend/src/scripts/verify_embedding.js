import { pathToFileURL } from "node:url";
import dotenv from "dotenv";
import { getEmbeddingDimensions, getEmbeddingModel } from "../config/models.js";

export async function verifyEmbedding() {
    try {
        const modelName = getEmbeddingModel();
        const dimensions = getEmbeddingDimensions();
        const { genAI } = await import("../config/gemini.js");
        const model = genAI.getGenerativeModel({ model: modelName }, { signal: AbortSignal.timeout(15_000) });
        const result = await model.embedContent({
            content: { parts: [{ text: "SRA embedding connectivity check." }] },
            outputDimensionality: dimensions,
        });
        const values = result.embedding?.values;
        if (!Array.isArray(values) || values.length !== dimensions || !values.every(Number.isFinite)) {
            console.error(`Gemini returned an invalid embedding. Expected ${dimensions} finite values.`);
            return 1;
        }

        console.log(`Gemini embedding verified (${modelName}, ${dimensions} dimensions).`);
        return 0;
    } catch (error) {
        const status = Number.isInteger(error?.status) ? ` (HTTP ${error.status})` : "";
        console.error(`Gemini embedding check failed${status}. Verify the key, model, and dimensions.`);
        return 1;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    dotenv.config({ quiet: true });
    process.exitCode = await verifyEmbedding();
}
