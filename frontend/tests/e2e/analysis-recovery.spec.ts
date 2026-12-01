import { test, expect } from "@playwright/test"
import { MOCK_USER, MOCK_TOKEN } from "./mocks"

const id = "aa10a367-d6fc-4e80-9e31-b36d9773446f"
const json = (data: unknown) => ({ contentType: "application/json", body: JSON.stringify(data) })

test("failed partial analysis resumes with its only replacement and opens the completed document", async ({ page }) => {
    let state = "FAILED"
    let resumePayload: unknown
    const srs = { projectTitle: "Work orders", formatId: "agile-prd", formatName: "Agile PRD", introduction: { purpose: "Track requests." } }
    await page.route("**/api/auth/refresh", route => route.fulfill(json({ token: MOCK_TOKEN, user: MOCK_USER })))
    await page.route("**/auth/me", route => route.fulfill(json(MOCK_USER)))
    await page.route("**/projects", route => route.request().resourceType() === "document" ? route.fallback() : route.fulfill(json({ success: true, data: [] })))
    await page.route("**/analyze", route => route.fulfill(json({ success: true, data: [] })))
    await page.route("**/settings/provider-keys", route => route.fulfill(json({ success: true, data: [
        { provider: "GEMINI", isActive: true, availableModels: [{ id: "new-model", label: "Replacement" }] },
    ] })))
    await page.route("**/settings/model-quota", route => route.fulfill(json({ success: true, data: [
        { provider: "GEMINI", modelName: "old-model", isExhausted: true },
    ] })))
    await page.route(`**/analyze/${id}/chat`, route => route.fulfill(json({ success: true, data: [] })))
    await page.route(`**/analyze/${id}/resume`, route => {
        resumePayload = route.request().postDataJSON()
        state = "PENDING"
        return route.fulfill(json({ success: true, data: { id, status: "PENDING" } }))
    })
    await page.route(`**/analyze/${id}/stream`, route => route.fulfill({
        contentType: "text/event-stream",
        body: `data: ${JSON.stringify(state === "COMPLETED"
            ? { stage: "completed", status: "COMPLETED", terminal: true, resultQuality: "FULL" }
            : { stage: "developer_features", message: "Writing feature 9" })}\n\n`,
    }))
    await page.route(new RegExp(`/analyze/${id}(?:\\?.*)?$`), route => route.fulfill(json({ success: true, data: {
        id, title: "Work orders", userId: MOCK_USER.id, createdAt: "2026-11-29T00:00:00Z",
        rootId: id, parentId: null, version: 1, status: state,
        resultQuality: state === "COMPLETED" ? "FULL" : "PARTIAL", resultJson: srs,
        ...(state === "COMPLETED" ? srs : {}),
        metadata: state === "FAILED" ? {
            userFriendlyError: "The model quota is exhausted.", resumable: true,
            promptSettings: { modelProvider: "google", modelName: "old-model" },
        } : {},
    } })))

    await page.goto(`/analysis/${id}`)
    await expect(page.getByText("The model quota is exhausted.")).toBeVisible()
    await page.getByRole("combobox", { name: "Resume with a different model" }).click()
    await page.getByRole("option", { name: /Replacement/ }).click()
    await page.getByRole("button", { name: /Resume with Replacement/ }).click()
    await expect(page.getByText("Writing feature 9")).toBeVisible()
    expect(resumePayload).toMatchObject({ modelProvider: "GEMINI", modelName: "new-model" })
    state = "COMPLETED"
    await expect(page.getByRole("heading", { name: "Work orders", exact: true }).first()).toBeVisible({ timeout: 15000 })
    await page.reload()
    await expect(page.getByRole("heading", { name: "Work orders", exact: true }).first()).toBeVisible()
})

test("recovers status after a temporary stream outage and failed poll", async ({ page }) => {
    let requests = 0
    let state = "IN_PROGRESS"
    const srs = { projectTitle: "Polling recovery", formatId: "agile-prd", introduction: { purpose: "Track work." } }
    await page.route("**/api/auth/refresh", route => route.fulfill(json({ token: MOCK_TOKEN, user: MOCK_USER })))
    await page.route("**/auth/me", route => route.fulfill(json(MOCK_USER)))
    await page.route("**/projects", route => route.request().resourceType() === "document" ? route.fallback() : route.fulfill(json({ success: true, data: [] })))
    await page.route("**/analyze", route => route.fulfill(json({ success: true, data: [] })))
    await page.route(`**/analyze/${id}/chat`, route => route.fulfill(json({ success: true, data: [] })))
    await page.route(`**/analyze/${id}/stream`, route => route.fulfill({
        contentType: "text/event-stream", body: 'data: {"stage":"unavailable","terminal":true,"message":"Live progress is unavailable; the page will fall back to polling."}\n\n',
    }))
    await page.route(new RegExp(`/analyze/${id}(?:\\?.*)?$`), route => {
        requests++
        if (requests === 2) return route.fulfill({ status: 503, ...json({ message: "Temporary failure" }) })
        if (requests > 2) state = "COMPLETED"
        return route.fulfill(json({ success: true, data: {
            ...srs, id, title: srs.projectTitle, userId: MOCK_USER.id, createdAt: "2026-11-29T00:00:00Z",
            rootId: id, parentId: null, version: 1, status: state,
            resultQuality: state === "COMPLETED" ? "FULL" : "NONE", resultJson: state === "COMPLETED" ? srs : {}, metadata: {},
        } }))
    })
    await page.goto(`/analysis/${id}`)
    await expect(page.getByRole("heading", { name: "Polling recovery", exact: true }).first()).toBeVisible({ timeout: 18000 })
    expect(requests).toBeGreaterThanOrEqual(3)
})
