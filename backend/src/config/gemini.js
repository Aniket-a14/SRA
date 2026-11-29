import { GoogleGenerativeAI } from "@google/generative-ai";
import dotenv from "dotenv";

dotenv.config();

let cachedKey;
let cachedClient;

function getClient() {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey && process.env.MOCK_AI !== 'true') {
        throw new Error("GEMINI_API_KEY is missing in .env");
    }
    if (!cachedClient || cachedKey !== apiKey) {
        cachedKey = apiKey;
        cachedClient = new GoogleGenerativeAI(apiKey || "");
    }
    return cachedClient;
}

export const genAI = {
    getGenerativeModel(modelParams, requestOptions) {
        return getClient().getGenerativeModel(modelParams, requestOptions);
    }
};
