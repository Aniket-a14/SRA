import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";

const embedContent = jest.fn();
const getGenerativeModel = jest.fn(() => ({ embedContent }));
jest.unstable_mockModule("../../src/config/gemini.js", () => ({ genAI: { getGenerativeModel } }));
const { verifyEmbedding } = await import("../../src/scripts/verify_embedding.js");

describe("Gemini embedding smoke check", () => {
    let stderr;
    let stdout;
    let env;

    beforeEach(() => {
        env = { ...process.env };
        process.env.GEMINI_EMBEDDING_MODEL = "gemini-test";
        process.env.GEMINI_EMBEDDING_DIMENSIONS = "768";
        stderr = jest.spyOn(console, "error").mockImplementation(() => {});
        stdout = jest.spyOn(console, "log").mockImplementation(() => {});
        embedContent.mockReset();
        getGenerativeModel.mockClear();
    });

    afterEach(() => {
        process.env = env;
        jest.restoreAllMocks();
    });

    it("calls the configured Gemini model directly with the requested dimensions", async () => {
        embedContent.mockResolvedValue({ embedding: { values: Array(768).fill(0.25) } });

        await expect(verifyEmbedding()).resolves.toBe(0);
        expect(getGenerativeModel).toHaveBeenCalledWith({ model: "gemini-test" }, { signal: expect.any(AbortSignal) });
        expect(embedContent).toHaveBeenCalledWith(expect.objectContaining({ outputDimensionality: 768 }));
        expect(stdout).toHaveBeenCalledWith(expect.stringContaining("768 dimensions"));
    });

    it.each([
        ["wrong width", Array(767).fill(0.25)],
        ["non-finite values", Array(768).fill(Infinity)],
    ])("fails on %s", async (_label, values) => {
        embedContent.mockResolvedValue({ embedding: { values } });

        await expect(verifyEmbedding()).resolves.toBe(1);
        expect(stderr).toHaveBeenCalledWith(expect.stringContaining("invalid embedding"));
        expect(stdout).not.toHaveBeenCalled();
    });

    it("reports upstream failure without printing provider error details", async () => {
        embedContent.mockRejectedValue(Object.assign(new Error("sensitive provider details"), { status: 403 }));

        await expect(verifyEmbedding()).resolves.toBe(1);
        expect(stderr).toHaveBeenCalledWith(expect.stringContaining("HTTP 403"));
        expect(stderr.mock.calls.flat().join(" ")).not.toContain("sensitive provider details");
    });

    it("rejects a configured width that cannot be stored in the database", async () => {
        process.env.GEMINI_EMBEDDING_DIMENSIONS = "3072";

        await expect(verifyEmbedding()).resolves.toBe(1);
        expect(getGenerativeModel).not.toHaveBeenCalled();
        expect(embedContent).not.toHaveBeenCalled();
    });
});
