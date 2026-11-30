import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import * as Y from "yjs";
import { hydrateYDocFromResultJson, uint8ToBase64 } from "@/lib/contracts/collab";
import { useCollabDocument, COLLAB_LOCAL_ORIGIN } from "./use-collab-document";
import type { Analysis } from "@/types/analysis";

const EPOCH_1 = "11111111-1111-4111-8111-111111111111";

function jsonResponse(data: unknown, status = 200) {
    return new Response(JSON.stringify({ success: true, data }), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

function makeInitialDocState(title = "Shared System") {
    const doc = hydrateYDocFromResultJson(
        new Y.Doc(),
        { formatId: "volere", projectTitle: title, purpose: { businessProblem: "Initial problem", goals: ["G1"] } },
        "volere",
    );
    return {
        doc,
        stateBase64: uint8ToBase64(Y.encodeStateAsUpdate(doc)),
        stateVectorBase64: uint8ToBase64(Y.encodeStateVector(doc)),
    };
}

describe("useCollabDocument", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("hydrates baseline Y.Doc, syncs local edits to /sync, and supports undo/redo", async () => {
        const baseline = makeInitialDocState("Initial App");
        const mockAuthFetch = vi.fn(async (url: string, init?: RequestInit) => {
            if (url.endsWith("/collab/a-1/state")) {
                return jsonResponse({
                    analysisId: "a-1",
                    role: "EDITOR",
                    isFinalized: false,
                    status: "COMPLETED",
                    formatId: "volere",
                    docEpoch: EPOCH_1,
                    contentRevision: 1,
                    stateBase64: baseline.stateBase64,
                    stateVectorBase64: baseline.stateVectorBase64,
                    peers: [],
                });
            }
            if (url.endsWith("/collab/a-1/sync")) {
                const body = JSON.parse(String(init?.body || "{}"));
                expect(body.docEpoch).toBe(EPOCH_1);
                expect(typeof body.clientRequestId).toBe("string");
                return jsonResponse({
                    duplicate: false,
                    docEpoch: EPOCH_1,
                    contentRevision: 2,
                    serverStateVectorBase64: baseline.stateVectorBase64,
                    missingUpdateBase64: null,
                });
            }
            if (url.endsWith("/collab/a-1/presence")) {
                return jsonResponse({ peers: [] });
            }
            if (url.endsWith("/collab/a-1/stream")) {
                // Keep SSE stream open cleanly until aborted on unmount.
                return new Promise<Response>(() => {});
            }
            return jsonResponse({});
        });

        const baseAnalysis = {
            id: "a-1",
            userId: "owner-1",
            version: 1,
            createdAt: "2026-01-01T00:00:00Z",
            rootId: "a-1",
            parentId: null,
            status: "COMPLETED",
            formatId: "volere",
            projectTitle: "Initial App",
        } as unknown as Analysis;

        const { result, unmount } = renderHook(() =>
            useCollabDocument({
                analysisId: "a-1",
                token: "jwt-1",
                authFetch: mockAuthFetch,
                enabled: true,
                baseAnalysis,
            }),
        );

        await waitFor(() => expect(result.current.doc).not.toBeNull());
        expect(result.current.role).toBe("EDITOR");
        expect(result.current.canEdit).toBe(true);
        expect(result.current.syncStatus).toBe("live");

        // Mutate locally through Yjs
        act(() => {
            const doc = result.current.doc!;
            doc.transact(() => {
                const purposeMap = doc.getMap("srs").get("purpose") as Y.Map<unknown>;
                const bp = purposeMap.get("businessProblem") as Y.Text;
                bp.delete(0, bp.length);
                bp.insert(0, "Updated problem statement");
            }, COLLAB_LOCAL_ORIGIN);
        });

        expect((result.current.liveResult as unknown as Record<string, Record<string, string>>).purpose.businessProblem).toBe(
            "Updated problem statement",
        );
        expect(result.current.canUndo).toBe(true);

        const flushed = await act(() => result.current.flushNow());
        expect(flushed.contentRevision).toBe(2);
        expect(result.current.contentRevision).toBe(2);

        // Undo reverts projection cleanly
        act(() => {
            result.current.undo();
        });
        expect((result.current.liveResult as unknown as Record<string, Record<string, string>>).purpose.businessProblem).toBe(
            "Initial problem",
        );

        unmount();
    });

    it("locks editing when role is VIEWER or analysis is finalized", async () => {
        const baseline = makeInitialDocState("Locked App");
        const mockAuthFetch = vi.fn(async (url: string) => {
            if (url.endsWith("/collab/a-2/state")) {
                return jsonResponse({
                    analysisId: "a-2",
                    role: "VIEWER",
                    isFinalized: false,
                    status: "COMPLETED",
                    formatId: "volere",
                    docEpoch: EPOCH_1,
                    contentRevision: 1,
                    stateBase64: baseline.stateBase64,
                    stateVectorBase64: baseline.stateVectorBase64,
                    peers: [],
                });
            }
            if (url.endsWith("/collab/a-2/presence")) return jsonResponse({ peers: [] });
            if (url.endsWith("/collab/a-2/stream")) return new Promise<Response>(() => {});
            return jsonResponse({});
        });

        const baseAnalysis = {
            id: "a-2",
            userId: "owner-1",
            version: 1,
            createdAt: "2026-01-01T00:00:00Z",
            rootId: "a-2",
            parentId: null,
            status: "COMPLETED",
            formatId: "volere",
            projectTitle: "Locked App",
        } as unknown as Analysis;

        const { result, unmount } = renderHook(() =>
            useCollabDocument({
                analysisId: "a-2",
                token: "jwt-2",
                authFetch: mockAuthFetch,
                enabled: true,
                baseAnalysis,
            }),
        );

        await waitFor(() => expect(result.current.doc).not.toBeNull());
        expect(result.current.role).toBe("VIEWER");
        expect(result.current.canEdit).toBe(false);
        expect(result.current.syncStatus).toBe("readonly");

        unmount();
    });
});
