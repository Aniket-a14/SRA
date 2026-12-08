export type PricingBillingCycle = "monthly" | "annual";

export interface PricingTier {
    id: "personal" | "team" | "organization";
    name: string;
    badge: string;
    tagline: string;
    monthlyPrice: number;
    annualPrice: number;
    unit: string;
    annualSavingsNote?: string;
    highlight?: boolean;
    ctaLabel: string;
    fallbackHref: string;
    checkoutUrls?: {
        monthly?: string;
        annual?: string;
    };
    highlights: string[];
}

export interface ComparisonRow {
    category: "Specification & AI" | "Workspaces & Governance" | "Knowledge Graph & Residency" | "Ecosystem & Support";
    feature: string;
    personal: string | boolean;
    team: string | boolean;
    organization: string | boolean;
}

export interface PricingFaq {
    question: string;
    answer: string;
}

const cleanEnvUrl = (raw?: string): string | undefined => {
    const trimmed = raw?.trim();
    return trimmed && (trimmed.startsWith("https://") || trimmed.startsWith("http://"))
        ? trimmed
        : undefined;
};

/**
 * Editable pricing catalog & Dodo Payments checkout link hooks.
 *
 * Set NEXT_PUBLIC_DODO_TEAM_MONTHLY_URL / NEXT_PUBLIC_DODO_TEAM_ANNUAL_URL and
 * NEXT_PUBLIC_DODO_ORG_MONTHLY_URL / NEXT_PUBLIC_DODO_ORG_ANNUAL_URL (or paste
 * checkout links directly below) once Dodo Payments onboarding finishes.
 */
export const PRICING_TIERS: PricingTier[] = [
    {
        id: "personal",
        name: "Personal",
        badge: "Individual",
        tagline: "Solo engineers & architects authoring specifications with their own AI keys.",
        monthlyPrice: 0,
        annualPrice: 0,
        unit: "Free forever",
        ctaLabel: "Start free",
        fallbackHref: "/auth/signup",
        highlights: [
            "Unlimited specs across 11 built-in standards (IEEE 830, ISO 29148, Volere, Agile PRD, GxP)",
            "5 BYOK AI providers (Gemini, OpenAI, Claude, Grok, OpenRouter) + per-role model overrides",
            "6-stage verification pipeline, structural quality scoring, & Yjs workspace",
            "Cloudflare Workers AI (768-d) + OpenAI Hybrid GraphRAG indexing",
            "CLI (@sra-srs/sra-cli), MCP server, & LaTeX / DOCX / Markdown / CSV exports",
        ],
    },
    {
        id: "team",
        name: "Team",
        badge: "Most Popular",
        tagline: "Shared engineering squads reviewing, versioning, and syncing specs together.",
        monthlyPrice: 19,
        annualPrice: 15,
        unit: "per seat / month",
        annualSavingsNote: "Save 21% billed annually",
        highlight: true,
        ctaLabel: "Get started with Team",
        fallbackHref: "/auth/signup",
        checkoutUrls: {
            monthly: cleanEnvUrl(process.env.NEXT_PUBLIC_DODO_TEAM_MONTHLY_URL),
            annual: cleanEnvUrl(process.env.NEXT_PUBLIC_DODO_TEAM_ANNUAL_URL),
        },
        highlights: [
            "Everything in Personal, plus shared Team projects & member invitations",
            "Team-scoped custom template library & live Yjs collaborative editing",
            "GitHub Issues two-way sync, traceability diffing, & impact analysis",
            "Real-time comment threads, @mentions, & version baseline snapshots",
            "Priority Team workspace support",
        ],
    },
    {
        id: "organization",
        name: "Organization",
        badge: "Enterprise Governance",
        tagline: "Regulated engineering & quality orgs needing suites, RBAC, and zero-3rd-party RAG.",
        monthlyPrice: 49,
        annualPrice: 39,
        unit: "per seat / month",
        annualSavingsNote: "Custom annual contracts available",
        ctaLabel: "Create Organization workspace",
        fallbackHref: "/auth/login?mode=org&action=register",
        checkoutUrls: {
            monthly: cleanEnvUrl(process.env.NEXT_PUBLIC_DODO_ORG_MONTHLY_URL),
            annual: cleanEnvUrl(process.env.NEXT_PUBLIC_DODO_ORG_ANNUAL_URL),
        },
        highlights: [
            "Everything in Team, plus multi-team Organization Hub (/org/[slug])",
            "6-role RBAC (Owner, Admin, Standards Architect, Approver, Member, Auditor)",
            "Multi-document Validation Suites (GAMP 5 URS -> FRS -> DS -> IQ/OQ/PQ -> RTM)",
            "Upload custom DOCX/PDF templates compiled into enforced JSON schemas",
            "Zero-3rd-Party Embedding Residency (Private or Ops-Managed TEI) & full audit logs",
        ],
    },
];

export const PRICING_COMPARISON: ComparisonRow[] = [
    {
        category: "Specification & AI",
        feature: "11 built-in industry standards & GxP suite formats",
        personal: true,
        team: true,
        organization: true,
    },
    {
        category: "Specification & AI",
        feature: "6-stage multi-agent verification pipeline",
        personal: true,
        team: true,
        organization: true,
    },
    {
        category: "Specification & AI",
        feature: "BYOK keys (Gemini, OpenAI, Claude, Grok, OpenRouter)",
        personal: "User keys",
        team: "User & project keys",
        organization: "Org-governed + Vault",
    },
    {
        category: "Specification & AI",
        feature: "Custom DOCX / PDF template compiler",
        personal: "Personal scope",
        team: "Shared Team scope",
        organization: "Org-wide governance",
    },
    {
        category: "Workspaces & Governance",
        feature: "Shared Team workspaces & collaborative commenting",
        personal: false,
        team: true,
        organization: true,
    },
    {
        category: "Workspaces & Governance",
        feature: "Multi-team Organization Hub & hybrid team attachment",
        personal: false,
        team: false,
        organization: true,
    },
    {
        category: "Workspaces & Governance",
        feature: "6-role RBAC (Approver, Standards Architect, Auditor)",
        personal: false,
        team: false,
        organization: true,
    },
    {
        category: "Workspaces & Governance",
        feature: "Multi-document Validation Suites & suspect-trace propagation",
        personal: false,
        team: false,
        organization: true,
    },
    {
        category: "Workspaces & Governance",
        feature: "Locked baselines & approval policies per category",
        personal: false,
        team: false,
        organization: true,
    },
    {
        category: "Knowledge Graph & Residency",
        feature: "Cloudflare BGE-base (768-d) + OpenAI Hybrid GraphRAG",
        personal: true,
        team: true,
        organization: "Opt-in policy",
    },
    {
        category: "Knowledge Graph & Residency",
        feature: "Strict Zero-3rd-Party Embedding Residency (Dedicated TEI)",
        personal: false,
        team: false,
        organization: true,
    },
    {
        category: "Knowledge Graph & Residency",
        feature: "Immutable Organization security & governance audit logs",
        personal: "Personal activity",
        team: "Team activity",
        organization: "Full org audit stream",
    },
    {
        category: "Ecosystem & Support",
        feature: "CLI (@sra-srs/sra-cli), MCP server, & Overleaf / GitHub Issues sync",
        personal: true,
        team: true,
        organization: true,
    },
    {
        category: "Ecosystem & Support",
        feature: "Dodo Payments Merchant of Record invoicing & GST/VAT handling",
        personal: "Free forever",
        team: true,
        organization: "Card, invoice & PO",
    },
];

export const PRICING_FAQS: PricingFaq[] = [
    {
        question: "What does BYOK mean, and why is Personal free forever?",
        answer:
            "SRA routes every LLM synthesis and verification call through your encrypted provider keys (Gemini, OpenAI, Anthropic Claude, xAI Grok, or OpenRouter) with zero AI token markup. Because your personal workspace runs against your own model quota, solo authoring stays $0 forever.",
    },
    {
        question: "Do I pay extra for GraphRAG vector embeddings?",
        answer:
            "No platform surcharge. Personal and standard Team workspaces index specifications using SRA's Cloudflare Workers AI (bge-base-en-v1.5, 768-d) hybrid pipeline and optional OpenAI fallback without requiring any platform Gemini key. Regulated organizations can lock GraphRAG to dedicated private or ops-managed TEI endpoints so zero text leaves their boundary.",
    },
    {
        question: "How are paid Team and Organization plans billed?",
        answer:
            "Paid seats are processed through Dodo Payments as Merchant of Record, handling global cards, UPI, local payment methods, and automated GST/VAT invoices worldwide. You can register an Organization workspace today for free onboarding and upgrade seats directly once ready.",
    },
    {
        question: "Can we switch between Monthly and Annual or mix Personal and Organization workspaces?",
        answer:
            "Yes. Every user account can belong to Personal projects, attached standalone Teams, and governed Organizations simultaneously. Annual billing saves ~20% per seat and can be managed from billing settings.",
    },
];

export function resolveTierAction(
    tier: PricingTier,
    cycle: PricingBillingCycle
): { href: string; external: boolean; checkoutConfigured: boolean } {
    const checkoutUrl = cycle === "annual" ? tier.checkoutUrls?.annual : tier.checkoutUrls?.monthly;
    if (checkoutUrl) {
        return { href: checkoutUrl, external: true, checkoutConfigured: true };
    }
    return { href: tier.fallbackHref, external: false, checkoutConfigured: false };
}
