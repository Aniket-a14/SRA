import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useAnalysesList } from "./use-analyses-list";

const mockUseSWR = vi.fn();

vi.mock("swr", () => ({
    default: (...args: unknown[]) => mockUseSWR(...args),
}));
vi.mock("@/lib/auth-context", () => ({
    useAuth: () => ({ token: "jwt-1" }),
}));
vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => vi.fn(),
}));

describe("useAnalysesList adaptive polling", () => {
    beforeEach(() => {
        mockUseSWR.mockReset();
        mockUseSWR.mockReturnValue({ data: [], error: undefined, mutate: vi.fn(), isValidating: false });
    });

    it("stops polling when idle and polls only while an analysis is active", () => {
        renderHook(() => useAnalysesList({ activePollIntervalMs: 5000 }));
        const config = mockUseSWR.mock.calls[0][2] as {
            refreshInterval: (data: Array<{ status?: string }>) => number;
            dedupingInterval: number;
        };

        expect(config.dedupingInterval).toBe(5000);
        expect(config.refreshInterval([{ status: "COMPLETED" }, { status: "FAILED" }])).toBe(0);
        expect(config.refreshInterval([{ status: "COMPLETED" }, { status: "IN_PROGRESS" }])).toBe(5000);
        expect(config.refreshInterval([{ status: "PENDING" }])).toBe(5000);
    });

    it("disables refreshInterval when enablePolling is false", () => {
        renderHook(() => useAnalysesList({ enablePolling: false }));
        const config = mockUseSWR.mock.calls[0][2] as { refreshInterval: number };
        expect(config.refreshInterval).toBe(0);
    });
});
