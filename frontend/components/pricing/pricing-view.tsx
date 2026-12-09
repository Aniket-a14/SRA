"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Building2, Check, Minus, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
    PRICING_COMPARISON,
    PRICING_FAQS,
    PRICING_TIERS,
    resolveTierAction,
    type PricingBillingCycle,
} from "@/content/pricing";

const CATEGORIES = [
    "Specification & AI",
    "Workspaces & Governance",
    "Data & Audit",
    "Ecosystem & Support",
] as const;

function CellValue({ value }: { value: string | boolean }) {
    if (value === true) {
        return <Check className="w-4 h-4 text-foreground mx-auto" aria-label="Included" />;
    }
    if (value === false) {
        return <Minus className="w-4 h-4 text-muted-foreground/40 mx-auto" aria-label="Not included" />;
    }
    return <span className="text-xs font-mono text-muted-foreground">{value}</span>;
}

export function PricingView() {
    const [cycle, setCycle] = useState<PricingBillingCycle>("annual");

    return (
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-12 py-14 lg:py-20">
            {/* Billing Cycle Switcher */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-10 border-b border-foreground/10">
                <div className="flex items-center gap-2 text-xs font-mono text-muted-foreground">
                    <ShieldCheck className="w-4 h-4 text-foreground shrink-0" />
                    <span>No markup on AI usage. You bring your own key on every plan.</span>
                </div>

                <div
                    role="group"
                    aria-label="Billing frequency"
                    className="inline-flex items-center border border-foreground/15 bg-background p-1 self-start sm:self-auto"
                >
                    <button
                        type="button"
                        onClick={() => setCycle("monthly")}
                        aria-pressed={cycle === "monthly"}
                        className={`px-4 py-1.5 text-xs font-mono uppercase tracking-wider transition-colors ${
                            cycle === "monthly"
                                ? "bg-foreground text-background"
                                : "text-muted-foreground hover:text-foreground"
                        }`}
                    >
                        Monthly
                    </button>
                    <button
                        type="button"
                        onClick={() => setCycle("annual")}
                        aria-pressed={cycle === "annual"}
                        className={`px-4 py-1.5 text-xs font-mono uppercase tracking-wider transition-colors flex items-center gap-2 ${
                            cycle === "annual"
                                ? "bg-foreground text-background"
                                : "text-muted-foreground hover:text-foreground"
                        }`}
                    >
                        Annual
                        <span
                            className={`text-[10px] px-1.5 py-0.5 ${
                                cycle === "annual"
                                    ? "bg-background/15 text-background"
                                    : "bg-foreground/10 text-foreground"
                            }`}
                        >
                            -20%
                        </span>
                    </button>
                </div>
            </div>

            {/* Tier Cards */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-10">
                {PRICING_TIERS.map((tier) => {
                    const price = cycle === "annual" ? tier.annualPrice : tier.monthlyPrice;
                    const action = resolveTierAction(tier, cycle);

                    return (
                        <div
                            key={tier.id}
                            className={`relative flex flex-col justify-between p-8 border transition-colors ${
                                tier.highlight
                                    ? "border-foreground bg-foreground/[0.02]"
                                    : "border-foreground/10 bg-background hover:border-foreground/25"
                            }`}
                        >
                            {tier.highlight && (
                                <div className="absolute top-0 right-0 w-10 h-10 border-b border-l border-foreground/15 pointer-events-none" />
                            )}
                            <div>
                                <div className="flex items-center justify-between gap-3 mb-4">
                                    <h2 className="text-2xl font-display tracking-tight">{tier.name}</h2>
                                    <span
                                        className={`font-mono text-[10px] uppercase tracking-widest px-2.5 py-1 border ${
                                            tier.highlight
                                                ? "border-foreground bg-foreground text-background"
                                                : "border-foreground/15 text-muted-foreground"
                                        }`}
                                    >
                                        {tier.badge}
                                    </span>
                                </div>

                                <p className="text-sm text-muted-foreground min-h-[42px] leading-relaxed">
                                    {tier.tagline}
                                </p>

                                <div className="mt-6 pb-6 border-b border-foreground/10">
                                    <div className="flex items-baseline gap-2">
                                        <span className="text-5xl font-display tracking-tight">
                                            {tier.customPriceLabel ?? `$${price}`}
                                        </span>
                                        <span className="text-xs font-mono text-muted-foreground uppercase tracking-wide">
                                            {tier.unit}
                                        </span>
                                    </div>
                                    <p className="text-xs font-mono text-muted-foreground mt-2 h-4">
                                        {tier.priceNote
                                            ? tier.priceNote
                                            : cycle === "annual" && tier.annualSavingsNote
                                                ? tier.annualSavingsNote
                                                : tier.monthlyPrice === 0
                                                    ? "No credit card required"
                                                    : "Flexible monthly seating"}
                                    </p>
                                </div>

                                <ul className="mt-6 space-y-3">
                                    {tier.highlights.map((item) => (
                                        <li key={item} className="flex items-start gap-2.5 text-sm text-foreground/90 leading-snug">
                                            <Check className="w-4 h-4 text-foreground shrink-0 mt-0.5" />
                                            <span>{item}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>

                            <div className="mt-8 pt-6 border-t border-foreground/10 space-y-2.5">
                                {action.external ? (
                                    <Button
                                        asChild
                                        className={`w-full rounded-full h-11 ${
                                            tier.highlight
                                                ? "bg-foreground text-background hover:bg-foreground/90"
                                                : "bg-foreground/90 text-background hover:bg-foreground"
                                        }`}
                                    >
                                        <a href={action.href} target="_blank" rel="noopener noreferrer">
                                            {tier.ctaLabel}
                                            <ArrowUpRight className="w-4 h-4 ml-2" />
                                        </a>
                                    </Button>
                                ) : (
                                    <Button
                                        asChild
                                        variant={tier.highlight ? "default" : "outline"}
                                        className={`w-full rounded-full h-11 ${
                                            tier.highlight
                                                ? "bg-foreground text-background hover:bg-foreground/90"
                                                : "border-foreground/25 hover:bg-foreground/5"
                                        }`}
                                    >
                                        <Link href={action.href}>
                                            {tier.ctaLabel}
                                            <ArrowUpRight className="w-4 h-4 ml-2" />
                                        </Link>
                                    </Button>
                                )}

                                {tier.id === "organization" && (
                                    <div className="text-center">
                                        <Link
                                            href="/auth/login?mode=org&action=login"
                                            className="inline-flex items-center gap-1.5 text-xs font-mono text-muted-foreground hover:text-foreground transition-colors"
                                        >
                                            <Building2 className="w-3.5 h-3.5" />
                                            Already an org member? Sign in
                                        </Link>
                                    </div>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Merchant of Record Notice */}
            <div className="mt-8 p-4 border border-foreground/10 bg-foreground/[0.02] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-mono text-muted-foreground">
                <span>
                    Global billing & tax compliance (GST, VAT, sales tax) powered by Dodo Payments.
                </span>
                <span>All prices USD before applicable regional taxes.</span>
            </div>

            {/* Feature Comparison Matrix */}
            <section className="mt-20">
                <div className="mb-8">
                    <p className="font-mono text-xs tracking-widest uppercase text-muted-foreground mb-2">
                        Detailed Comparison
                    </p>
                    <h2 className="text-3xl font-display tracking-tight">
                        Compare workspace capabilities
                    </h2>
                </div>

                <div className="overflow-x-auto border border-foreground/10">
                    <table className="w-full text-left border-collapse min-w-[640px]">
                        <thead>
                            <tr className="border-b border-foreground/15 bg-foreground/[0.02]">
                                <th className="py-4 px-5 font-mono text-xs uppercase tracking-wider text-muted-foreground w-[44%]">
                                    Capability
                                </th>
                                <th className="py-4 px-4 font-mono text-xs uppercase tracking-wider text-center">
                                    Personal
                                </th>
                                <th className="py-4 px-4 font-mono text-xs uppercase tracking-wider text-center">
                                    Team
                                </th>
                                <th className="py-4 px-4 font-mono text-xs uppercase tracking-wider text-center">
                                    Organization
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {CATEGORIES.map((category) => {
                                const rows = PRICING_COMPARISON.filter((r) => r.category === category);
                                return (
                                    <Fragment key={category}>
                                        <tr>
                                            <td
                                                colSpan={4}
                                                className="py-3 px-5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground bg-foreground/[0.03] border-b border-foreground/10"
                                            >
                                                {category}
                                            </td>
                                        </tr>
                                        {rows.map((row) => (
                                            <tr
                                                key={row.feature}
                                                className="border-b border-foreground/10 last:border-b-0 hover:bg-foreground/[0.015]"
                                            >
                                                <td className="py-3.5 px-5 text-sm text-foreground/90">
                                                    {row.feature}
                                                </td>
                                                <td className="py-3.5 px-4 text-center">
                                                    <CellValue value={row.personal} />
                                                </td>
                                                <td className="py-3.5 px-4 text-center">
                                                    <CellValue value={row.team} />
                                                </td>
                                                <td className="py-3.5 px-4 text-center">
                                                    <CellValue value={row.organization} />
                                                </td>
                                            </tr>
                                        ))}
                                    </Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </section>

            {/* Pricing FAQs */}
            <section className="mt-20 pt-14 border-t border-foreground/10">
                <div className="mb-10">
                    <p className="font-mono text-xs tracking-widest uppercase text-muted-foreground mb-2">
                        Questions
                    </p>
                    <h2 className="text-3xl font-display tracking-tight">
                        Billing & deployment FAQ
                    </h2>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    {PRICING_FAQS.map((faq) => (
                        <div key={faq.question} className="border-t border-foreground/10 pt-5">
                            <h3 className="text-base font-medium text-foreground mb-2">
                                {faq.question}
                            </h3>
                            <p className="text-sm text-muted-foreground leading-relaxed">
                                {faq.answer}
                            </p>
                        </div>
                    ))}
                </div>
            </section>
        </div>
    );
}
