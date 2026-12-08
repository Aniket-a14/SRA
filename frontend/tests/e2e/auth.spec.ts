import { test, expect } from "@playwright/test"
import { mockAuth, mockProjectsList, MOCK_USER } from "./mocks"

test.describe("authentication", () => {
    test("logs in and lands on the projects list", async ({ page }) => {
        await mockAuth(page)
        await mockProjectsList(page, [])

        await page.goto("/auth/login")
        await page.locator("#email").fill(MOCK_USER.email)
        await page.locator("#password").fill("correct-horse-battery-staple")
        await page.getByRole("button", { name: "Sign in", exact: true }).click()

        await expect(page).toHaveURL(/\/projects$/)
    })

    test("signs up and lands on the projects list", async ({ page }) => {
        await mockAuth(page)
        await mockProjectsList(page, [])

        await page.goto("/auth/signup")
        await page.locator("#fullname").fill(MOCK_USER.name)
        await page.locator("#email").fill(MOCK_USER.email)
        await page.locator("#password").fill("correct-horse-battery-staple")
        await page.getByRole("button", { name: "Sign up", exact: true }).click()

        await expect(page).toHaveURL(/\/projects$/)
    })

    test("shows an error toast on invalid credentials without navigating", async ({ page }) => {
        await mockAuth(page)
        await page.route("**/api/auth/login", (route) =>
            route.fulfill({
                status: 401,
                contentType: "application/json",
                // The login page's catch reads `data.error`, not `data.message` — unlike
                // every other auth endpoint mocked in this suite.
                body: JSON.stringify({ error: "Invalid email or password" }),
            })
        )

        await page.goto("/auth/login")
        await page.locator("#email").fill(MOCK_USER.email)
        await page.locator("#password").fill("wrong-password")
        await page.getByRole("button", { name: "Sign in", exact: true }).click()

        await expect(page.getByText("Invalid email or password")).toBeVisible()
        await expect(page).toHaveURL(/\/auth\/login$/)
    })

    test("supports separate Organization Sign In and Register Organization on /auth/login", async ({ page }) => {
        await mockAuth(page)
        await page.route("**/api/v1/organizations", (route) =>
            route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({ success: true, data: { organizations: [{ id: "org-1", name: "BioTech QA", slug: "biotech-qa", myRole: "OWNER" }] } }),
            })
        )
        await page.route("**/api/v1/organizations/biotech-qa", (route) =>
            route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    success: true,
                    data: {
                        id: "org-1",
                        name: "BioTech QA",
                        slug: "biotech-qa",
                        myRole: "OWNER",
                        capabilities: {},
                        policies: { embeddings: { mode: "lexical_only", provisioningStatus: "PENDING_DEDICATED_TEI" } },
                        members: [],
                        teams: [],
                        projects: [],
                        templates: [],
                        suites: [],
                    },
                }),
            })
        )
        await page.route("**/api/auth/signup-organization", (route) =>
            route.fulfill({
                status: 201,
                contentType: "application/json",
                body: JSON.stringify({
                    user: MOCK_USER,
                    token: "org-jwt-1",
                    organization: { id: "org-1", name: "BioTech QA", slug: "biotech-qa" },
                }),
            })
        )

        await page.goto("/auth/login")
        await page.getByRole("tab", { name: /Organization/i }).click()
        await expect(page.getByRole("heading", { name: "Organization Sign In" })).toBeVisible()

        await page.getByRole("tab", { name: "Register Organization" }).click()
        await page.locator("#org-reg-name").fill(MOCK_USER.name)
        await page.locator("#org-reg-email").fill(MOCK_USER.email)
        await page.locator("#org-reg-password").fill("StrongPassword123!")
        await page.locator("#org-reg-org-name").fill("BioTech QA")
        await page.locator("#org-reg-slug").fill("biotech-qa")
        await page.getByRole("button", { name: "Create Organization" }).click()

        await expect(page).toHaveURL(/\/org\/biotech-qa$/)
    })
})
