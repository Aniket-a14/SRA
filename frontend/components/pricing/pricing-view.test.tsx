import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PricingView } from "@/components/pricing/pricing-view";
import { PRICING_COMPARISON, PRICING_FAQS, PRICING_TIERS, resolveTierAction } from "@/content/pricing";

vi.mock("next/link", () => ({
    default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
        <a href={href} {...props}>{children}</a>
    ),
}));

describe("PricingView & Pricing Catalog", () => {
    it("renders Personal ($0), Pro ($12/$10), Team ($49/$39), and Organization tiers with Monthly/Annual toggle", () => {
        render(<PricingView />);

        expect(screen.getByRole("heading", { name: "Personal" })).toBeTruthy();
        expect(screen.getByRole("heading", { name: "Pro" })).toBeTruthy();
        expect(screen.getByRole("heading", { name: "Team" })).toBeTruthy();
        expect(screen.getByRole("heading", { name: "Organization" })).toBeTruthy();

        // Annual default: Personal $0, Pro $10, Team $39, Organization starts at $79/month
        expect(screen.getByText("$0")).toBeTruthy();
        expect(screen.getByText("$10")).toBeTruthy();
        expect(screen.getByText("$39")).toBeTruthy();
        expect(screen.getByText("From $79/month")).toBeTruthy();

        fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
        expect(screen.getByText("$12")).toBeTruthy();
        expect(screen.getByText("$49")).toBeTruthy();
        expect(screen.getByText("From $79/month")).toBeTruthy();
    });

    it("lets a long price line wrap inside its card instead of running past it", () => {
        render(<PricingView />);
        // The Organization price is a long label with a long unit line. The row must wrap, the label
        // must be the smaller size, and neither may be wider than the card (checked in a browser at
        // 320 to 1440 px; jsdom has no layout, so this pins the classes that make it hold).
        const label = screen.getByText("From $79/month");
        expect(label.className).toContain("text-4xl");
        expect(label.className).not.toContain("text-5xl");
        expect(label.parentElement?.className).toContain("flex-wrap");
        const unit = screen.getByText("includes 20 people and 30 viewers, then $12/person/month");
        expect(unit.className).toContain("min-w-0");
        // A plain price keeps the large size.
        expect(screen.getByText("$0").className).toContain("text-5xl");
    });

    it("states workspace limits, Pro solo scope, Team seats/viewers, and exact Organization copy", () => {
        const byId = (id: string) => PRICING_TIERS.find((t) => t.id === id)!;
        expect(byId("personal").highlights[0]).toMatch(/3 analyses a day/);
        expect(byId("pro").highlights[0]).toMatch(/unlimited analyses/i);
        expect(byId("pro").highlights.join(" ")).toMatch(/1 person/);
        expect(byId("team").highlights.join(" ")).toMatch(/5 seats/);
        expect(byId("team").highlights.join(" ")).toMatch(/20 free viewers/);
        expect(byId("team").highlights.join(" ")).toMatch(/\$10 a month/);
        expect(byId("organization").highlights.join(" ")).toMatch(/unlimited analyses/i);
        expect(byId("organization").customPriceLabel).toBe("From $79/month");
        expect(byId("organization").highlights.join(" ")).toMatch(/\$79\/month base plan includes 20 people plus 30 free viewers \(Auditors\), then \$12 per extra person/);
        expect(byId("organization").highlights.join(" ")).toMatch(/dedicated server from \$299\/month, plus a one-time \$149 setup charge/i);
        expect(byId("organization").highlights.join(" ")).toMatch(/annual billing includes 2 months free/i);
        expect(byId("organization").priceNote).toMatch(/7 day free trial/);
        expect(byId("organization").upgradePath).toBeUndefined();

        const faqText = PRICING_FAQS.map((f) => f.answer).join(" ");
        expect(faqText).toContain("Pro is $12 a month for one person.");
        expect(faqText).toContain("Team is $49 a month for a shared workspace of up to 5 people who write and edit, plus up to 20 viewers at no cost. Add more people for $10 a month each.");
        expect(faqText).not.toMatch(/\$19|\$15 a month|\$180/);
        expect(byId("pro").annualSavingsNote).toBe("Save 17% billed annually ($120/year)");
        expect(faqText.split("Annual billing saves about 17% on Pro and 20% on Team.").length - 1).toBe(1);
    });

    it("routes Organization to self-serve registration and Pro/Team to /settings/upgrade with plan and cycle", () => {
        render(<PricingView />);

        const orgLink = screen.getByRole("link", { name: /Create Organization workspace/i });
        expect(orgLink.getAttribute("href")).toBe("/auth/login?mode=org&action=register");

        const proLink = () => screen.getByRole("link", { name: /Get started with Pro/i });
        const teamLink = () => screen.getByRole("link", { name: /Get started with Team/i });
        expect(proLink().getAttribute("href")).toBe("/settings/upgrade?plan=pro&cycle=annual");
        expect(teamLink().getAttribute("href")).toBe("/settings/upgrade?plan=team&cycle=annual");

        fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
        expect(proLink().getAttribute("href")).toBe("/settings/upgrade?plan=pro&cycle=monthly");
        expect(teamLink().getAttribute("href")).toBe("/settings/upgrade?plan=team&cycle=monthly");

        const personal = PRICING_TIERS.find((t) => t.id === "personal")!;
        expect(resolveTierAction(personal, "monthly")).toEqual({ href: personal.fallbackHref });
    });

    it("separates running your own indexing server from the dedicated server we run, and prices only the second", () => {
        render(<PricingView />);
        const own = screen.getByText("Run your own indexing server").closest("tr")!;
        const dedicated = screen.getByText("Dedicated indexing server we run for you").closest("tr")!;
        expect(own.textContent).not.toMatch(/\$/);
        expect(dedicated.textContent).toContain("Add-on, from $299/month");
        expect(screen.queryByText("Keep document indexing on your own server")).toBeNull();
    });

    it("renders all four plan columns in the comparison table", () => {
        render(<PricingView />);
        const headers = screen.getAllByRole("columnheader").map((el) => el.textContent?.trim());
        expect(headers).toEqual(["Capability", "Personal", "Pro", "Team", "Organization"]);
    });

    describe("what the page promises matches what the product does", () => {
        const byId = (id: string) => PRICING_TIERS.find((t) => t.id === id)!;
        const row = (feature: RegExp) => PRICING_COMPARISON.find((r) => feature.test(r.feature))!;

        it("does not list as Pro extras what Personal already has", () => {
            const pro = byId("pro").highlights.join(" ");
            expect(pro).not.toMatch(/GitHub Issues/i);
            expect(pro).not.toMatch(/Learns from your finalised/i);
            expect(row(/GitHub Issues/).personal).toBe(true);
            expect(row(/Learns from your finalised/).personal).toBe(true);
        });

        it("says collaboration is open to every plan and the paid part is the managed workspace", () => {
            const collab = row(/Invite people to a project/);
            expect([collab.personal, collab.pro, collab.team, collab.organization]).toEqual([true, true, true, true]);
            const workspace = row(/Team workspace: seats/);
            expect([workspace.personal, workspace.pro, workspace.team, workspace.organization]).toEqual([false, false, true, true]);
        });

        it("states the fair-use ceiling wherever it says unlimited", () => {
            const daily = row(/New analyses per day/);
            for (const v of [daily.pro, daily.team, daily.organization]) expect(v).toBe("Unlimited (fair use)");
            expect(PRICING_FAQS.map((f) => f.answer).join(" ")).toMatch(/up to 50 analyses in 24 hours and 10 at the same time/);
        });

        it("states audit retention for every plan and the longer Organization period", () => {
            const audit = row(/^Audit log$/);
            expect(String(audit.personal)).toMatch(/90 days/);
            expect(String(audit.team)).toMatch(/90 days/);
            expect(String(audit.organization)).toMatch(/7 years/);
        });

        it("does not call a free plan's tax invoices free", () => {
            expect(row(/Tax invoices/).personal).not.toBe("Free");
        });

        it("tells the buyer the seat ceilings before they order past them", () => {
            const billing = PRICING_FAQS.find((f) => /How are paid plans billed/.test(f.question))!.answer;
            expect(billing).toMatch(/up to 50 extra people/);
            expect(billing).toMatch(/10,000 people/);
        });

        it("answers the personal-and-organization question without an unrelated billing sentence", () => {
            const faq = PRICING_FAQS.find((f) => /both personal and organization/.test(f.question))!;
            expect(faq.answer).not.toMatch(/billing saves/i);
            expect(faq.answer).toMatch(/one at a time/);
        });

        it("labels the annual toggle with the best saving, not a saving every plan gets", () => {
            render(<PricingView />);
            expect(screen.getByText("Save up to 20%")).toBeTruthy();
        });
    });
});
