import { test, expect, type Page } from "@playwright/test"
import { makeProject, mockAuth, mockProjectsList, mockRecentAnalyses, MOCK_USER } from "./mocks"

const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
})

/** A single active Gemini key is enough for the composer to leave its "no keys" state and
 *  populate a default model — see buildModelOptions in lib/models.ts. */
async function mockProviderKeys(page: Page) {
    await page.route("**/settings/provider-keys", (route) =>
        route.fulfill(json({
            success: true,
            data: [{ provider: "GEMINI", isActive: true, availableModels: [{ id: "gemini-current", label: "Gemini Current" }] }],
        }))
    )
    await page.route("**/settings/model-quota", (route) => route.fulfill(json({ success: true, data: [] })))
}

async function signIn(page: Page) {
    await page.goto("/auth/login")
    await page.locator("#email").fill(MOCK_USER.email)
    await page.locator("#password").fill("correct-horse-battery-staple")
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(page).toHaveURL(/\/projects$/)
}

/** Reaches the analysis composer via the in-app button, not `page.goto`.
 *
 *  The access token lives only in memory (see auth-context.tsx) — a real page.goto is a hard
 *  navigation that reloads the whole app from zero, and the fresh load's silent
 *  refresh-via-cookie has no real cookie to redeem in this mocked test, so it silently wipes
 *  the token before the composer ever gets a chance to submit. Clicking through, like an
 *  actual user, keeps the same in-memory session across the client-side route change.
 */
async function goToNewAnalysis(page: Page) {
    await page.getByRole("link", { name: "New analysis" }).first().click()
    await expect(page).toHaveURL(/\/analysis\/new$/)
}

test.describe("starting an analysis", () => {
    test("lets a project recover when its saved primary and fallback models are unavailable", async ({ page }) => {
        const project = makeProject({
            id: "aa10a367-d6fc-4e80-9e31-b36d9773446f",
            settings: {
                modelProvider: "openai",
                modelName: "removed-model",
                allowModelFallback: true,
                fallbackModels: [{ modelProvider: "claude", modelName: "removed-fallback" }],
            },
        })
        await mockAuth(page)
        await mockRecentAnalyses(page)
        await mockProjectsList(page, [project])
        await page.route(`**/projects/${project.id}`, route =>
            route.fulfill(json({ success: true, data: { ...project, analyses: [] } }))
        )
        await page.route("**/settings/provider-keys", route => route.fulfill(json({
            success: true,
            data: [{ provider: "GEMINI", isActive: true, availableModels: [{ id: "gemini-current", label: "Gemini Current" }] }],
        })))
        await page.route("**/settings/model-quota", route => route.fulfill(json({ success: true, data: [] })))
        await page.route("**/analyze", route => route.request().method() === "POST"
            ? route.fulfill(json({ success: false, message: "Smoke test response" }, 400))
            : route.fallback())

        await signIn(page)
        await page.getByRole("heading", { name: project.name }).click()
        await page.locator(`a[href="/analysis/new?projectId=${project.id}"]`).click()
        await page.getByPlaceholder("Describe what the system should do…").fill("Inventory workers scan stock.")
        await expect(page.getByRole("combobox", { name: "AI model" })).toContainText("Gemini Current")
        await page.getByRole("button", { name: "Analysis settings" }).click()

        const toggle = page.getByRole("checkbox", { name: "Allow automatic model fallback" })
        const start = page.getByRole("button", { name: "Start analysis" })
        await expect(toggle).toBeChecked()
        await expect(start).toBeDisabled()
        await toggle.click()
        await page.keyboard.press("Escape")
        await expect(start).toBeEnabled()
        const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/analyze"))
        await start.click()
        expect((await request).postDataJSON().settings).toMatchObject({
            modelName: "gemini-current",
            modelProvider: "google",
            allowModelFallback: false,
            fallbackModels: [],
        })
    })

    test("lets users retry a provider-key outage without misreporting a missing key", async ({ page }) => {
        await mockAuth(page)
        await mockRecentAnalyses(page)
        await mockProjectsList(page)
        await mockProviderKeys(page)
        let keyServiceAvailable = false
        await page.route("**/settings/provider-keys", route => keyServiceAvailable
            ? route.fallback()
            : route.fulfill(json({ success: false, message: "Service unavailable" }, 503))
        )
        await signIn(page)
        await goToNewAnalysis(page)
        await page.getByPlaceholder("Describe what the system should do…").fill("Inventory workers scan stock.")
        await expect(page.getByRole("alert").filter({ hasText: "Provider keys could not be loaded." })).toBeVisible()
        await expect(page.getByText("Add a free Gemini key to start writing")).toHaveCount(0)
        keyServiceAvailable = true
        await page.getByRole("button", { name: "Retry", exact: true }).click()
        await expect(page.getByRole("button", { name: "Start analysis" })).toBeEnabled()
    })

    test("a user with no key gets the free Gemini steps and can save a key without leaving the page", async ({ page }) => {
        await mockAuth(page)
        await mockRecentAnalyses(page)
        await mockProjectsList(page)
        await page.route("**/settings/model-quota", (route) => route.fulfill(json({ success: true, data: [] })))
        let saved: { provider?: string; apiKey?: string } | null = null
        await page.route("**/settings/provider-keys", (route) => {
            if (route.request().method() === "PUT") {
                saved = route.request().postDataJSON()
                return route.fulfill(json({ success: true, data: { provider: "GEMINI", isActive: true, availableModels: [{ id: "gemini-current", label: "Gemini Current" }] } }))
            }
            return route.fulfill(json({
                success: true,
                data: saved ? [{ provider: "GEMINI", isActive: true, availableModels: [{ id: "gemini-current", label: "Gemini Current" }] }] : [],
            }))
        })
        await signIn(page)
        await goToNewAnalysis(page)

        await expect(page.getByRole("heading", { name: "Add a free Gemini key to start writing" })).toBeVisible()
        await expect(page.getByRole("link", { name: /Google AI Studio/ })).toHaveAttribute("href", "https://aistudio.google.com/app/apikey")
        await page.getByLabel("Gemini API key").fill("AIzaSyE2EFreeTierKey")
        await page.getByRole("button", { name: "Save key" }).click()

        await expect(page.getByRole("heading", { name: "Add a free Gemini key to start writing" })).toHaveCount(0)
        expect(saved).toEqual({ provider: "GEMINI", apiKey: "AIzaSyE2EFreeTierKey" })
        await page.getByPlaceholder("Describe what the system should do…").fill("Patients book clinic appointments online.")
        await expect(page.getByRole("button", { name: "Start analysis" })).toBeEnabled()
    })

    test("never shows the personal key card in an organization project while the project is still loading", async ({ page }) => {
        const project = makeProject({ id: "bb20b367-d6fc-4e80-9e31-b36d9773446f", name: "Org Project" })
        await mockAuth(page)
        await mockRecentAnalyses(page)
        // Listed so the test can click through; the project itself (fetched below) names the organization.
        await mockProjectsList(page, [project])
        // The project (which names the organization) arrives well after the personal keys.
        await page.route(`**/projects/${project.id}`, async (route) => {
            await new Promise((r) => setTimeout(r, 1500))
            return route.fulfill(json({ success: true, data: { ...project, organizationId: "org-1", myRole: "OWNER", analyses: [] } }))
        })
        await page.route(/\/settings\/provider-keys(\?.*)?$/, (route) => route.fulfill(json({
            success: true,
            data: route.request().url().includes("organizationId=org-1")
                ? [{ provider: "GEMINI", isActive: true, availableModels: [{ id: "gemini-current", label: "Gemini Current" }] }]
                : [],
        })))
        await page.route(/\/settings\/model-quota(\?.*)?$/, (route) => route.fulfill(json({ success: true, data: [] })))

        await signIn(page)
        await page.evaluate(() => {
            const w = window as unknown as { __sawKeyCard?: boolean }
            new MutationObserver(() => {
                if (document.body.innerText.includes("Add a free Gemini key to start writing")) w.__sawKeyCard = true
            }).observe(document.body, { childList: true, subtree: true, characterData: true })
        })
        await page.getByRole("heading", { name: project.name }).click()
        await page.locator(`a[href="/analysis/new?projectId=${project.id}"]`).click()
        await page.getByPlaceholder("Describe what the system should do…").fill("Inventory workers scan stock.")
        await expect(page.getByRole("combobox", { name: "AI model" })).toContainText("Gemini Current")
        expect(await page.evaluate(() => (window as unknown as { __sawKeyCard?: boolean }).__sawKeyCard ?? false)).toBe(false)
        await expect(page.getByText("No usable API key for this organization yet", { exact: false })).toHaveCount(0)
    })

    test("a user with no key can open the sample document", async ({ page }) => {
        await mockAuth(page)
        await mockRecentAnalyses(page)
        await mockProjectsList(page)
        await page.route("**/settings/model-quota", (route) => route.fulfill(json({ success: true, data: [] })))
        await page.route("**/settings/provider-keys", (route) => route.fulfill(json({ success: true, data: [] })))
        let sampleRequests = 0
        await page.route("**/analyze/sample", (route) => {
            sampleRequests += 1
            return route.fulfill(json({ success: true, data: { id: "an_sample_1", created: true } }, 201))
        })
        await signIn(page)
        await goToNewAnalysis(page)

        await page.getByRole("button", { name: "Open a sample document" }).click()
        await expect(page).toHaveURL(/\/analysis\/an_sample_1$/)
        expect(sampleRequests).toBe(1)
    })

    test("submits a brief and lands on the draft review screen", async ({ page }) => {
        await mockAuth(page)
        await mockRecentAnalyses(page)
        await mockProjectsList(page, [])
        await mockProviderKeys(page)

        await signIn(page)

        const analysisId = "an_e2e_0001"
        const draftData = {
            details: {
                projectName: {
                    content: "E2E Password Reset",
                    metadata: { section_id: "1", subsection_id: "1.1", domain_type: "web", is_required: true, completion_status: "complete" },
                },
                fullDescription: {
                    content: "Users need to reset their password via an emailed link that expires after 30 minutes.",
                    metadata: { section_id: "1", subsection_id: "1.2", domain_type: "web", is_required: true, completion_status: "complete" },
                },
            },
        }
        const validationResult = {
            validation_status: "CLARIFICATION_REQUIRED",
            issues: [{
                id: "issue-1",
                severity: "warning",
                title: "Specify how reset requests are limited",
                section_id: "1.1",
                suggested_fix: "Define the per-account request limit.",
            }],
            clarification_questions: ["How many reset emails can one account request per hour?"],
        }
        let savedDraft = draftData
        let savedMetadata: Record<string, unknown> = { status: "VALIDATING", draftData, validationResult }

        await page.route("**/analyze", (route) => {
            if (route.request().method() === "POST") {
                return route.fulfill(json({
                    success: true,
                    data: { id: analysisId, projectId: "project_e2e_0001", status: "draft" }
                }))
            }
            return route.fallback()
        })
        await page.route(`**/analyze/${analysisId}/validate`, (route) => {
            const answered = savedDraft.details.fullDescription.content.endsWith("Limit requests to three emails per account per hour.")
            savedMetadata = {
                status: answered ? "VALIDATED" : "VALIDATING",
                draftData: savedDraft,
                validationResult: answered ? { validation_status: "PASS", issues: [] } : validationResult,
                recheckRequired: false,
            }
            return route.fulfill(json({
                success: true,
                data: {
                    id: analysisId,
                    status: "DRAFT",
                    metadata: savedMetadata,
                },
            }))
        })
        await page.route(`**/analyze/${analysisId}/auto-fix`, route =>
            route.fulfill(json({ fixedText: "Allow up to three reset emails per account per hour." }))
        )
        await page.route(new RegExp(`/analyze/${analysisId}(?:\\?.*)?$`), (route) => {
            if (route.request().method() === "GET") {
                return route.fulfill(json({
                    success: true,
                    data: {
                        id: analysisId,
                        status: "DRAFT",
                        isFinalized: false,
                        metadata: savedMetadata,
                    },
                }))
            }
            if (route.request().method() === "PUT") {
                savedMetadata = route.request().postDataJSON().metadata
                savedDraft = savedMetadata.draftData as typeof draftData
                return route.fulfill(json({ success: true }))
            }
            return route.fallback()
        })

        await goToNewAnalysis(page)
        await page
            .getByPlaceholder("Describe what the system should do…")
            .fill("Users need to reset their password via an emailed link that expires after 30 minutes.")
        const startButton = page.getByRole("button", { name: "Start analysis" })
        await expect(startButton).toBeEnabled()
        await startButton.click()

        await expect(page).toHaveURL(new RegExp(`/analysis/${analysisId}$`))
        await expect(page.getByText(validationResult.clarification_questions[0])).toBeVisible()
        await expect(page.getByRole("button", { name: "Generate specification" })).toBeDisabled()
        await expect(page.getByText("1.1", { exact: true })).toBeVisible()
        const brief = page.getByRole("textbox", { name: "What the system should do" })
        const originalBrief = draftData.details.fullDescription.content
        await page.getByRole("button", { name: "Suggest a fix" }).click()
        await expect(page.getByRole("status").filter({ hasText: "Allow up to three reset emails" })).toBeVisible()
        await expect(brief).toHaveValue(originalBrief)

        const editedBrief = `${originalBrief} Limit requests to three emails per account per hour.`
        await brief.fill(editedBrief)
        const saved = page.waitForRequest(r => r.method() === "PUT" && r.url().endsWith(`/analyze/${analysisId}`))
        await page.getByRole("button", { name: "Save", exact: true }).click()
        expect((await saved).postDataJSON().metadata.recheckRequired).toBe(true)
        await expect(page.getByRole("button", { name: "Generate without check" })).toBeDisabled()

        await page.getByRole("button", { name: "Run check" }).click()
        await expect(page.getByText("Ready to generate", { exact: true })).toBeVisible()
        await expect(page.getByText(validationResult.clarification_questions[0])).toHaveCount(0)
        await expect(page.getByRole("button", { name: "Generate specification" })).toBeEnabled()
    })
})
