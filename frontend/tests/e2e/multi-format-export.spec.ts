import { test, expect } from "@playwright/test"
import * as Y from "yjs"
import { hydrateYDocFromResultJson, uint8ToBase64 } from "../../lib/contracts/collab"
import { mockAuth, mockProjectsList, mockRecentAnalyses, makeProject, MOCK_USER } from "./mocks"

const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
})

test.describe("v4.3 multi-format native LaTeX/PDF exports", () => {
    test("exports native Volere LaTeX PDF through /analyze/export-pdf", async ({ page }) => {
        const analysisId = "bbbb1111-2222-4333-8444-666666666666"
        const projectId = "proj_export_1"
        const volereDoc = {
            formatId: "volere",
            formatName: "Volere Requirements Specification",
            projectTitle: "Edge Gateway",
            purpose: { businessProblem: "High latency routing", goals: ["Sub-10ms edge forwarding"] },
            functionalRequirements: [
                { id: "FR-1", description: "Route packets within 10ms.", rationale: "Real-time telemetry", fitCriterion: "p99 <= 10ms" },
            ],
        }
        const ydoc = hydrateYDocFromResultJson(new Y.Doc(), volereDoc, "volere")

        await mockAuth(page)
        await mockRecentAnalyses(page, [{
            id: analysisId,
            title: volereDoc.projectTitle,
            status: "COMPLETED",
            version: 1,
            createdAt: new Date().toISOString(),
            projectId,
        }])
        const project = makeProject({ id: projectId, name: "Export Project" })
        await mockProjectsList(page, [project])
        await page.route(`**/projects/${projectId}`, (route) => {
            if (route.request().resourceType() === "document") return route.fallback()
            return route.fulfill(json({
                success: true,
                data: {
                    ...project,
                    myRole: "OWNER",
                    analyses: [{
                        id: analysisId,
                        title: volereDoc.projectTitle,
                        status: "COMPLETED",
                        version: 1,
                        createdAt: new Date().toISOString(),
                        formatId: "volere",
                    }],
                },
            }))
        })
        await page.route(new RegExp(`/analyze/${analysisId}(?:\\?.*)?$`), (route) =>
            route.fulfill(json({
                success: true,
                data: {
                    ...volereDoc,
                    id: analysisId,
                    userId: MOCK_USER.id,
                    projectId,
                    title: volereDoc.projectTitle,
                    status: "COMPLETED",
                    version: 1,
                    isFinalized: false,
                    myRole: "OWNER",
                    resultJson: volereDoc,
                    createdAt: new Date().toISOString(),
                },
            }))
        )
        await page.route(`**/analyze/history/${analysisId}`, (route) => route.fulfill(json({ success: true, data: [] })))
        await page.route(`**/analyze/${analysisId}/chat`, (route) => route.fulfill(json({ success: true, data: [] })))
        await page.route(`**/collab/${analysisId}/state`, (route) =>
            route.fulfill(json({
                success: true,
                data: {
                    analysisId,
                    role: "OWNER",
                    isFinalized: false,
                    status: "COMPLETED",
                    formatId: "volere",
                    docEpoch: "33333333-3333-4333-8333-333333333333",
                    contentRevision: 1,
                    stateBase64: uint8ToBase64(Y.encodeStateAsUpdate(ydoc)),
                    stateVectorBase64: uint8ToBase64(Y.encodeStateVector(ydoc)),
                    peers: [],
                },
            }))
        )
        await page.route(`**/collab/${analysisId}/presence`, (route) => route.fulfill(json({ success: true, data: { peers: [] } })))
        await page.route(`**/collab/${analysisId}/comments*`, (route) => route.fulfill(json({ success: true, data: { comments: [] } })))
        await page.route(`**/collab/${analysisId}/stream`, (route) =>
            route.fulfill({
                status: 200,
                contentType: "text/event-stream",
                body: `data: ${JSON.stringify({ type: "connected", role: "OWNER", presence: [] })}\n\n`,
            })
        )

        let pdfPayload: { tex?: string } = {}
        await page.route("**/analyze/export-pdf", async (route) => {
            pdfPayload = route.request().postDataJSON() || {}
            return route.fulfill({
                status: 200,
                contentType: "application/pdf",
                body: Buffer.from("%PDF-1.4\n%Mock PDF\n%%EOF"),
            })
        })

        await page.goto("/auth/login")
        await page.locator("#email").fill(MOCK_USER.email)
        await page.locator("#password").fill("correct-horse-battery-staple")
        await page.getByRole("button", { name: "Sign in", exact: true }).click()
        await expect(page).toHaveURL(/\/projects$/)

        await page.getByRole("heading", { name: "Export Project" }).click()
        await page.getByText(volereDoc.projectTitle).first().click()
        await expect(page).toHaveURL(new RegExp(`/analysis/${analysisId}$`))

        await page.getByRole("button", { name: "Export", exact: true }).click()
        await expect(page.getByText("Format: Volere")).toBeVisible()
        await page.getByRole("menuitem", { name: /Download PDF \(Volere\)/i }).click()

        await expect.poll(() => Boolean(pdfPayload.tex), { timeout: 5000 }).toBe(true)
        expect(pdfPayload.tex).toContain("Edge Gateway")
    })
})
