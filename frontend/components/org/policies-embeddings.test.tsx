import { describe, expect, it, vi, beforeEach } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import OrgPoliciesKeysAuditPage from "@/app/(org)/org/[slug]/policies/page"

const mockAuthFetch = vi.fn()
const mockRefresh = vi.fn()

const fixtures = vi.hoisted(() => ({
    org: {
        id: "org-1",
        name: "Acme Corp",
        slug: "acme-corp",
        domain: "acme.com",
        ownerId: "user-1",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        myRole: "OWNER",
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
        policies: {
            defaultFormatId: "ieee830",
            requireOrgProviderKeys: false,
            baselineRulesByCategory: {},
            embeddings: {
                mode: "lexical_only",
                provisioningStatus: "PENDING_DEDICATED_TEI",
                privateTeiUrl: null as string | null,
                opsManagedTeiUrl: null as string | null,
                hasPrivateTeiToken: false,
                maskedTeiToken: null as string | null,
            },
        },
    },
}))

vi.mock("next/navigation", () => ({ useParams: () => ({ slug: "acme-corp" }) }))
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => mockAuthFetch }))
vi.mock("@/lib/use-org-portal", () => ({
    useOrganizationDetail: () => ({
        organization: fixtures.org,
        organizations: [fixtures.org],
        loading: false,
        refresh: mockRefresh,
    }),
}))
vi.mock("@/components/org/org-portal-shell", () => ({
    OrgPortalShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock("sonner", () => ({
    toast: { success: vi.fn(), error: vi.fn() },
}))

describe("OrgPoliciesKeysAuditPage — Data residency & embeddings", () => {
    beforeEach(() => {
        mockAuthFetch.mockReset().mockResolvedValue(
            new Response(JSON.stringify({ keys: [], logs: [], organization: fixtures.org }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            })
        )
        mockRefresh.mockReset().mockResolvedValue(undefined)
    })

    it("shows PENDING_DEDICATED_TEI by default and saves zero_third_party_tei endpoint config", async () => {
        render(<OrgPoliciesKeysAuditPage />)

        expect(screen.getByText("Data residency & embeddings")).toBeInTheDocument()
        expect(screen.getByText("PENDING_DEDICATED_TEI")).toBeInTheDocument()

        const teiRadio = screen.getByRole("radio", { name: /Zero 3rd-Party Dedicated TEI/i })
        fireEvent.click(teiRadio)

        const urlInput = screen.getByLabelText("Private TEI Endpoint URL")
        const tokenInput = screen.getByLabelText("TEI Bearer Token")
        fireEvent.change(urlInput, { target: { value: "https://tei.vpc.acme.com" } })
        fireEvent.change(tokenInput, { target: { value: "tei-secret-token-123" } })

        const saveBtn = screen.getByRole("button", { name: "Save embedding policy" })
        fireEvent.click(saveBtn)

        await waitFor(() => {
            expect(mockAuthFetch).toHaveBeenCalledWith(
                expect.stringContaining("/organizations/acme-corp"),
                expect.objectContaining({
                    method: "PUT",
                    body: expect.stringContaining("zero_third_party_tei"),
                })
            )
        })

        const putCall = mockAuthFetch.mock.calls.find((c) => c[1]?.method === "PUT")
        expect(putCall).toBeDefined()
        const payload = JSON.parse(putCall![1].body as string)
        expect(payload.policies.embeddings).toEqual(
            expect.objectContaining({
                mode: "zero_third_party_tei",
                privateTeiUrl: "https://tei.vpc.acme.com",
                privateTeiToken: "tei-secret-token-123",
                allowThirdPartyEmbeddings: false,
            })
        )
    })

    it("saves Standards and approval independently without submitting embeddings, and supports SUSPENDED + token clearing", async () => {
        const origEmbeddings = fixtures.org.policies.embeddings
        fixtures.org.policies.embeddings = {
            mode: "zero_third_party_tei",
            provisioningStatus: "SUSPENDED",
            privateTeiUrl: "https://tei.vpc.acme.com",
            opsManagedTeiUrl: null,
            hasPrivateTeiToken: true,
            maskedTeiToken: "tei-••••23",
        }

        try {
            render(<OrgPoliciesKeysAuditPage />)
            expect(screen.getByText("SUSPENDED")).toBeInTheDocument()

            fireEvent.click(screen.getByRole("button", { name: "Save policy" }))
            await waitFor(() => {
                expect(mockAuthFetch).toHaveBeenCalledWith(
                    expect.stringContaining("/organizations/acme-corp"),
                    expect.objectContaining({ method: "PUT" })
                )
            })
            const policyPut = mockAuthFetch.mock.calls.find((c) => c[1]?.method === "PUT")
            const policyPayload = JSON.parse(policyPut![1].body as string)
            expect(policyPayload.policies.embeddings).toBeUndefined()

            mockAuthFetch.mockClear()
            fireEvent.click(screen.getByLabelText("Clear stored TEI bearer token"))
            fireEvent.click(screen.getByRole("button", { name: "Save embedding policy" }))
            await waitFor(() => {
                expect(mockAuthFetch).toHaveBeenCalledWith(
                    expect.stringContaining("/organizations/acme-corp"),
                    expect.objectContaining({ method: "PUT" })
                )
            })
            const embPut = mockAuthFetch.mock.calls.find((c) => c[1]?.method === "PUT")
            const embPayload = JSON.parse(embPut![1].body as string)
            expect(embPayload.policies.embeddings.clearPrivateTeiToken).toBe(true)
        } finally {
            fixtures.org.policies.embeddings = origEmbeddings
        }
    })
})
