import { expect, test, type Page } from "@playwright/test"
import { MOCK_USER, mockBackend, modelKey, quotaRow } from "./mock-backend"

/**
 * What a person with no AI key sees on the DEPLOYED site, in a real browser. Run it after a deploy:
 *
 *   SMOKE_URL=https://sra-xi.vercel.app pnpm --filter frontend run test:live
 *
 * The backend is mocked (see mock-backend.ts), so this proves the frontend that shipped, not the
 * backend behind it. The same flows are covered against a local build in tests/e2e/first-run.spec.ts.
 */

const KEY_PAGES: Record<string, string> = {
    Gemini: "https://aistudio.google.com/app/apikey",
    OpenAI: "https://platform.openai.com/api-keys",
    Claude: "https://console.anthropic.com/settings/keys",
    Grok: "https://console.x.ai",
    Groq: "https://console.groq.com/keys",
}

async function signIn(page: Page) {
    await page.goto("/auth/login")
    // The form is server-rendered before it can handle a submit; wait for the page to settle.
    await page.waitForLoadState("networkidle")
    await page.locator("#email").fill(MOCK_USER.email)
    await page.locator("#password").fill("correct-horse-battery-staple")
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(page).toHaveURL(/\/projects$/, { timeout: 30_000 })
}

test.describe("first sign-in with no AI key, on the deployed site", () => {
    test("the landing page offers every provider and saving clears the prompts", async ({ page }) => {
        const backend = await mockBackend(page)
        await signIn(page)

        const card = page.getByTestId("first-run-key-card")
        await expect(card.getByRole("heading", { name: "Add an AI key to start writing" })).toBeVisible()

        const pills = await card.getByRole("radio").allTextContents()
        expect(pills.map((t) => t.replace(/free tier/i, "").trim())).toEqual(["Gemini", "OpenAI", "Claude", "Grok", "Groq"])
        await expect(card.getByRole("radio", { name: /Gemini/ })).toHaveAttribute("aria-checked", "true")

        const aiKeys = page.getByRole("link", { name: /AI keys/ })
        await expect(aiKeys).toContainText("Add one")
        await expect(page.getByRole("link", { name: "Settings", exact: true }).first()).toBeVisible()

        for (const [name, url] of Object.entries(KEY_PAGES)) {
            await card.getByRole("radio", { name: new RegExp(name) }).click()
            await expect(card.locator(`a[href="${url}"]`)).toBeVisible()
        }

        // Keys are not interchangeable, so a half-typed one must not follow a change of provider.
        await card.getByRole("radio", { name: /Gemini/ }).click()
        await card.getByLabel("Gemini API key").fill("AIzaPartialKey")
        await card.getByRole("radio", { name: /Claude/ }).click()
        await expect(card.getByLabel("Claude API key")).toHaveValue("")

        await card.getByRole("radio", { name: /OpenAI/ }).click()
        await card.getByLabel("OpenAI API key").fill("sk-live-check-not-a-real-key")
        await card.getByRole("button", { name: "Save key" }).click()

        await expect(page.getByTestId("first-run-key-card")).toHaveCount(0)
        await expect(aiKeys).not.toContainText("Add one")
        expect(backend.puts).toEqual([{ provider: "OPENAI", apiKey: "sk-live-check-not-a-real-key" }])
    })

    test("AI keys opens Settings with AI providers first and the guided card above the key list", async ({ page }) => {
        await mockBackend(page)
        await signIn(page)

        await page.getByRole("link", { name: /AI keys/ }).click()
        await expect(page).toHaveURL(/\/settings#ai-providers$/)

        const providers = page.getByRole("heading", { level: 2, name: "AI providers" })
        const security = page.getByRole("heading", { level: 2, name: "Account security" })
        await expect(providers).toBeVisible()
        await expect(security).toBeVisible()
        expect((await providers.boundingBox())!.y).toBeLessThan((await security.boundingBox())!.y)

        const guide = page.getByRole("heading", { name: "Add an AI key to start writing" })
        await expect(guide).toBeVisible()
        const addKey = page.getByRole("button", { name: /Add key/ }).first()
        await expect(addKey).toBeVisible()
        expect((await guide.boundingBox())!.y).toBeLessThan((await addKey.boundingBox())!.y)
    })
})

test.describe("an account that already has a key, on the deployed site", () => {
    test("no prompts, and the model list shows only models that are out of quota", async ({ page }) => {
        const backend = await mockBackend(page, {
            keys: [modelKey("GEMINI", [
                { id: "gem-a", label: "Gemini A" },
                { id: "gem-b", label: "Gemini B" },
                { id: "gem-c", label: "Gemini C" },
            ])],
            quota: [
                quotaRow("gem-a"),
                quotaRow("gem-b", { source: "COUNTED", requestsRemaining: null, requestsUsed: 3 }),
                quotaRow("gem-c", { requestsRemaining: 0, requestsUsed: 20, isExhausted: true }),
            ],
        })
        await signIn(page)
        await expect(page.getByRole("link", { name: /AI keys/ })).not.toContainText("Add one")
        await expect(page.getByTestId("first-run-key-card")).toHaveCount(0)

        // Client-side navigation: a hard load would drop the in-memory session.
        await page.getByRole("link", { name: "New analysis" }).first().click()
        await expect(page).toHaveURL(/\/analysis\/new/)
        const picker = page.getByRole("combobox").first()
        await expect(picker).toContainText("Gemini A")
        await expect(picker).toBeEnabled()
        await picker.click()

        const list = page.getByRole("listbox")
        await expect(list).toContainText("Gemini B")
        await expect(list).toContainText("No quota left")
        await expect(list).not.toContainText(/requests left|of 20 left|used today/i)
        await expect(list.getByRole("option", { name: /Gemini C/ })).toHaveAttribute("aria-disabled", "true")
        expect(backend.puts).toEqual([])
    })
})

test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 800 } })

    test("the key card fits, and the menu closes after choosing AI keys", async ({ page }) => {
        await mockBackend(page)
        await signIn(page)

        const card = page.getByTestId("first-run-key-card")
        await expect(card).toBeVisible()
        const box = (await card.boundingBox())!
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(390)
        // The card was cut down to fit a phone screen; a long card here means clutter crept back.
        expect(box.height).toBeLessThan(420)

        await page.getByRole("button", { name: /menu|navigation|toggle/i }).first().click()
        await page.getByRole("link", { name: /AI keys/ }).click()
        await expect(page).toHaveURL(/\/settings/)
        await expect(page.getByRole("dialog")).toHaveCount(0)
    })
})
