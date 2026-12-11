import { expect, test } from "@playwright/test"
import { MOCK_USER, mockAuth, mockProjectsList, mockRecentAnalyses } from "./mocks"

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) })

/**
 * Someone signing in for the first time has no AI key. The landing page has to say so and let them
 * add one right there, and Settings has to be reachable without opening the profile menu.
 */
test.describe("first sign-in with no AI key", () => {
    test("the landing page offers the key box, the sidebar points at it, and saving clears both", async ({ page }) => {
        let keys: unknown[] = []
        await mockAuth(page)
        await mockProjectsList(page, [])
        await mockRecentAnalyses(page, [])
        await page.route("**/settings/provider-keys", (route) => {
            if (route.request().resourceType() === "document") return route.fallback()
            if (route.request().method() === "PUT") {
                keys = [{ id: "k1", provider: "GEMINI", maskedKey: "AIza…abcd", isActive: true, availableModels: [] }]
                return route.fulfill(json({ success: true, data: keys }))
            }
            return route.fulfill(json({ success: true, data: keys }))
        })

        await page.goto("/auth/login")
        await page.locator("#email").fill(MOCK_USER.email)
        await page.locator("#password").fill("correct-horse-battery-staple")
        await page.getByRole("button", { name: "Sign in", exact: true }).click()
        await expect(page).toHaveURL(/\/projects$/)

        // The landing page itself says what to do, with the paste box in place.
        const card = page.getByTestId("first-run-key-card")
        await expect(card.getByText("Add a free Gemini key to start writing")).toBeVisible()
        await expect(card.getByLabel("Gemini API key")).toBeVisible()

        // Settings and the keys page are in the sidebar, flagged while there is no key.
        const keysLink = page.getByRole("link", { name: /AI keys/ })
        await expect(keysLink).toContainText("Add one")
        await expect(page.getByRole("link", { name: "Settings", exact: true }).first()).toHaveAttribute("href", "/settings")

        // Saving from the landing page clears the card and the flag.
        await card.getByLabel("Gemini API key").fill("AIzaSyExampleKeyForTheBrowserTest0000000")
        await card.getByRole("button", { name: "Save key" }).click()
        await expect(page.getByTestId("first-run-key-card")).toHaveCount(0)
        await expect(keysLink).not.toContainText("Add one")
    })

    test("AI keys opens Settings with AI providers as the first section", async ({ page }) => {
        await mockAuth(page)
        await mockProjectsList(page, [])
        await mockRecentAnalyses(page, [])
        await page.route("**/settings/provider-keys", (route) =>
            route.request().resourceType() === "document" ? route.fallback() : route.fulfill(json({ success: true, data: [] })))
        await page.route("**/api/auth/refresh", (route) => route.fulfill(json({ message: "No active session" }, 401)))

        await page.goto("/auth/login")
        await page.locator("#email").fill(MOCK_USER.email)
        await page.locator("#password").fill("correct-horse-battery-staple")
        await page.getByRole("button", { name: "Sign in", exact: true }).click()
        await expect(page).toHaveURL(/\/projects$/)

        await page.getByRole("link", { name: /AI keys/ }).click()
        await expect(page).toHaveURL(/\/settings#ai-providers$/)
        const providers = page.getByRole("heading", { level: 2, name: "AI providers" })
        const security = page.getByRole("heading", { level: 2, name: "Account security" })
        await expect(providers).toBeVisible()
        await expect(security).toBeVisible()
        const [a, b] = [await providers.boundingBox(), await security.boundingBox()]
        expect(a!.y).toBeLessThan(b!.y)
    })
})
