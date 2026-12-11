export type PricingBillingCycle = "monthly" | "annual";
export type PaidPricingPlan = "pro" | "team";

export interface PricingTier {
    id: "personal" | "pro" | "team" | "organization";
    name: string;
    badge: string;
    tagline: string;
    monthlyPrice: number;
    annualPrice: number;
    /** Shown instead of a dollar amount when the plan is priced to the customer's needs. */
    customPriceLabel?: string;
    /** Line under the price. Overrides the default note for the tier. */
    priceNote?: string;
    unit: string;
    annualSavingsNote?: string;
    highlight?: boolean;
    ctaLabel: string;
    fallbackHref: string;
    /** In-app page that signs the buyer in and opens a Dodo checkout for the chosen plan and cycle. */
    upgradePath?: string;
    upgradePlan?: PaidPricingPlan;
    highlights: string[];
}

export interface ComparisonRow {
    category: "Specification & AI" | "Workspaces & Governance" | "Data & Audit" | "Ecosystem & Support";
    feature: string;
    personal: string | boolean;
    pro: string | boolean;
    team: string | boolean;
    organization: string | boolean;
}

export interface PricingFaq {
    question: string;
    answer: string;
}

/**
 * Editable pricing catalog.
 *
 * Pro and Team are bought through /settings/upgrade, which asks the backend for a Dodo Payments
 * checkout session tied to the signed-in account. Organization has no checkout: it is priced to
 * the customer during setup.
 */
export const PRICING_TIERS: PricingTier[] = [
    {
        id: "personal",
        name: "Personal",
        badge: "Individual",
        tagline: "For one person writing specifications with their own AI key.",
        monthlyPrice: 0,
        annualPrice: 0,
        unit: "Free forever",
        ctaLabel: "Start free",
        fallbackHref: "/auth/signup",
        highlights: [
            "3 analyses a day, one document at a time, in any of 23 built-in document types",
            "Use your own Gemini, OpenAI, Claude, Grok or Groq key",
            "Every draft checked against your notes and quality-scored before you read it",
            "Download as PDF, Word, Excel, Markdown, LaTeX and more, or open in Overleaf",
            "Command line tool and coding-assistant connection",
        ],
    },
    {
        id: "pro",
        name: "Pro",
        badge: "Solo Unlimited",
        tagline: "For one person writing specifications with no daily limit.",
        monthlyPrice: 12,
        annualPrice: 10,
        unit: "per month",
        annualSavingsNote: "Save 17% billed annually ($120/year)",
        ctaLabel: "Get started with Pro",
        fallbackHref: "/auth/signup",
        upgradePath: "/settings/upgrade",
        upgradePlan: "pro",
        highlights: [
            "Everything in Personal, with unlimited analyses",
            "Document suites: a URS, FRS and design documents written together and linked",
            "Solo workspace for 1 person (upgrade to Team anytime for shared teams)",
            "Index your documents with your own Gemini or OpenAI key",
            "Choose whether your finalised documents help other people's drafts",
            "Priority support",
        ],
    },
    {
        id: "team",
        name: "Team",
        badge: "Most Popular",
        tagline: "For teams that write, review and keep specifications together.",
        monthlyPrice: 49,
        annualPrice: 39,
        unit: "per month",
        annualSavingsNote: "Save 20% billed annually ($468/year)",
        highlight: true,
        ctaLabel: "Get started with Team",
        fallbackHref: "/auth/signup",
        upgradePath: "/settings/upgrade",
        upgradePlan: "team",
        highlights: [
            "Everything in Pro, in shared team workspaces",
            "Up to 5 seats for people who write and edit, plus up to 20 free viewers",
            "Add extra seats for $10 a month each ($8 a month billed annually)",
            "Team roles, so each person can edit, review or only read",
            "Shared team templates and approved version snapshots",
        ],
    },
    {
        id: "organization",
        name: "Organization",
        badge: "Governed",
        tagline: "For regulated companies that need sign-off, roles and an audit trail.",
        monthlyPrice: 79,
        annualPrice: 79,
        customPriceLabel: "From $79/month",
        priceNote: "7 day free trial, no card needed",
        unit: "includes 10 people and 30 viewers, then $12/person/month",
        ctaLabel: "Create Organization workspace",
        fallbackHref: "/auth/login?mode=org&action=register",
        highlights: [
            "Everything in Team, across many teams in one place, with unlimited analyses",
            "$79/month base plan includes 10 people plus 30 free viewers (Auditors), then $12 per extra person each month",
            "Dedicated server from $299/month, plus a one-time $149 setup charge when selected",
            "Annual billing includes 2 months free",
            "Six roles, from Owner to Auditor",
            "Ready-made document sets: validation, medical device, security, architecture",
            "Your company templates, applied to every document",
            "Audit log of the whole organization, kept 7 years, and the option to keep indexing in-house",
        ],
    },
];

export const PRICING_COMPARISON: ComparisonRow[] = [
    { category: "Specification & AI", feature: "New analyses per day", personal: "3", pro: "Unlimited (fair use)", team: "Unlimited (fair use)", organization: "Unlimited (fair use)" },
    { category: "Specification & AI", feature: "23 built-in document types, including validation, design, test and security", personal: true, pro: true, team: true, organization: true },
    { category: "Specification & AI", feature: "Document suites: URS, FRS and design documents written together", personal: false, pro: true, team: true, organization: true },
    { category: "Specification & AI", feature: "Check against your notes and quality score on every draft", personal: true, pro: true, team: true, organization: true },
    { category: "Specification & AI", feature: "Your own AI provider keys", personal: "Your keys", pro: "Your keys", team: "Your keys", organization: "Yours or company keys" },
    { category: "Specification & AI", feature: "Your own Word or PDF templates", personal: "Private", pro: "Private", team: "Shared with the team", organization: "Company-wide" },
    { category: "Workspaces & Governance", feature: "Team seats and viewers", personal: "1 person", pro: "1 person", team: "5 seats + 20 viewers", organization: "10 included + 30 viewers, then $12 each" },
    { category: "Workspaces & Governance", feature: "Invite people to a project, comment and edit together", personal: true, pro: true, team: true, organization: true },
    { category: "Workspaces & Governance", feature: "Team workspace: seats, free viewers and one shared plan", personal: false, pro: false, team: true, organization: true },
    { category: "Workspaces & Governance", feature: "Many teams in one organization", personal: false, pro: false, team: false, organization: true },
    { category: "Workspaces & Governance", feature: "Six roles, including Approver and Auditor", personal: false, pro: false, team: false, organization: true },
    { category: "Workspaces & Governance", feature: "Validation suites that flag out-of-date links", personal: false, pro: false, team: false, organization: true },
    { category: "Workspaces & Governance", feature: "Approval rules per document type", personal: false, pro: false, team: false, organization: true },
    { category: "Data & Audit", feature: "Learns from your finalised documents", personal: true, pro: true, team: true, organization: "You decide" },
    { category: "Data & Audit", feature: "Drafts learn from other people's shared work, never shown or named", personal: true, pro: true, team: true, organization: "You decide" },
    { category: "Data & Audit", feature: "Your finalised documents help other people's drafts", personal: "Always on", pro: "On, you can turn it off", team: "Never, stays in your team", organization: "Never, stays in your organization" },
    { category: "Data & Audit", feature: "Index your documents with your own Gemini or OpenAI key", personal: false, pro: true, team: true, organization: "The organization decides" },
    { category: "Data & Audit", feature: "Run your own indexing server", personal: false, pro: false, team: false, organization: true },
    { category: "Data & Audit", feature: "Dedicated indexing server we run for you", personal: false, pro: false, team: false, organization: "Add-on, from $299/month" },
    { category: "Data & Audit", feature: "Audit log", personal: "Your activity, 90 days", pro: "Your activity, 90 days", team: "Team activity, 90 days", organization: "Whole organization, kept 7 years while it exists" },
    { category: "Ecosystem & Support", feature: "Command line tool, GitHub Issues and Overleaf", personal: true, pro: true, team: true, organization: true },
    { category: "Ecosystem & Support", feature: "Tax invoices (GST and VAT)", personal: "Not needed", pro: true, team: true, organization: "Card, invoice or PO" },
];

export const PRICING_FAQS: PricingFaq[] = [
    {
        question: "Why is Personal free?",
        answer:
            "The AI runs on your own provider key (Gemini, OpenAI, Claude, Grok or Groq), so you pay your provider for what you use and we add nothing on top. That is why working on your own costs $0. Personal includes 3 new analyses a day. Pro, Team and Organization have no daily limit. To keep the service steady for everyone, one account can run up to 50 analyses in 24 hours and 10 at the same time.",
    },
    {
        question: "Is there an extra charge for learning from past documents?",
        answer:
            "No. Indexing your finalised documents is included. Organizations that must keep that step in-house can point it at their own server or turn it off.",
    },
    {
        question: "How are paid plans billed?",
        answer:
            "Pro is $12 a month for one person. Team is $49 a month for a shared workspace of up to 5 people who write and edit, plus up to 20 viewers at no cost. Add more people for $10 a month each. Team takes up to 50 extra people online. Annual billing saves about 17% on Pro and 20% on Team. Organization is $79 a month and includes 10 people plus 30 read-only viewers (Auditors), then $12 a month for each extra person (up to 10,000 people online; write to us beyond that), with dedicated servers from $299 a month and a one-time $149 setup charge when selected. Organization annual billing includes 2 months free. Payments go through Dodo Payments, which accepts international cards, UPI and local methods and issues GST and VAT invoices.",
    },
    {
        question: "How does the Organization trial work?",
        answer:
            "A new organization is free for 7 days, with no daily limit and no card. Each person can have one organization on a free trial at a time. When the trial ends, new analyses in the organization pause until an owner activates a plan with us. Nothing is deleted: every document stays available to read, edit and export, and members can still work in their own Personal space.",
    },
    {
        question: "Is my work shared with other people?",
        answer:
            "On Personal, documents you finalise outside a team or organization become anonymous background that other people's drafts can learn from, and yours learn from theirs. Nobody sees your document, its title or your name. Pro can turn sharing off at any time. Documents in a Team or an Organization are never shared and stay inside it.",
    },
    {
        question: "What counts as an analysis?",
        answer:
            "Each time you start generating a document, or generate a new version of one in full, that is one analysis. Editing, commenting, asking for changes in the chat, refining a section, importing a document and saving drafts do not count. Personal allows 3 in any 24 hours, and the next slot opens 24 hours after the oldest one. Deleting a document does not give a slot back, and a run that fails does not use one. Generating a whole document set (Pro, Team and Organization) counts as one.",
    },
    {
        question: "Can one account use both personal and organization workspaces?",
        answer:
            "Yes, one at a time. Choose Personal / Team or Organization when you sign in. Your personal projects stay in the personal workspace and an organization's documents stay in the organization.",
    },
];

export function resolveTierAction(
    tier: PricingTier,
    cycle: PricingBillingCycle
): { href: string } {
    if (tier.upgradePath) {
        const params = new URLSearchParams();
        if (tier.upgradePlan) params.set("plan", tier.upgradePlan);
        params.set("cycle", cycle);
        return { href: `${tier.upgradePath}?${params.toString()}` };
    }
    return { href: tier.fallbackHref };
}
