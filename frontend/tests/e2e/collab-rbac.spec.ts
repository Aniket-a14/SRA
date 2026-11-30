import { test, expect } from "@playwright/test"
import * as Y from "yjs"
import { hydrateYDocFromResultJson, uint8ToBase64 } from "../../lib/contracts/collab"
import { mockAuth, mockProjectsList, mockRecentAnalyses, makeProject, MOCK_USER } from "./mocks"

const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
})

const EPOCH_1 = "11111111-1111-4111-8111-111111111111"

async function signIn(page: import("@playwright/test").Page) {
    await page.goto("/auth/login")
    await page.locator("#email").fill(MOCK_USER.email)
    await page.locator("#password").fill("correct-horse-battery-staple")
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(page).toHaveURL(/\/projects$/)
}

test.describe("v4.3 collaborative editing, RBAC & invites", () => {
    test("scrubs invite #token hash, preserves through login redirect, and redeems team invite", async ({ page }) => {
        const invitedProject = makeProject({
            id: "proj_shared_1",
            name: "Shared Core Spec",
        })
        await mockAuth(page)
        await mockRecentAnalyses(page, [])
        await mockProjectsList(page, [invitedProject])

        await page.route("**/projects/invites/accept", (route) =>
            route.fulfill(json({
                success: true,
                data: { projectId: invitedProject.id, projectName: invitedProject.name, role: "EDITOR" },
            }))
        )
        await page.route(`**/projects/${invitedProject.id}`, (route) => {
            if (route.request().resourceType() === "document") return route.fallback()
            return route.fulfill(json({
                success: true,
                data: { ...invitedProject, myRole: "EDITOR", analyses: [] },
            }))
        })

        // Open fragment invite link while signed out
        await page.goto("/projects/invite#secret_fragment_token_256bits")
        await expect(page).toHaveURL(/\/auth\/login\?next=%2Fprojects%2Finvite$/)
        expect(page.url()).not.toContain("secret_fragment_token_256bits")

        await page.locator("#email").fill(MOCK_USER.email)
        await page.locator("#password").fill("correct-horse-battery-staple")
        await page.getByRole("button", { name: "Sign in", exact: true }).click()

        await expect(page).toHaveURL(new RegExp(`/projects/${invitedProject.id}$`), { timeout: 10_000 })
    })

    test("syncs live non-IEEE edits (including Mermaid diagrams) and enforces VIEWER read-only mode", async ({ page }) => {
        const analysisId = "aaaa1111-2222-4333-8444-555555555555"
        const projectId = "proj_collab_1"
        const volereResult = {
            formatId: "volere",
            formatName: "Volere Requirements Specification",
            projectTitle: "Collaborative Telemetry",
            purpose: { businessProblem: "Legacy polling drops alerts", goals: ["Sub-second telemetry"] },
            appendices: {
                analysisModels: {
                    flowchartDiagram: { code: "graph TD; Device-->Ingest;", caption: "Ingest flow" },
                },
            },
        }
        const doc = hydrateYDocFromResultJson(new Y.Doc(), volereResult, "volere")
        const stateBase64 = uint8ToBase64(Y.encodeStateAsUpdate(doc))
        const stateVectorBase64 = uint8ToBase64(Y.encodeStateVector(doc))

        let syncPosted = false
        let currentRole: "EDITOR" | "VIEWER" = "EDITOR"

        await mockAuth(page)
        await mockRecentAnalyses(page, [{
            id: analysisId,
            title: volereResult.projectTitle,
            status: "COMPLETED",
            version: 1,
            createdAt: new Date().toISOString(),
            projectId,
        }])
        const project = makeProject({ id: projectId, name: "Telemetry Project" })
        await mockProjectsList(page, [project])
        await page.route(`**/projects/${projectId}`, (route) => {
            if (route.request().resourceType() === "document") return route.fallback()
            return route.fulfill(json({
                success: true,
                data: {
                    ...project,
                    myRole: currentRole,
                    analyses: [{
                        id: analysisId,
                        title: volereResult.projectTitle,
                        status: "COMPLETED",
                        version: 1,
                        createdAt: new Date().toISOString(),
                        formatId: "volere",
                    }],
                },
            }))
        })
        await page.route(`**/analyze/${analysisId}`, (route) => {
            if (route.request().method() === "GET") {
                return route.fulfill(json({
                    success: true,
                    data: {
                        ...volereResult,
                        id: analysisId,
                        userId: MOCK_USER.id,
                        projectId,
                        title: volereResult.projectTitle,
                        status: "COMPLETED",
                        version: 1,
                        isFinalized: false,
                        myRole: currentRole,
                        resultJson: volereResult,
                        createdAt: new Date().toISOString(),
                    },
                }))
            }
            return route.fallback()
        })
        await page.route(`**/analyze/history/${analysisId}`, (route) =>
            route.fulfill(json({ success: true, data: [] }))
        )
        await page.route(`**/analyze/${analysisId}/chat`, (route) =>
            route.fulfill(json({ success: true, data: [] }))
        )
        await page.route(`**/collab/${analysisId}/state`, (route) =>
            route.fulfill(json({
                success: true,
                data: {
                    analysisId,
                    role: currentRole,
                    isFinalized: false,
                    status: "COMPLETED",
                    formatId: "volere",
                    docEpoch: EPOCH_1,
                    contentRevision: 1,
                    stateBase64,
                    stateVectorBase64,
                    peers: [],
                },
            }))
        )
        await page.route(`**/collab/${analysisId}/presence`, (route) =>
            route.fulfill(json({ success: true, data: { peers: [] } }))
        )
        await page.route(`**/collab/${analysisId}/sync`, (route) => {
            syncPosted = true
            return route.fulfill(json({
                success: true,
                data: {
                    duplicate: false,
                    docEpoch: EPOCH_1,
                    contentRevision: 2,
                    serverStateVectorBase64: stateVectorBase64,
                    missingUpdateBase64: null,
                },
            }))
        })
        await page.route(`**/collab/${analysisId}/stream`, (route) =>
            route.fulfill({
                status: 200,
                contentType: "text/event-stream",
                body: `data: ${JSON.stringify({ type: "connected", role: currentRole, presence: [] })}\n\n`,
            })
        )

        await signIn(page)
        await page.getByRole("heading", { name: "Telemetry Project" }).click()
        await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`))
        await page.getByText(volereResult.projectTitle).first().click()
        await expect(page).toHaveURL(new RegExp(`/analysis/${analysisId}$`))

        // Enter live editing and mutate a Volere Mermaid diagram
        const editLiveBtn = page.getByRole("button", { name: /Edit live/i })
        await expect(editLiveBtn).toBeVisible()
        await editLiveBtn.click()

        const flowCode = page.getByLabel("Flowchart Mermaid code")
        await expect(flowCode).toBeVisible()
        await flowCode.fill("graph TD; Device-->Kafka-->Alert;")

        await expect.poll(() => syncPosted, { timeout: 5000 }).toBe(true)

        // Switch backend role to VIEWER and re-open project -> analysis to assert read-only locks
        currentRole = "VIEWER"
        await page.getByRole("button", { name: "Telemetry Project" }).click()
        await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`))
        await page.getByText(volereResult.projectTitle).first().click()
        await expect(page).toHaveURL(new RegExp(`/analysis/${analysisId}$`))

        await expect(page.getByRole("button", { name: /Edit live/i })).toHaveCount(0)
        await expect(page.getByRole("button", { name: "Improve SRS" })).toBeDisabled()
        await expect(page.getByRole("button", { name: "Finalize" })).toBeDisabled()
    })
})
