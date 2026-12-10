import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PricingView } from "@/components/pricing/pricing-view";
import { PRICING_TIERS, resolveTierAction } from "@/content/pricing";

vi.mock("next/link", () => ({
    default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
        <a href={href} {...props}>{children}</a>
    ),
}));

describe("PricingView & Pricing Catalog", () => {
    it("renders Personal ($0 free forever), Team, and Organization tiers with Monthly/Annual toggle", () => {
        render(<PricingView />);

        expect(screen.getByRole("heading", { name: "Personal" })).toBeTruthy();
        expect(screen.getByRole("heading", { name: "Team" })).toBeTruthy();
        expect(screen.getByRole("heading", { name: "Organization" })).toBeTruthy();

        // Annual default: Personal $0, Team $15, Organization is priced to the customer
        expect(screen.getByText("$0")).toBeTruthy();
        expect(screen.getByText("$15")).toBeTruthy();
        expect(screen.getByText("Custom")).toBeTruthy();

        fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
        expect(screen.getByText("$19")).toBeTruthy();
        expect(screen.getByText("Custom")).toBeTruthy();
        expect(screen.queryByText("$49")).toBeNull();
        expect(screen.queryByText("$39")).toBeNull();
    });

    it("states the daily limit on Personal and no limit on Team and Organization", () => {
        const byId = (id: string) => PRICING_TIERS.find((t) => t.id === id)!;
        expect(byId("personal").highlights[0]).toMatch(/3 analyses a day/);
        expect(byId("team").highlights[0]).toMatch(/unlimited analyses/i);
        expect(byId("organization").highlights.join(" ")).toMatch(/unlimited analyses/i);
        expect(byId("organization").customPriceLabel).toBe("Custom");
        expect(byId("organization").highlights.join(" ")).toMatch(/7 day free trial/);
        expect(byId("organization").priceNote).toMatch(/7 day free trial/);
        // A fixed-price checkout would contradict "priced to your needs".
        expect(byId("organization").upgradePath).toBeUndefined();
    });

    it("routes Organization to self-serve registration and Team to the in-app upgrade for the chosen cycle", () => {
        render(<PricingView />);

        const orgLink = screen.getByRole("link", { name: /Create Organization workspace/i });
        expect(orgLink.getAttribute("href")).toBe("/auth/login?mode=org&action=register");

        // Annual is the default cycle; switching updates the Team link.
        const teamLink = () => screen.getByRole("link", { name: /Get started with Team/i });
        expect(teamLink().getAttribute("href")).toBe("/settings/upgrade?cycle=annual");
        expect(teamLink().getAttribute("target")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
        expect(teamLink().getAttribute("href")).toBe("/settings/upgrade?cycle=monthly");

        const personal = PRICING_TIERS.find((t) => t.id === "personal")!;
        expect(resolveTierAction(personal, "monthly")).toEqual({ href: personal.fallbackHref });
    });
});
