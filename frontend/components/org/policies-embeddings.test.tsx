import { describe, expect, it, vi, beforeEach } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import OrgServersSettingsPage from "@/app/(org)/org/[slug]/settings/servers/page"
import OrgSecuritySettingsPage from "@/app/(org)/org/[slug]/settings/security/page"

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

vi.mock("next/navigation", () => ({
    useParams: () => ({ slug: "acme-corp" }),
    usePathname: () => "/org/acme-corp/settings/servers",
}))
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => mockAuthFetch }))
vi.mock("@/lib/use-org-portal", () => ({
    useOrganizationDetail: () => ({
        organization: fixtures.org,
        organizations: [fixtures.org],
        loading: false,
        refresh: mockRefresh,
    }),
    useOrgQuery: () => ({
        data: undefined,
        mutate: vi.fn(),
    }),
}))
vi.mock("@/components/org/org-portal-shell", () => ({
    OrgPortalShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock("sonner", () => ({
    toast: { success: vi.fn(), error: vi.fn() },
}))

describe("OrgServersSettingsPage search indexing", () => {
    beforeEach(() => {
        mockAuthFetch.mockReset().mockResolvedValue(
            new Response(JSON.stringify({ keys: [], logs: [], organization: fixtures.org }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            })
        )
        mockRefresh.mockReset().mockResolvedValue(undefined)
    })

    it("explains a missing server in plain words and saves a private server", async () => {
        render(<OrgServersSettingsPage />)

        expect(screen.getByText("Search indexing")).toBeInTheDocument()
        // A server status means nothing while search is keyword-only.
        expect(screen.queryByText(/No indexing server is set up/)).not.toBeInTheDocument()
        expect(document.body).not.toHaveTextContent(/TEI|PENDING_|tsvector|pgvector|egress/)

        fireEvent.click(screen.getByRole("radio", { name: /Private indexing server/ }))
        expect(screen.getByRole("status")).toHaveTextContent("No indexing server is set up yet")

        const urlInput = screen.getByLabelText("Server address")
        const tokenInput = screen.getByLabelText("Access token")
        fireEvent.change(urlInput, { target: { value: "https://tei.vpc.acme.com" } })
        fireEvent.change(tokenInput, { target: { value: "tei-secret-token-123" } })

        const saveBtn = screen.getByRole("button", { name: "Save indexing choice" })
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

    it("offers your Gemini key, says the text goes to Google, and saves it as a third-party choice", async () => {
        render(<OrgServersSettingsPage />)
        const option = screen.getByRole("radio", { name: /Your Gemini key/ })
        expect(screen.getByText(/Document text is sent to Google/)).toBeInTheDocument()
        expect(screen.getByText(/Document text is sent to Cloudflare/)).toBeInTheDocument()
        fireEvent.click(option)
        fireEvent.click(screen.getByRole("button", { name: "Save indexing choice" }))

        await waitFor(() => {
            expect(mockAuthFetch.mock.calls.some((c) => c[1]?.method === "PUT")).toBe(true)
        })
        const putCall = mockAuthFetch.mock.calls.find((c) => c[1]?.method === "PUT")
        const payload = JSON.parse(putCall![1].body as string)
        expect(payload.policies.embeddings).toEqual(expect.objectContaining({
            mode: "org_byok_gemini",
            allowThirdPartyEmbeddings: true,
        }))
    })

    it("saves approval rules without touching indexing, and removes a stored token from a paused server", async () => {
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
            const securityView = render(<OrgSecuritySettingsPage />)
            fireEvent.click(screen.getByRole("button", { name: "Save security & standards" }))
            await waitFor(() => {
                expect(mockAuthFetch).toHaveBeenCalledWith(
                    expect.stringContaining("/organizations/acme-corp"),
                    expect.objectContaining({ method: "PUT" })
                )
            })
            const policyPut = mockAuthFetch.mock.calls.find((c) => c[1]?.method === "PUT")
            const policyPayload = JSON.parse(policyPut![1].body as string)
            expect(policyPayload.policies.embeddings).toBeUndefined()
            securityView.unmount()

            mockAuthFetch.mockClear()
            render(<OrgServersSettingsPage />)
            expect(screen.getByRole("status")).toHaveTextContent("is paused")
            fireEvent.click(screen.getByLabelText("Remove the stored token"))
            fireEvent.click(screen.getByRole("button", { name: "Save indexing choice" }))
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

    it("does not claim a server is active just because another mode reports ACTIVE", () => {
        const origEmbeddings = fixtures.org.policies.embeddings
        fixtures.org.policies.embeddings = { ...origEmbeddings, mode: "platform_hybrid", provisioningStatus: "ACTIVE" }
        try {
            render(<OrgServersSettingsPage />)
            fireEvent.click(screen.getByRole("radio", { name: /Private indexing server/ }))
            expect(screen.getByRole("status")).toHaveTextContent("No indexing server is set up yet")
        } finally {
            fixtures.org.policies.embeddings = origEmbeddings
        }
    })

    it("shows shared knowledge as on by default and saves it off when the owner unticks it", async () => {
        mockAuthFetch.mockClear()
        mockAuthFetch.mockResolvedValue(new Response(JSON.stringify({ status: "success", data: {} }), { status: 200 }))
        render(<OrgSecuritySettingsPage />)
        const box = screen.getByLabelText(/Let drafts learn from shared knowledge/) as HTMLInputElement
        expect(box.checked).toBe(true)
        fireEvent.click(box)
        fireEvent.click(screen.getByRole("button", { name: "Save security & standards" }))
        await waitFor(() => expect(mockAuthFetch.mock.calls.some((c) => c[1]?.method === "PUT")).toBe(true))
        const put = mockAuthFetch.mock.calls.find((c) => c[1]?.method === "PUT")
        expect(JSON.parse(put![1].body as string).policies.allowSharedKnowledge).toBe(false)
    })
})
