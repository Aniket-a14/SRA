import { pathToFileURL } from "node:url";
import dotenv from "dotenv";
import { getEmbeddingDimensions } from "../config/models.js";
import { embedTextWithMeta } from "../services/knowledge/embeddingService.js";
import { getEmbeddingRouterStatus } from "../services/knowledge/embeddings/router.js";

export async function verifyEmbedding() {
    try {
        const dimensions = getEmbeddingDimensions();
        const status = await getEmbeddingRouterStatus();
        const result = await embedTextWithMeta("SRA embedding connectivity check.");
        if (!result?.vector || !Array.isArray(result.vector) || result.vector.length !== dimensions || !result.vector.every(Number.isFinite)) {
            console.error(`Embedding check failed (lexical fallback or invalid width). Active drivers: ${JSON.stringify(status.activeChain)}`);
            return 1;
        }

        console.log(`Hybrid embedding verified via ${result.driverId || 'unknown'} (${result.embeddingModel}, ${dimensions} dimensions).`);
        return 0;
    } catch (error) {
        console.error(`Hybrid embedding check failed: ${error.message}`);
        return 1;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    dotenv.config({ quiet: true });
    try {
        process.exitCode = await verifyEmbedding();
    } finally {
        const [{ getRedisClient }, { default: prisma }] = await Promise.all([
            import("../config/redis.js"),
            import("../config/prisma.js")
        ]);
        await Promise.allSettled([
            getRedisClient()?.quit?.(),
            prisma?.$disconnect?.()
        ]);
    }
}
