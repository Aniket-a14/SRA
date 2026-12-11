import { expect, test } from "@playwright/test"
import { MOCK_TOKEN, MOCK_USER, mockAuth, mockProjectsList, mockRecentAnalyses } from "./mocks"

const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
})

test.describe("organization end-to-end setup, templates, shared keys, and links", () => {
    test("walks workspace setup -> shared key -> built-in & company template usage -> analysis with org key -> teams & invite link -> super admin setups", async ({ page }) => {
        const orgId = "org-e2e-1"
        const slug = "acme-e2e"
        const customTemplateId = "tpl-company-urs-1"
        const projectId = "proj-org-e2e-1"

        const orgKeys: Array<{
            id: string
            provider: string
            maskedKey: string
            label: string | null
            isActive: boolean
            availableModels: Array<{ id: string; label: string }>
            createdAt: string
            updatedAt: string
        }> = []

        const companyTemplates: Array<Record<string, unknown>> = [
            {
                id: customTemplateId,
                slug: "company-gamp5-urs",
                name: "Company GAMP 5 URS",
                description: "Company standard GxP user requirements specification.",
                category: "URS",
                scope: "ORGANIZATION",
                organizationId: orgId,
                version: 1,
                isDefault: false,
                isArchived: false,
                isSystem: false,
                formatSpecJson: {
                    id: "company-gamp5-urs",
                    name: "Company GAMP 5 URS",
                    category: "URS",
                    sections: [
                        { id: "purpose", number: "1", title: "Purpose", kind: "prose" },
                        { id: "urs", number: "2", title: "User Requirements", kind: "requirement-group" },
                    ],
                },
            },
        ]

        const systemTemplates = [
            {
                id: "ieee830",
                slug: "ieee830",
                name: "IEEE 830-1998",
                description: "Classic Software Requirements Specification.",
                category: "SRS",
                scope: "SYSTEM",
                version: 1,
                isSystem: true,
                formatSpecJson: { id: "ieee830", name: "IEEE 830-1998", sections: [{ id: "s1", number: "1", title: "Intro", kind: "prose" }] },
            },
            {
                id: "urs",
                slug: "urs",
                name: "User Requirements Specification (URS)",
                description: "Intended-use and acceptance-focused GxP specification.",
                category: "URS",
                scope: "SYSTEM",
                version: 1,
                isSystem: true,
                formatSpecJson: { id: "urs", name: "User Requirements Specification (URS)", sections: [{ id: "s1", number: "1", title: "Scope", kind: "prose" }] },
            },
        ]

        const orgPolicies: Record<string, unknown> = {
            defaultFormatId: "ieee830",
            defaultTemplateId: null,
            requireOrgProviderKeys: false,
            baselineRulesByCategory: {},
            embeddings: {
                mode: "lexical_only",
                provisioningStatus: "PENDING_DEDICATED_TEI",
                privateTeiUrl: null,
                opsManagedTeiUrl: null,
                hasPrivateTeiToken: false,
            },
        }

        const orgTeams: Array<{ id: string; name: string; slug: string; _count: { members: number; projects: number }; owner: { name: string } }> = []
        const orgProjects: Array<{ id: string; name: string; organizationId: string; team: null | { id: string; name: string; slug: string }; _count: { analyses: number; members: number } }> = []
        const orgInvites: Array<{ id: string; email: string | null; role: string; expiresAt: string }> = []

        const billingState: {
            planTier: string;
            status: string;
            seatLimit: number;
            onboardingStatus: string;
            opsContactEmail: string | null;
            intake: Record<string, unknown> | null;
            intakeSubmittedAt: string | null;
            estimatedReadyAt: string | null;
            activatedAt: string | null;
            opsNotes: string | null;
        } = {
            // An organization our team sets up by hand is the one kind that still sends a 24-48h
            // request; every other organization saves its setup directly (covered by unit tests).
            planTier: "ORGANIZATION",
            status: "MANUAL",
            seatLimit: 10,
            onboardingStatus: "NEEDS_SETUP",
            opsContactEmail: null,
            intake: null,
            intakeSubmittedAt: null,
            estimatedReadyAt: null,
            activatedAt: null,
            opsNotes: null,
        }

        const makeOrgPayload = () => ({
            id: orgId,
            name: "Acme Bio E2E",
            slug,
            domain: "acme.test",
            ownerId: MOCK_USER.id,
            myRole: "OWNER",
            policies: orgPolicies,
            billing: {
                planTier: billingState.planTier,
                status: billingState.status,
                seatLimit: billingState.seatLimit,
                onboardingStatus: billingState.onboardingStatus,
                opsContactEmail: billingState.opsContactEmail,
                intakeJson: billingState.intake,
                intakeSubmittedAt: billingState.intakeSubmittedAt,
                estimatedReadyAt: billingState.estimatedReadyAt,
                activatedAt: billingState.activatedAt,
            },
            capabilities: {
                canView: true,
                canViewAuditLogs: true,
                canCreateDocuments: true,
                canApproveBaselines: true,
                canManageTemplates: true,
                canManageTeams: true,
                canManageMembers: true,
                canManagePolicies: true,
                canManageKeys: true,
                canManageAdmins: true,
                canDeleteOrg: true,
            },
            teams: orgTeams,
            members: [
                {
                    id: "mem-1",
                    userId: MOCK_USER.id,
                    role: "OWNER",
                    createdAt: new Date().toISOString(),
                    user: MOCK_USER,
                },
            ],
            invites: orgInvites,
            _count: {
                members: 1,
                teams: orgTeams.length,
                projects: orgProjects.length,
                templates: companyTemplates.length,
                suites: 0,
                analyses: 0,
            },
        })

        let signedIn = false
        const fullMockUser = {
            ...MOCK_USER,
            capabilities: { hasPersonalWorkspace: true, orgCount: 1, isSuperAdmin: true },
        }

        await mockAuth(page)
        await page.route("**/api/auth/login", (route) => {
            signedIn = true
            return route.fulfill(json({ user: fullMockUser, token: MOCK_TOKEN }))
        })
        await page.route("**/api/auth/refresh", (route) =>
            signedIn
                ? route.fulfill(json({ user: fullMockUser, token: MOCK_TOKEN }))
                : route.fulfill(json({ message: "No active session" }, 401))
        )
        await mockProjectsList(page, [])
        await mockRecentAnalyses(page, [])

        await page.route("**/api/v1/organizations", (route) => {
            if (route.request().resourceType() === "document") return route.fallback()
            return route.fulfill(json({ success: true, data: { organizations: [makeOrgPayload()] } }))
        })

        await page.route(`**/api/v1/organizations/${slug}`, (route) => {
            if (route.request().method() === "PUT") {
                const body = route.request().postDataJSON() || {}
                Object.assign(orgPolicies, body.policies || {})
            }
            return route.fulfill(json({ success: true, data: { organization: makeOrgPayload() } }))
        })

        await page.route(`**/api/v1/organizations/${slug}/documents*`, (route) =>
            route.fulfill(json({ success: true, data: { documents: [] } }))
        )
        await page.route(`**/api/v1/organizations/${slug}/audit-logs*`, (route) =>
            route.fulfill(json({
                success: true,
                data: {
                    logs: [
                        {
                            id: "audit-1",
                            action: "org.onboarding_submitted",
                            resource: `org:${slug}`,
                            createdAt: new Date().toISOString(),
                            user: { name: MOCK_USER.name, email: MOCK_USER.email },
                        },
                    ],
                },
            }))
        )
        await page.route(`**/api/v1/organizations/${slug}/onboarding`, (route) => {
            if (route.request().method() === "POST") {
                const body = route.request().postDataJSON() || {}
                const nowIso = new Date().toISOString()
                const readyIso = new Date(Date.now() + 48 * 3600 * 1000).toISOString()
                billingState.onboardingStatus = "IN_PROGRESS"
                billingState.opsContactEmail = body.opsContactEmail || "ops-lead@acme.test"
                billingState.intakeSubmittedAt = nowIso
                billingState.estimatedReadyAt = readyIso
                billingState.intake = {
                    organizationName: body.organizationName || "Acme Bio E2E",
                    domain: body.domain || "acme.test",
                    region: body.region || "US",
                    complianceProfile: body.complianceProfile || "GxP / 21 CFR Part 11",
                    preferredProviders: body.preferredProviders || ["GEMINI"],
                    requireOrgProviderKeys: Boolean(body.requireOrgProviderKeys),
                    requestedIndexingMode: body.indexingMode || "lexical_only",
                    needsDedicatedTei: Boolean(body.needsDedicatedTei),
                    pinnedFormatIds: body.pinnedFormatIds || ["ieee830", "urs"],
                    customTemplates: [],
                    security: {
                        restrictInvitesToDomain: Boolean(body.restrictInvitesToDomain),
                        watermarkExports: Boolean(body.watermarkExports),
                        ssoRequested: Boolean(body.ssoRequested),
                        ipAllowlistNotes: body.ipAllowlistNotes || null,
                    },
                    starterTeams: body.starterTeams || [],
                }
                Object.assign(orgPolicies, {
                    region: body.region || "US",
                    complianceProfile: body.complianceProfile || "GxP / 21 CFR Part 11",
                    preferredProviders: body.preferredProviders || ["GEMINI"],
                    pinnedFormatIds: body.pinnedFormatIds || ["ieee830", "urs"],
                })
                return route.fulfill(json({
                    success: true,
                    data: {
                        onboarding: {
                            status: billingState.onboardingStatus,
                            opsContactEmail: billingState.opsContactEmail,
                            intakeSubmittedAt: billingState.intakeSubmittedAt,
                            estimatedReadyAt: billingState.estimatedReadyAt,
                            activatedAt: null,
                            intake: billingState.intake,
                        },
                    },
                }))
            }
            return route.fulfill(json({
                success: true,
                data: {
                    onboarding: {
                        status: billingState.onboardingStatus,
                        opsContactEmail: billingState.opsContactEmail,
                        intakeSubmittedAt: billingState.intakeSubmittedAt,
                        estimatedReadyAt: billingState.estimatedReadyAt,
                        activatedAt: billingState.activatedAt,
                        intake: billingState.intake,
                    },
                },
            }))
        })
        await page.route(`**/api/v1/organizations/${slug}/servers/test-tei`, (route) =>
            route.fulfill(json({
                success: true,
                data: { reachable: true, httpStatus: 200, latencyMs: 42, endpointHost: "tei.acme.test" },
            }))
        )
        await page.route(`**/api/v1/organizations/${slug}/attachable-teams`, (route) =>
            route.fulfill(json({ success: true, data: { teams: [] } }))
        )

        await page.route(`**/api/v1/organizations/${slug}/keys*`, (route) => {
            if (route.request().method() === "PUT") {
                const body = route.request().postDataJSON() || {}
                const saved = {
                    id: "org-key-1",
                    provider: body.provider,
                    maskedKey: "AIza...E2E9",
                    label: body.label || "Shared Team Key",
                    isActive: true,
                    availableModels: [{ id: "gemini-org-shared", label: "Gemini Org Shared" }],
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                }
                orgKeys.splice(0, orgKeys.length, saved)
                return route.fulfill(json({ success: true, data: { key: saved } }))
            }
            return route.fulfill(json({ success: true, data: { keys: orgKeys } }))
        })

        await page.route("**/api/v1/templates*", (route) => {
            if (route.request().method() === "POST") {
                const body = route.request().postDataJSON() || {}
                const created = {
                    id: "tpl-custom-urs-2",
                    slug: "custom-urs-2",
                    name: body.name || "Custom URS",
                    description: body.description || "",
                    category: body.category || "URS",
                    scope: "ORGANIZATION",
                    organizationId: orgId,
                    version: 1,
                    isDefault: false,
                    isArchived: false,
                    isSystem: false,
                    formatSpecJson: body.formatSpecJson || { sections: [] },
                }
                companyTemplates.push(created)
                return route.fulfill(json({ success: true, data: { template: created } }, 201))
            }
            return route.fulfill(json({ success: true, data: { templates: [...companyTemplates, ...systemTemplates] } }))
        })

        await page.route(`**/api/v1/organizations/${slug}/teams`, (route) => {
            if (route.request().method() === "POST") {
                const body = route.request().postDataJSON() || {}
                const team = {
                    id: "team-qa-1",
                    name: body.name,
                    slug: "validation-qa",
                    _count: { members: 1, projects: 0 },
                    owner: { name: MOCK_USER.name },
                }
                orgTeams.push(team)
                return route.fulfill(json({ success: true, data: { team } }, 201))
            }
            return route.fulfill(json({ success: true, data: { teams: orgTeams } }))
        })

        await page.route(`**/api/v1/organizations/${slug}/projects`, (route) => {
            if (route.request().method() === "POST") {
                const body = route.request().postDataJSON() || {}
                const project = {
                    id: projectId,
                    name: body.name,
                    organizationId: orgId,
                    team: orgTeams[0] ? { id: orgTeams[0].id, name: orgTeams[0].name, slug: orgTeams[0].slug } : null,
                    _count: { analyses: 0, members: 1 },
                }
                orgProjects.push(project)
                return route.fulfill(json({ success: true, data: { project } }, 201))
            }
            return route.fulfill(json({ success: true, data: { projects: orgProjects } }))
        })

        await page.route(`**/api/v1/organizations/${slug}/invites`, (route) => {
            if (route.request().method() === "POST") {
                const body = route.request().postDataJSON() || {}
                orgInvites.push({
                    id: "inv-1",
                    email: body.email || null,
                    role: body.role || "MEMBER",
                    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
                })
                return route.fulfill(json({ success: true, data: { inviteUrl: `http://localhost:3001/org/invite#token=org-inv-e2e` } }, 201))
            }
            return route.fulfill(json({ success: true, data: { invites: orgInvites } }))
        })

        await page.route("**/api/v1/organizations/invites/accept", (route) =>
            route.fulfill(json({ success: true, data: { organization: { name: "Acme Bio E2E", slug }, membership: { role: "MEMBER" } } }))
        )

        // Personal + Org provider-keys endpoint: personal returns empty until ?organizationId=... is queried!
        await page.route("**/settings/provider-keys*", (route) => {
            const reqUrl = new URL(route.request().url())
            const reqOrgId = reqUrl.searchParams.get("organizationId")
            if (reqOrgId === orgId) {
                return route.fulfill(json({ success: true, data: orgKeys }))
            }
            return route.fulfill(json({ success: true, data: [] }))
        })
        await page.route("**/settings/model-quota", (route) => route.fulfill(json({ success: true, data: [] })))

        await page.route("**/analyze", (route) => {
            if (route.request().method() === "POST") {
                return route.fulfill(json({ success: true, data: { status: "draft", id: "draft-org-1" } }))
            }
            return route.fallback()
        })
        await page.route("**/analyze/draft-org-1/validate", (route) =>
            route.fulfill(json({ success: true, data: { validation_status: "passed", issues: [] } }))
        )
        await page.route("**/analyze/draft-org-1", (route) =>
            route.fulfill(json({ success: true, data: { id: "draft-org-1", status: "DRAFT", title: "Company URS Spec", projectId } }))
        )

        // Super Admin Org setups mocks
        await page.route("**/api/v1/admin/orgs", (route) =>
            route.fulfill(json({
                success: true,
                data: {
                    callerRole: "FULL_ADMIN",
                    summary: {
                        total: 1,
                        needsSetup: billingState.onboardingStatus === "NEEDS_SETUP" ? 1 : 0,
                        inProgress: billingState.onboardingStatus === "IN_PROGRESS" ? 1 : 0,
                        paidActive: billingState.onboardingStatus === "ACTIVE" ? 1 : 0,
                        pastDue: 0,
                        noProviderKeys: orgKeys.length === 0 ? 1 : 0,
                    },
                    organizations: [{
                        id: orgId,
                        orgRef: "org-e2e-",
                        slug,
                        createdAt: new Date().toISOString(),
                        billing: {
                            planTier: billingState.planTier,
                            status: billingState.status,
                            seatLimit: billingState.seatLimit,
                            onboardingStatus: billingState.onboardingStatus,
                            opsContactEmail: billingState.opsContactEmail,
                            intakeSubmittedAt: billingState.intakeSubmittedAt,
                            estimatedReadyAt: billingState.estimatedReadyAt,
                            activatedAt: billingState.activatedAt,
                            intake: billingState.intake,
                            opsNotes: billingState.opsNotes,
                        },
                        readiness: {
                            hasProviderKey: orgKeys.length > 0,
                            embeddingsMode: (orgPolicies.embeddings as { mode?: string })?.mode || "lexical_only",
                            provisioningStatus: "PENDING_DEDICATED_TEI",
                            hasOpsManagedTei: false,
                            hasPrivateTei: Boolean((orgPolicies.embeddings as { privateTeiUrl?: string | null })?.privateTeiUrl),
                            membersCount: 1,
                            invitesCount: orgInvites.length,
                            teamsCount: orgTeams.length,
                            projectsCount: orgProjects.length,
                        },
                    }],
                },
            }))
        )
        await page.route(`**/api/v1/admin/orgs/${orgId}/billing`, (route) => {
            const body = route.request().postDataJSON() || {}
            if (body.onboardingStatus) {
                billingState.onboardingStatus = body.onboardingStatus
                if (body.onboardingStatus === "ACTIVE") {
                    billingState.activatedAt = new Date().toISOString()
                }
            }
            if (body.planTier) billingState.planTier = body.planTier
            if (body.status) billingState.status = body.status
            return route.fulfill(json({
                success: true,
                data: {
                    billing: {
                        planTier: billingState.planTier,
                        status: billingState.status,
                        seatLimit: billingState.seatLimit,
                        onboardingStatus: billingState.onboardingStatus,
                    },
                },
            }))
        })
        await page.route(`**/api/v1/admin/orgs/${orgId}/setup-invite`, (route) =>
            route.fulfill(json({
                success: true,
                data: { inviteUrl: "http://localhost:3001/org/invite#token=admin-setup-tok" },
            }, 201))
        )

        // 1. Sign in via /auth/login
        await page.goto("/auth/login")
        await page.getByLabel("Email").fill(MOCK_USER.email)
        await page.getByLabel("Password").fill("password123")
        await page.getByRole("button", { name: "Sign in", exact: true }).click()
        await expect(page).toHaveURL(/\/projects$/)

        // 2. Open Org Overview -> launch Onboarding Wizard -> submit setup request -> verify IN_PROGRESS banner
        await page.goto(`/org/${slug}`)
        await expect(page.getByText("Workspace setup")).toBeVisible()
        await expect(page.getByRole("link", { name: /Start setup wizard/i })).toBeVisible()
        await page.getByRole("link", { name: /Start setup wizard/i }).click()
        await expect(page).toHaveURL(new RegExp(`/org/${slug}/onboarding`))

        await page.getByPlaceholder("platform-team@acme-bio.com").fill("ops-lead@acme.test")
        for (let stepIdx = 1; stepIdx < 6; stepIdx += 1) {
            await page.getByRole("button", { name: "Continue", exact: true }).click()
        }
        const onboardingPost = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith(`/api/v1/organizations/${slug}/onboarding`))
        await page.getByRole("button", { name: /Submit setup request/i }).click()
        const onboardingPayload = (await onboardingPost).postDataJSON()
        expect(onboardingPayload.opsContactEmail).toBe("ops-lead@acme.test")
        expect(onboardingPayload).not.toHaveProperty("apiKeys")
        await expect(page.getByText(/Setup request received \(24-48h turnaround\)/i)).toBeVisible()

        await page.goto(`/org/${slug}`)
        await expect(page.getByText("Provisioning tailored environment")).toBeVisible()
        await expect(page.getByRole("link", { name: /Manage keys/i })).toBeVisible()

        // 3. Navigate via "Manage keys" to Settings -> AI Keys, store a Shared AI key, test Private TEI Server under Settings -> Servers, set Company Template as Org Default under Security & approvals, and inspect Audit log
        await page.getByRole("link", { name: /Manage keys/i }).click()
        await expect(page).toHaveURL(new RegExp(`/org/${slug}/settings/keys`))
        await page.getByLabel("Key label").fill("Org Gemini Key")
        await page.getByLabel("API key").fill("AIzaSyE2EMockKey12345")
        await page.getByRole("button", { name: "Store key" }).click()
        await expect(page.getByText("AIza...E2E9")).toBeVisible()

        await page.getByRole("link", { name: "Servers & indexing" }).click()
        await expect(page).toHaveURL(new RegExp(`/org/${slug}/settings/servers`))
        await page.getByLabel(/Private indexing server/i).check()
        await page.getByLabel("Server address").fill("https://tei.acme.test")
        await page.getByRole("button", { name: "Test connection" }).click()
        await expect(page.getByText(/Reachable at tei\.acme\.test/)).toBeVisible()

        await page.getByRole("link", { name: "Security & approvals" }).click()
        await expect(page).toHaveURL(new RegExp(`/org/${slug}/settings/security`))
        await page.getByLabel("Default format").selectOption(`tpl:${customTemplateId}`)
        await page.getByRole("button", { name: /Save security/i }).click()

        await page.getByRole("link", { name: "Audit log" }).click()
        await expect(page).toHaveURL(new RegExp(`/org/${slug}/settings/audit`))
        await expect(page.getByText("Org onboarding submitted")).toBeVisible()
        await expect(page.getByRole("button", { name: "Export JSON" })).toBeEnabled()

        // 4. Open Templates, test customizing a built-in standard, and launch "Use in document" from Company Template
        await page.goto(`/org/${slug}/templates`)
        await expect(page.getByText("Company GAMP 5 URS")).toBeVisible()
        await expect(page.getByText("User Requirements Specification (URS)")).toBeVisible()

        const customizeLinks = page.getByRole("link", { name: /Customize/i })
        await expect(customizeLinks.first()).toBeVisible()
        await customizeLinks.last().click()
        await expect(page).toHaveURL(new RegExp(`/org/${slug}/templates/new\\?from=urs`))
        await expect(page.locator('input[value*="User Requirements Specification (URS)"]')).toBeVisible()

        await page.goto(`/org/${slug}/templates`)
        await page.getByRole("link", { name: /Use in document/i }).first().click()
        await expect(page).toHaveURL(new RegExp(`/analysis/new\\?organizationId=${orgId}&templateId=${customTemplateId}`))
        await expect(page.getByText("Organization document")).toBeVisible()

        // Shared org AI key should be auto-selected in the AI model picker even though personal keys = []
        await expect(page.getByRole("combobox", { name: "AI model" })).toContainText("Gemini Org Shared")

        // Verify Output format has Company template selected and exposes built-in URS
        await page.getByRole("button", { name: "Analysis settings" }).click()
        await expect(page.getByRole("combobox").filter({ hasText: "Company GAMP 5 URS" })).toBeVisible()
        await page.keyboard.press("Escape")

        await page.getByPlaceholder("Describe what the system should do…").fill("Validated lab instrument tracking.")
        const analyzeReq = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/analyze"))
        await page.getByRole("button", { name: "Start analysis" }).click()
        expect((await analyzeReq).postDataJSON()).toMatchObject({
            organizationId: orgId,
            templateId: customTemplateId,
            settings: {
                modelName: "gemini-org-shared",
                templateId: customTemplateId,
            },
        })
        await expect(page).toHaveURL(/\/analysis\/draft-org-1$/)

        // 5. Create Team & Project inside the org
        await page.goto(`/org/${slug}/teams`)
        await page.getByLabel("New team name").fill("Validation QA")
        await page.getByRole("button", { name: "Create" }).first().click()
        await expect(page.getByText("Validation QA", { exact: true }).first()).toBeVisible()

        await page.getByLabel("New project name").fill("LIMS v4")
        await page.getByRole("button", { name: "Create" }).last().click()
        await expect(page.getByRole("link", { name: "LIMS v4" })).toBeVisible()

        // 6. Generate an Invite Link and redeem /org/invite#token=...
        await page.goto(`/org/${slug}/members`)
        await page.getByRole("button", { name: "Create invite link" }).click()
        await expect(page.getByText(/\/org\/invite#token=org-inv-e2e/)).toBeVisible()
        await page.goto("/org/invite#token=org-inv-e2e")
        await expect(page.getByText(/Joined Acme Bio E2E/i)).toBeVisible()

        // 7. Super Admin Org setups portal: inspect intake, mark active + generate 48h setup link
        await page.goto("/admin?tab=orgs")
        await expect(page.getByText(slug)).toBeVisible()
        await page.getByRole("button", { name: "Configure" }).click()
        await expect(page.getByText(/Submitted Onboarding Setup Request/i)).toBeVisible()
        await expect(page.getByText("ops-lead@acme.test")).toBeVisible()
        await page.getByRole("button", { name: "Mark Setup Active" }).click()
        await page.getByLabel("Admin recipient email").fill("lead@acme.test")
        await page.getByRole("button", { name: "Generate link" }).click()
        await expect(page.getByText(/admin-setup-tok/)).toBeVisible()
    })
})
