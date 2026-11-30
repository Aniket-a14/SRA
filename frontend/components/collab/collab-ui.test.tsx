import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import * as React from "react";
import * as Y from "yjs";
import { hydrateYDocFromResultJson } from "@/lib/contracts/collab";
import { FormatResults } from "@/components/analysis/format-results";
import { CollabPresenceBar } from "@/components/collab/collab-presence-bar";
import { ShareProjectDialog } from "@/components/collab/share-project-dialog";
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
        expect(addTitleInput.value).toBe("New Model");
    });
});
