import { defineConfig, devices } from "@playwright/test"

/**
 * Checks a DEPLOYED frontend in a real browser. Separate from playwright.config.ts on purpose:
 * that one starts its own dev server and runs on every change, this one points at a URL you give
 * it and runs when you want to know what users actually get.
 *
 *   SMOKE_URL=https://sra-xi.vercel.app pnpm --filter frontend run test:live
 *
 * The backend is never touched. tests/live/mock-backend.ts answers every API call in the browser,
 * so nothing is written to production and no account is created.
 */
const baseURL = process.env.SMOKE_URL?.replace(/\/$/, "")
if (!baseURL) {
    throw new Error("Set SMOKE_URL to the deployed frontend, for example SMOKE_URL=https://sra-xi.vercel.app")
}

export default defineConfig({
    testDir: "./tests/live",
    fullyParallel: false,
    workers: 1,
    retries: 1,
    reporter: [["list"]],
    use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
})
