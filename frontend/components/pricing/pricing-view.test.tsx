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

        // Annual default: $0, $15, $39
        expect(screen.getByText("$0")).toBeTruthy();
        expect(screen.getByText("$15")).toBeTruthy();
        expect(screen.getByText("$39")).toBeTruthy();

        fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
        expect(screen.getByText("$19")).toBeTruthy();
        expect(screen.getByText("$49")).toBeTruthy();
    });

    it("routes Organization CTA to self-serve org registration and supports Dodo checkout URL overrides", () => {
        render(<PricingView />);

        const orgLink = screen.getByRole("link", { name: /Create Organization workspace/i });
        expect(orgLink.getAttribute("href")).toBe("/auth/login?mode=org&action=register");

        const teamTier = PRICING_TIERS.find((t) => t.id === "team")!;
        const fallback = resolveTierAction({ ...teamTier, checkoutUrls: {} }, "monthly");
        expect(fallback).toEqual({ href: "/auth/signup", external: false, checkoutConfigured: false });

        const configured = resolveTierAction(
            {
                ...teamTier,
                checkoutUrls: {
                    monthly: "https://checkout.dodopayments.com/buy/team-m",
                    annual: "https://checkout.dodopayments.com/buy/team-a",
                },
            },
            "annual"
        );
        expect(configured).toEqual({
            href: "https://checkout.dodopayments.com/buy/team-a",
            external: true,
            checkoutConfigured: true,
        });
    });
});
