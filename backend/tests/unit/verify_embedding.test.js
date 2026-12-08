import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";

const embedTextWithMeta = jest.fn();
const getEmbeddingRouterStatus = jest.fn();

jest.unstable_mockModule("../../src/services/knowledge/embeddingService.js", () => ({
    embedTextWithMeta
}));
jest.unstable_mockModule("../../src/services/knowledge/embeddings/router.js", () => ({
    getEmbeddingRouterStatus
}));

const { verifyEmbedding } = await import("../../src/scripts/verify_embedding.js");

describe("Hybrid embedding smoke check", () => {
    let stderr;
    let stdout;
    let env;

    beforeEach(() => {
        env = { ...process.env };
        process.env.EMBEDDING_DIMENSIONS = "768";
        stderr = jest.spyOn(console, "error").mockImplementation(() => {});
        stdout = jest.spyOn(console, "log").mockImplementation(() => {});
        embedTextWithMeta.mockReset();
        getEmbeddingRouterStatus.mockReset().mockResolvedValue({ activeChain: ["cloudflare", "tei", "pg_lexical"] });
    });

    afterEach(() => {
        process.env = env;
        jest.restoreAllMocks();
    });

    it("calls embedTextWithMeta and verifies the configured dimensions", async () => {
        embedTextWithMeta.mockResolvedValue({
            vector: Array(768).fill(0.25),
            embeddingModel: "bge-base-en-v1.5",
            driverId: "cloudflare"
        });

        await expect(verifyEmbedding()).resolves.toBe(0);
        expect(embedTextWithMeta).toHaveBeenCalledWith("SRA embedding connectivity check.");
        expect(stdout).toHaveBeenCalledWith(expect.stringContaining("768 dimensions"));
    });

    it.each([
        ["wrong width", Array(767).fill(0.25)],
        ["non-finite values", Array(768).fill(Infinity)],
        ["lexical fallback (null)", null]
    ])("fails on %s", async (_label, vector) => {
        embedTextWithMeta.mockResolvedValue(vector
            ? { vector, embeddingModel: "bge-base-en-v1.5", driverId: "cloudflare" }
            : { vector: null, embeddingModel: null, driverId: null, skippedReason: "NO_DRIVERS_CONFIGURED" });

        await expect(verifyEmbedding()).resolves.toBe(1);
        expect(stderr).toHaveBeenCalledWith(expect.stringContaining("Embedding check failed"));
        expect(stdout).not.toHaveBeenCalled();
    });

    it("reports upstream failure cleanly", async () => {
        embedTextWithMeta.mockRejectedValue(new Error("router error"));

        await expect(verifyEmbedding()).resolves.toBe(1);
        expect(stderr).toHaveBeenCalledWith(expect.stringContaining("Hybrid embedding check failed"));
    });

    it("rejects a configured width that cannot be stored in the database", async () => {
        process.env.EMBEDDING_DIMENSIONS = "3072";

        await expect(verifyEmbedding()).resolves.toBe(1);
        expect(embedTextWithMeta).not.toHaveBeenCalled();
    });
});
