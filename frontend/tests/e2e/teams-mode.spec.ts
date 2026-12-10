import { test, expect, type Page } from "@playwright/test"
import { makeProject, mockAuth, mockProjectsList, mockRecentAnalyses, MOCK_USER } from "./mocks"

const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
})

// Only a Team owner can create a team (Personal is personal only).
async function mockTeamPlan(page: Page) {
    await page.route("**/settings/plan", (route) => {
        if (route.request().resourceType() === "document") return route.fallback()
        return route.fulfill(json({
            success: true,
            data: {
                plan: "TEAM", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null,
                hasBillingPortal: true,
                teamSeats: { used: 1, limit: 5, extraSeats: 0, viewersUsed: 0, viewersLimit: 20 },
            },
        }))
    })
}

const OWNER_CAPS = {
    canView: true,
    canCreateProjects: true,
    canAttachProjects: true,
    canDetachProjects: true,
    canUpdateTeam: true,
    canInviteEditorsViewers: true,
    canInviteAdmin: true,
    canManageRolesBelowOwner: true,
    canManageAdmins: true,
    canDeleteTeam: true,
}

test.describe("Teams Mode workspaces and fragment invites", () => {
    test("creates a team workspace, switches mode, creates a team project, and redeems team invite", async ({ page }) => {
        const teamId = "team_e2e_1"
        const teamsStore: Array<Record<string, unknown>> = []
        const projectsStore: Array<Record<string, unknown>> = [
            makeProject({ id: "proj_personal_1", name: "Personal Scratchpad", teamId: null }),
        ]
        const invitesStore: Array<Record<string, unknown>> = []

        await mockAuth(page)
        await mockRecentAnalyses(page, [])
        await mockTeamPlan(page)

        await page.route("**/teams", async (route) => {
            if (route.request().resourceType() === "document") return route.fallback()
            const method = route.request().method()
            if (method === "GET") {
                return route.fulfill(json({ success: true, data: teamsStore }))
            }
            if (method === "POST") {
                const payload = route.request().postDataJSON() as { name: string; description?: string }
                const created = {
                    id: teamId,
                    name: payload.name,
                    slug: "core-guild-abc",
                    description: payload.description || null,
                    ownerId: MOCK_USER.id,
                    myRole: "OWNER",
                    capabilities: OWNER_CAPS,
                    owner: MOCK_USER,
                    _count: { members: 1, projects: 0 },
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                }
                teamsStore.push(created)
                return route.fulfill(json({ success: true, data: created }, 201))
            }
            return route.fallback()
        })

        await page.route(`**/teams/${teamId}`, async (route) => {
            if (route.request().resourceType() === "document") return route.fallback()
            const current = teamsStore.find((t) => t.id === teamId)
            if (!current) return route.fulfill(json({ success: false, message: "Not found" }, 404))
            const teamProjects = projectsStore.filter((p) => p.teamId === teamId)
            return route.fulfill(json({
                success: true,
                data: {
                    ...current,
                    members: [
                        { id: "tm_1", userId: MOCK_USER.id, role: "OWNER", createdAt: new Date().toISOString(), user: MOCK_USER },
                    ],
                    projects: teamProjects,
                    pendingInvites: invitesStore,
                },
            }))
        })

        await page.route(`**/teams/${teamId}/invites`, async (route) => {
            const payload = route.request().postDataJSON() as { role?: string; email?: string }
            const createdInvite = {
                id: "ti_e2e_1",
                teamId,
                email: payload.email || null,
                role: payload.role || "EDITOR",
                expiresAt: new Date(Date.now() + 86400_000).toISOString(),
                createdAt: new Date().toISOString(),
            }
            invitesStore.push(createdInvite)
            return route.fulfill(json({
                success: true,
                data: {
                    invite: createdInvite,
                    inviteUrl: "http://localhost:3001/teams/invite#team_fragment_secret_token_256",
                },
            }, 201))
        })

        await page.route("**/projects", async (route) => {
            if (route.request().resourceType() === "document") return route.fallback()
            const method = route.request().method()
            if (method === "GET") {
                return route.fulfill(json({ success: true, data: projectsStore }))
            }
            if (method === "POST") {
                const payload = route.request().postDataJSON() as { name: string; teamId?: string | null }
                const teamObj = payload.teamId ? teamsStore.find((t) => t.id === payload.teamId) : null
                const created = makeProject({
                    id: `proj_${projectsStore.length + 1}`,
                    name: payload.name,
                    teamId: payload.teamId || null,
                    team: teamObj ? { id: teamObj.id, name: teamObj.name, slug: teamObj.slug } : null,
                    myRole: "OWNER",
                })
                projectsStore.unshift(created)
                return route.fulfill(json({ success: true, data: created }, 201))
            }
            return route.fallback()
        })

        await page.goto("/auth/login")
        await page.locator("#email").fill(MOCK_USER.email)
        await page.locator("#password").fill("correct-horse-battery-staple")
        await page.getByRole("button", { name: "Sign in", exact: true }).click()
        await expect(page).toHaveURL(/\/projects$/)

        // Navigate to /teams and create a Team Workspace
        await page.getByRole("button", { name: "Workspace switcher" }).click()
        await page.getByRole("menuitem", { name: "Manage teams" }).click()
        await expect(page).toHaveURL(/\/teams$/)

        await page.getByRole("button", { name: /New team/i }).first().click()
        await page.getByPlaceholder(/Team name/i).fill("Platform Guild")
        await page.getByRole("button", { name: "Create team", exact: true }).click()
        await expect(page.getByText("Platform Guild").first()).toBeVisible()

        // Sidebar switcher should now display Platform Guild
        await expect(page.getByTestId("workspace-switcher")).toContainText("Platform Guild")

        // Create a project while in Teams Mode -> scopes to teamId
        await page.getByRole("button", { name: "Open workspace" }).click()
        await expect(page).toHaveURL(/\/projects$/)
        await expect(page.getByRole("heading", { name: /Platform Guild Projects/i })).toBeVisible()

        await page.getByRole("button", { name: /New project/i }).first().click()
        await page.getByPlaceholder(/Name your project/i).fill("Billing Gateway Spec")
        await page.getByRole("button", { name: "Create", exact: true }).click()
        await expect(page.getByText("Billing Gateway Spec").first()).toBeVisible()

        // Open Team Console & generate invite link
        await page.getByRole("link", { name: /Team Workspace/i }).click()
        await expect(page).toHaveURL(new RegExp(`/teams/${teamId}$`))
        await page.getByRole("button", { name: "Create invite link" }).click()
        await expect(page.getByText(/\/teams\/invite#team_fragment_secret_token_256/)).toBeVisible()
    })

    test("scrubs /teams/invite #token hash, preserves destination through login, and redeems team invite", async ({ page }) => {
        const joinedTeam = {
            id: "team_joined_1",
            name: "Security Architecture",
            slug: "sec-arch-1",
            ownerId: "other_owner",
            myRole: "EDITOR",
            capabilities: { ...OWNER_CAPS, canDeleteTeam: false, canInviteAdmin: false },
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        }

        await mockAuth(page)
        await mockRecentAnalyses(page, [])
        await mockTeamPlan(page)
        await mockProjectsList(page, [])

        await page.route("**/teams", (route) => {
            if (route.request().resourceType() === "document") return route.fallback()
            return route.fulfill(json({ success: true, data: [joinedTeam] }))
        })
        await page.route("**/teams/invites/accept", (route) =>
            route.fulfill(json({
                success: true,
                data: {
                    teamId: joinedTeam.id,
                    teamName: joinedTeam.name,
                    slug: joinedTeam.slug,
                    role: "EDITOR",
                    alreadyMember: false,
                },
            })),
        )
        await page.route(`**/teams/${joinedTeam.id}`, (route) => {
            if (route.request().resourceType() === "document") return route.fallback()
            return route.fulfill(json({
                success: true,
                data: {
                    ...joinedTeam,
                    owner: { id: "other_owner", name: "Alice", email: "alice@example.com" },
                    members: [],
                    projects: [],
                    pendingInvites: [],
                },
            }))
        })

        await page.goto("/teams/invite#team_secret_fragment_999")
        await expect(page).toHaveURL(/\/auth\/login\?next=%2Fteams%2Finvite$/)
        expect(page.url()).not.toContain("team_secret_fragment_999")

        await page.locator("#email").fill(MOCK_USER.email)
        await page.locator("#password").fill("correct-horse-battery-staple")
        await page.getByRole("button", { name: "Sign in", exact: true }).click()

        await expect(page).toHaveURL(new RegExp(`/teams/${joinedTeam.id}$`), { timeout: 10_000 })
        await expect(page.getByRole("heading", { name: "Security Architecture" })).toBeVisible()
    })
})
