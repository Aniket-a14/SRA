import { beforeEach, describe, expect, it } from "vitest";
import {
    clearAccountMode,
    modeForDestination,
    organizationModeRoute,
    readAccountMode,
    writeAccountMode,
} from "@/lib/account-mode";

describe("account mode", () => {
    beforeEach(() => window.localStorage.clear());

    it("follows where sign-in lands", () => {
        for (const path of ["/org", "/org/acme", "/org/acme/documents", "/org?x=1", "/org/invite"]) {
            expect(modeForDestination(path)).toBe("organization");
        }
        for (const path of ["/projects", "/analysis/new", "/organizer", "/teams/invite"]) {
            expect(modeForDestination(path)).toBe("studio");
        }
    });

    it("is stored, read back and cleared", () => {
        expect(readAccountMode()).toBeNull();
        writeAccountMode("organization");
        expect(readAccountMode()).toBe("organization");
        clearAccountMode();
        expect(readAccountMode()).toBeNull();
    });

    it("sends an organization session away from personal and team lists", () => {
        expect(organizationModeRoute("/projects", "", "acme")).toEqual({ kind: "redirect", to: "/org/acme/teams" });
        expect(organizationModeRoute("/teams", "", "acme")).toEqual({ kind: "redirect", to: "/org/acme/teams" });
        expect(organizationModeRoute("/teams/t1", "", "acme")).toEqual({ kind: "redirect", to: "/org/acme/teams" });
        expect(organizationModeRoute("/analysis", "", "acme")).toEqual({ kind: "redirect", to: "/org/acme/documents" });
        expect(organizationModeRoute("/projects", "", null)).toEqual({ kind: "redirect", to: "/org" });
    });

    it("keeps documents, projects and settings, inside the organization frame", () => {
        for (const path of ["/settings", "/analysis/a1", "/analysis/compare", "/projects/p1"]) {
            expect(organizationModeRoute(path, "", "acme")).toEqual({ kind: "frame" });
        }
        expect(organizationModeRoute("/analysis/new", "?projectId=p1", "acme")).toEqual({ kind: "frame" });
        // With no target it would create a personal document.
        expect(organizationModeRoute("/analysis/new", "", "acme")).toEqual({ kind: "redirect", to: "/org/acme/teams" });
    });

    it("lets a team or project invite move the session to the studio", () => {
        expect(organizationModeRoute("/teams/invite", "", "acme")).toEqual({ kind: "studio" });
        expect(organizationModeRoute("/projects/invite", "", "acme")).toEqual({ kind: "studio" });
    });
});
