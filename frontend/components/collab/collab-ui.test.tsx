import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import * as React from "react";
import * as Y from "yjs";
import { hydrateYDocFromResultJson } from "@/lib/contracts/collab";
import { FormatResults } from "@/components/analysis/format-results";
import { CollabPresenceBar } from "@/components/collab/collab-presence-bar";
import { ShareProjectDialog } from "@/components/collab/share-project-dialog";
import { ReviewCommentsSheet } from "@/components/collab/review-comments-sheet";
import type { AnalysisComment } from "@/lib/collab/collab-api";
import { getFormatSpec } from "@/lib/formats";

const agileSpec = getFormatSpec("agile-prd");
const volereSpec = getFormatSpec("volere");

describe("v4.5 Collaborative Frontend UI", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("supports live co-editing across non-IEEE formats (Agile PRD) and displays peer indicators", async () => {
        const doc = hydrateYDocFromResultJson(
            new Y.Doc(),
            {
                formatId: "agile-prd",
                projectTitle: "Mobile Wallet",
                overview: { vision: "Fast checkout wallet", problem: "Slow legacy checkout" },
                userStories: [
                    { role: "Shopper", action: "pay via QR", benefit: "checkout takes 2s", acceptanceCriteria: ["Sub-second receipt"] },
                ],
            },
            "agile-prd",
        );

        const onFocusSection = vi.fn();
        render(
            <FormatResults
                spec={agileSpec}
                data={{
                    overview: { vision: "Fast checkout wallet", problem: "Slow legacy checkout" },
                    userStories: [{ role: "Shopper", action: "pay via QR", benefit: "checkout takes 2s" }],
                }}
                collabDoc={doc}
                canEdit={true}
                peers={[
                    {
                        userId: "u2",
                        name: "Alice",
                        initials: "AL",
                        color: "#2563EB",
                        role: "EDITOR",
                        tabId: "t2",
                        activeSectionId: "overview",
                        editingLabel: "Overview",
                        status: "editing",
                        updatedAt: Date.now(),
                    },
                ]}
                onFocusSection={onFocusSection}
            />,
        );

        expect(screen.getByText("Alice editing")).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: /Edit live/i }));

        const visionTextarea = screen.getByDisplayValue("Fast checkout wallet") as HTMLTextAreaElement;
        fireEvent.focus(visionTextarea);
        expect(onFocusSection).toHaveBeenCalledWith("overview", "Vision");

        fireEvent.change(visionTextarea, { target: { value: "Instant QR checkout wallet" } });
        expect(((doc.getMap("srs").get("overview") as Y.Map<unknown>).get("vision") as Y.Text).toString()).toBe(
            "Instant QR checkout wallet",
        );
    });

    it("renders CollabPresenceBar states and Undo/Redo callbacks cleanly", () => {
        const onUndo = vi.fn();
        const onRedo = vi.fn();
        const onOpenShare = vi.fn();

        render(
            <CollabPresenceBar
                peers={[
                    {
                        userId: "u1",
                        name: "Aniket",
                        initials: "AN",
                        color: "#059669",
                        role: "OWNER",
                        tabId: "t1",
                        status: "editing",
                        editingLabel: "Introduction",
                        updatedAt: Date.now(),
                    },
                ]}
                currentUserId="u1"
                syncStatus="live"
                role="OWNER"
                canEdit={true}
                canUndo={true}
                canRedo={false}
                onUndo={onUndo}
                onRedo={onRedo}
                onOpenShare={onOpenShare}
            />,
        );

        expect(screen.getByText("Live")).toBeInTheDocument();
        expect(screen.getByText("AN")).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "Undo edit" }));
        expect(onUndo).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole("button", { name: "Share" }));
        expect(onOpenShare).toHaveBeenCalledTimes(1);
    });

    it("ShareProjectDialog loads members and creates copyable fragment invite links", async () => {
        const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
            if (url.endsWith("/projects/p1/members")) {
                return new Response(
                    JSON.stringify({
                        success: true,
                        data: {
                            myRole: "OWNER",
                            owner: { id: "u1", name: "Owner User", email: "owner@example.com", role: "OWNER" },
                            members: [],
                            pendingInvites: [],
                        },
                    }),
                    { status: 200, headers: { "Content-Type": "application/json" } },
                );
            }
            if (url.endsWith("/projects/p1/invites") && init?.method === "POST") {
                return new Response(
                    JSON.stringify({
                        success: true,
                        data: {
                            invite: { id: "inv-1", role: "EDITOR", expiresAt: new Date().toISOString(), createdAt: new Date().toISOString() },
                            inviteUrl: "https://app.example.com/projects/invite#secretToken123",
                        },
                    }),
                    { status: 201, headers: { "Content-Type": "application/json" } },
                );
            }
            return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
        });

        Object.assign(navigator, {
            clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
        });

        render(
            <ShareProjectDialog
                projectId="p1"
                projectName="Demo Project"
                token="jwt-1"
                authFetch={mockFetch}
                open={true}
                onOpenChange={vi.fn()}
            />,
        );

        await waitFor(() => expect(screen.getByText("Owner User")).toBeInTheDocument());

        fireEvent.click(screen.getByRole("button", { name: "Create" }));
        await waitFor(() =>
            expect(screen.getByText("https://app.example.com/projects/invite#secretToken123")).toBeInTheDocument(),
        );
    });

    it("supports live Yjs editing of Mermaid diagrams and additionalDiagrams in non-IEEE formats", () => {
        const doc = hydrateYDocFromResultJson(
            new Y.Doc(),
            {
                formatId: "volere",
                projectTitle: "Wallet Diagrams",
                appendices: {
                    analysisModels: {
                        flowchartDiagram: { code: "graph TD; A-->B;", caption: "Checkout Flow" },
                    },
                },
            },
            "volere",
        );

        render(
            <FormatResults
                spec={volereSpec}
                data={{
                    appendices: {
                        analysisModels: {
                            flowchartDiagram: { code: "graph TD; A-->B;", caption: "Checkout Flow" },
                        },
                    },
                }}
                collabDoc={doc}
                canEdit={true}
                peers={[]}
                onFocusSection={vi.fn()}
            />,
        );

        fireEvent.click(screen.getByRole("button", { name: /Edit live/i }));
        const flowchartInput = screen.getByLabelText("Flowchart Mermaid code") as HTMLTextAreaElement;
        fireEvent.change(flowchartInput, { target: { value: "graph TD; Start-->Pay-->Receipt;" } });

        const flowMap = ((doc.getMap("srs").get("appendices") as Y.Map<unknown>)
            .get("analysisModels") as Y.Map<unknown>)
            .get("flowchartDiagram") as Y.Map<unknown>;
        expect((flowMap.get("code") as Y.Text).toString()).toBe("graph TD; Start-->Pay-->Receipt;");

        fireEvent.click(screen.getByRole("button", { name: /Add Analysis Model Diagram/i }));
        const addTitleInput = screen.getByLabelText("Additional diagram 1 title") as HTMLInputElement;
        expect(addTitleInput.value).toBe("State Machine");
        const addTypeSelect = screen.getByLabelText("Additional diagram 1 type") as HTMLSelectElement;
        expect(addTypeSelect.value).toBe("stateDiagram-v2");
        fireEvent.change(addTypeSelect, { target: { value: "C4Context" } });
        expect(addTypeSelect.value).toBe("C4Context");
    });

    it("renders ReviewCommentsSheet, creates threads, replies, resolves/reopens, shows ORPHANED notice, and locks VIEWER", async () => {
        let threads: AnalysisComment[] = [
            {
                id: "c-open",
                analysisId: "a-1",
                parentId: null,
                sectionId: "overview",
                fieldPath: null,
                anchorQuote: "Fast checkout wallet",
                anchorStartRel: "relA",
                anchorEndRel: "relB",
                anchorEpoch: "epoch-1",
                body: "Add fallback offline timeout.",
                status: "OPEN",
                authorId: "u1",
                authorName: "Aniket",
                resolvedById: null,
                resolvedByName: null,
                resolvedAt: null,
                createdAt: "2026-11-30T10:00:00.000Z",
                updatedAt: "2026-11-30T10:00:00.000Z",
                replies: [],
            },
            {
                id: "c-orphan",
                analysisId: "a-1",
                parentId: null,
                sectionId: "userStories",
                fieldPath: null,
                anchorQuote: "Legacy quote",
                anchorStartRel: "relOld",
                anchorEndRel: "relOld2",
                anchorEpoch: "epoch-0",
                body: "Verify story priority.",
                status: "ORPHANED",
                authorId: "u2",
                authorName: "Alice",
                resolvedById: null,
                resolvedByName: null,
                resolvedAt: null,
                createdAt: "2026-11-30T09:00:00.000Z",
                updatedAt: "2026-11-30T09:00:00.000Z",
                replies: [],
            },
        ];

        const authFetch = vi.fn(async (url: string, init?: RequestInit) => {
            const method = init?.method || "GET";
            if (url.endsWith("/comments") && method === "GET") {
                return new Response(JSON.stringify({ success: true, data: { comments: threads } }), { status: 200 });
            }
            if (url.endsWith("/comments") && method === "POST") {
                const payload = JSON.parse(String(init?.body || "{}"));
                const created: AnalysisComment = {
                    id: `c-${threads.length + 1}`,
                    analysisId: "a-1",
                    parentId: payload.parentId || null,
                    sectionId: payload.sectionId || "overview",
                    fieldPath: null,
                    anchorQuote: payload.anchorQuote || null,
                    anchorStartRel: null,
                    anchorEndRel: null,
                    anchorEpoch: payload.anchorEpoch || null,
                    body: payload.body,
                    status: "OPEN",
                    authorId: "u1",
                    authorName: "Aniket",
                    resolvedById: null,
                    resolvedByName: null,
                    resolvedAt: null,
                    createdAt: "2026-11-30T11:00:00.000Z",
                    updatedAt: "2026-11-30T11:00:00.000Z",
                    replies: [],
                };
                if (payload.parentId) {
                    threads = threads.map((t) =>
                        t.id === payload.parentId ? { ...t, replies: [...t.replies, created] } : t,
                    );
                } else {
                    threads = [...threads, created];
                }
                return new Response(JSON.stringify({ success: true, data: { comment: created } }), { status: 201 });
            }
            if (url.includes("/comments/c-open") && method === "PATCH") {
                const payload = JSON.parse(String(init?.body || "{}"));
                threads = threads.map((t) =>
                    t.id === "c-open" ? { ...t, ...payload, resolvedByName: "Aniket" } : t,
                );
                return new Response(
                    JSON.stringify({ success: true, data: { comment: threads.find((t) => t.id === "c-open") } }),
                    { status: 200 },
                );
            }
            return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
        });

        const onOpenCountChange = vi.fn();
        const { rerender } = render(
            <ReviewCommentsSheet
                open={true}
                onOpenChange={vi.fn()}
                analysisId="a-1"
                token="tok"
                authFetch={authFetch}
                currentUserId="u1"
                role="EDITOR"
                canEdit={true}
                isFinalized={false}
                docEpoch="epoch-1"
                commentsVersion={0}
                sections={[
                    { id: "overview", label: "1. Overview" },
                    { id: "userStories", label: "2. User Stories" },
                ]}
                onOpenCountChange={onOpenCountChange}
            />,
        );

        await waitFor(() => expect(screen.getByText("Add fallback offline timeout.")).toBeInTheDocument());
        expect(screen.getByText(/Original text anchor moved after an epoch reset/i)).toBeInTheDocument();
        expect(onOpenCountChange).toHaveBeenCalledWith(1);

        // Post new comment
        fireEvent.change(screen.getByPlaceholderText("Add a review comment for collaborators..."), {
            target: { value: "Confirm webhook idempotency key." },
        });
        fireEvent.click(screen.getByRole("button", { name: /Post comment/i }));
        await waitFor(() => expect(screen.getByText("Confirm webhook idempotency key.")).toBeInTheDocument());

        // Reply on root thread
        fireEvent.click(screen.getAllByRole("button", { name: /Reply/i })[0]);
        fireEvent.change(screen.getByPlaceholderText("Write a reply..."), {
            target: { value: "Targeting 5s timeout." },
        });
        fireEvent.click(screen.getByRole("button", { name: /Post reply/i }));
        await waitFor(() => expect(screen.getByText("Targeting 5s timeout.")).toBeInTheDocument());

        // Resolve c-open
        fireEvent.click(screen.getAllByRole("button", { name: /^Resolve$/i })[0]);
        await waitFor(() => expect(screen.getByRole("button", { name: /^Reopen$/i })).toBeInTheDocument());

        // Re-render as VIEWER -> composer disabled/hidden with read-only notice
        rerender(
            <ReviewCommentsSheet
                open={true}
                onOpenChange={vi.fn()}
                analysisId="a-1"
                token="tok"
                authFetch={authFetch}
                currentUserId="u3"
                role="VIEWER"
                canEdit={false}
                isFinalized={false}
                docEpoch="epoch-1"
                commentsVersion={0}
                sections={[{ id: "overview", label: "1. Overview" }]}
            />,
        );
        expect(screen.getByText(/Viewers can read review threads/i)).toBeInTheDocument();
    });
});
