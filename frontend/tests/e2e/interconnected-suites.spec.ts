import { test, expect } from "@playwright/test";
import { mockAuth, mockProjectsList, mockRecentAnalyses } from "./mocks";

const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
});

test.describe("Interconnected Document Suites & Master Dossier E2E", () => {
    test("creates an interconnected URS+FRS+DSW suite from one input on /analysis/new, adds a trace link, and exports a hyperlinked Master Dossier PDF", async ({ page }) => {
        await mockAuth(page);
        await mockProjectsList(page, []);
        await mockRecentAnalyses(page, []);

        const suiteId = "suite_e2e_001";
        const traces: Array<Record<string, unknown>> = [
            {
                id: "tr_1",
                upstreamAnalysisId: "doc_urs_1",
                upstreamReqId: "URS-1",
                downstreamAnalysisId: "doc_frs_1",
                downstreamReqId: "FRS-1",
                relationType: "DERIVES",
                isSuspect: false,
            },
        ];

        const makeSuitePayload = () => ({
            id: suiteId,
            name: "Cold Chain Telemetry",
            description: "Monitor freezer sensors with tamper-evident audit trails.",
            slots: [
                { slotKey: "urs", label: "User Requirements (URS)", category: "URS", formatId: "urs", status: "COMPLETED", analysisId: "doc_urs_1", version: 1 },
                { slotKey: "frs", label: "Functional Spec (FRS)", category: "FRS", formatId: "frs", status: "COMPLETED", analysisId: "doc_frs_1", version: 1, upstreamSlots: ["urs"] },
                { slotKey: "dsw", label: "Design Workbook (DSW)", category: "DS", formatId: "dsw", status: "COMPLETED", analysisId: "doc_dsw_1", version: 1, upstreamSlots: ["frs"] },
            ],
            documents: [
                {
                    id: "doc_urs_1",
                    title: "Cold Chain URS",
                    suiteSlotKey: "urs",
                    documentCategory: "URS",
                    version: 1,
                    createdAt: "2026-06-01T10:00:00Z",
                    resultJson: {
                        formatId: "urs",
                        projectTitle: "Cold Chain URS",
                        userNeeds: [{ id: "URS-1", description: "Capture immutable sensor temperature logs every 30s." }],
                    },
                },
                {
                    id: "doc_frs_1",
                    title: "Cold Chain FRS",
                    suiteSlotKey: "frs",
                    documentCategory: "FRS",
                    version: 1,
                    createdAt: "2026-06-01T11:00:00Z",
                    resultJson: {
                        formatId: "frs",
                        projectTitle: "Cold Chain FRS",
                        functionalModules: [
                            { name: "Telemetry", functionalRequirements: [{ id: "FRS-1", sourceId: "URS-1", description: "Ingest and sign MQTT temperature frames." }] },
                        ],
                    },
                },
                {
                    id: "doc_dsw_1",
                    title: "Cold Chain DSW",
                    suiteSlotKey: "dsw",
                    documentCategory: "DS",
                    version: 1,
                    createdAt: "2026-06-01T12:00:00Z",
                    resultJson: {
                        formatId: "dsw",
                        projectTitle: "Cold Chain DSW",
                        componentDesign: [{ id: "DSW-1", sourceId: "FRS-1", description: "PostgreSQL partitioned telemetry ledger." }],
                    },
                },
            ],
            traces,
            suspectCount: 0,
            chainRun: { id: "cr_1", status: "COMPLETED" },
        });

        await page.route("**/settings/provider-keys", (route) =>
            route.fulfill(json({ success: true, data: [{ provider: "OPENAI", isActive: true, availableModels: [{ id: "gpt-4o", label: "GPT-4o" }] }] }))
        );
        await page.route("**/settings/model-quota", (route) => route.fulfill(json({ success: true, data: [] })));
        await page.route("**/templates/blueprints*", (route) =>
            route.fulfill(json({
                success: true,
                data: {
                    blueprints: [
                        {
                            id: "urs-frs-dsw",
                            name: "Core Engineering Suite (URS + FRS + DSW)",
                            nodes: [
                                { slotKey: "urs", label: "User Requirements (URS)", category: "URS", defaultFormatId: "urs" },
                                { slotKey: "frs", label: "Functional Spec (FRS)", category: "FRS", defaultFormatId: "frs", upstreamSlots: ["urs"] },
                                { slotKey: "dsw", label: "Design Workbook (DSW)", category: "DS", defaultFormatId: "dsw", upstreamSlots: ["frs"] },
                            ],
                        },
                    ],
                },
            }))
        );
        await page.route("**/api/v1/templates*", (route) => route.fulfill(json({ success: true, data: { templates: [] } })));
        await page.route("**/api/v1/organizations*", (route) => route.fulfill(json({ success: true, data: { organizations: [] } })));
        await page.route("**/notifications*", (route) => route.fulfill(json({ success: true, data: [] })));

        const capturedChain: { blueprintId?: string } = {};
        await page.route("**/api/v1/suites/generate-chain", async (route) => {
            const payload = (route.request().postDataJSON() || {}) as { blueprintId?: string };
            capturedChain.blueprintId = payload.blueprintId;
            return route.fulfill(json({ success: true, data: { suite: makeSuitePayload(), mode: "ai" } }, 202));
        });

        await page.route(`**/api/v1/suites/${suiteId}/traces`, async (route) => {
            if (route.request().method() === "POST") {
                const body = route.request().postDataJSON() || {};
                const created = { id: `tr_${traces.length + 1}`, isSuspect: false, ...body };
                traces.push(created);
                return route.fulfill(json({ success: true, data: { trace: created } }, 201));
            }
            return route.fulfill(json({ success: true, data: { traces } }));
        });

        await page.route(`**/api/v1/suites/${suiteId}`, (route) =>
            route.fulfill(json({ success: true, data: { suite: makeSuitePayload() } }))
        );

        let dossierTex = "";
        await page.route("**/analyze/export-pdf", async (route) => {
            const payload = route.request().postDataJSON() || {};
            dossierTex = String(payload.tex || "");
            return route.fulfill({
                status: 200,
                contentType: "application/pdf",
                body: Buffer.from("%PDF-1.4\n%Mock Master Dossier\n%%EOF"),
            });
        });

        // Sign in and navigate to /analysis/new
        await page.goto("/auth/login");
        await page.locator("#email").fill("e2e@example.com");
        await page.locator("#password").fill("password123456");
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await expect(page).toHaveURL(/\/projects$/);

        // Navigate inside SPA so in-memory auth token persists
        await page.getByRole("link", { name: "New analysis" }).first().click();
        await expect(page).toHaveURL(/\/analysis\/new$/);

        await page.getByRole("button", { name: /Interconnected Suite/i }).first().click();
        await page.getByPlaceholder("Name your project (optional)").first().fill("Cold Chain Telemetry");
        await page.getByPlaceholder("Describe what the system should do…").first().fill("Monitor freezer sensors with immutable audit trails.");
        await page.getByRole("button", { name: "Start analysis" }).first().click();

        await expect.poll(() => Boolean(capturedChain.blueprintId)).toBe(true);
        expect(capturedChain.blueprintId).toBe("urs-frs-dsw");
        await expect(page).toHaveURL(new RegExp(`/suites/${suiteId}$`));

        await expect(page.getByRole("heading", { name: "Cold Chain Telemetry" })).toBeVisible();
        await expect(page.getByText("User Requirements (URS)")).toBeVisible();
        await expect(page.getByText("Functional Spec (FRS)")).toBeVisible();
        await expect(page.getByText("Design Workbook (DSW)")).toBeVisible();

        // Add manual trace FRS-1 -> DSW-1
        await page.getByRole("button", { name: /Add trace link/i }).click();
        await page.getByLabel("Upstream document").selectOption("doc_frs_1");
        await page.getByLabel("Upstream requirement").selectOption("FRS-1");
        await page.getByLabel("Downstream document").selectOption("doc_dsw_1");
        await page.getByLabel("Downstream requirement").selectOption("DSW-1");
        await page.getByRole("button", { name: /Save trace link/i }).click();
        await expect(page.getByText("DSW-1")).toBeVisible();

        // Export Combined Master PDF Dossier
        await page.getByRole("button", { name: /Master Dossier \(\.pdf\)/i }).click();
        await expect.poll(() => dossierTex.length > 0, { timeout: 5000 }).toBe(true);
        expect(dossierTex).toContain("\\hyperlink{URS-1}{\\texttt{URS-1}}");
        expect(dossierTex).toContain("\\hypertarget{DSW-1}{}");
        expect(dossierTex).toContain("Part 3: Design Workbook (DSW)");
    });
});
