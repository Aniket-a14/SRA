import type { Metadata } from "next";
import { Navigation } from "@/components/landing/navigation";
import { FooterSection } from "@/components/landing/footer-section";
import { PricingView } from "@/components/pricing/pricing-view";
import { JsonLd } from "@/components/seo/json-ld";
import { buildPricingJsonLd, createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
    title: "Pricing",
    description:
        "Transparent pricing for solo engineers, shared engineering squads, and governed enterprise organizations. Personal workspaces are free forever with BYOK AI keys.",
    path: "/pricing",
    keywords: [
        "SRA pricing",
        "Requirements engineering pricing",
        "Organization governance plans",
        "Zero-third-party TEI residency",
        "BYOK SRS generator",
    ],
});

export default function PricingPage() {
    return (
        <main className="relative min-h-screen noise-overlay">
            <JsonLd id="sra-pricing-jsonld" data={buildPricingJsonLd()} />
            <Navigation />

            <div className="border-b border-foreground/10 pt-28 md:pt-36">
                <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-12 pb-12">
                    <span className="inline-flex items-center gap-3 text-sm font-mono text-muted-foreground mb-6">
                        <span className="w-8 h-px bg-foreground/30" />
                        Plans &amp; Licensing
                    </span>
                    <h1 className="text-5xl md:text-7xl font-display tracking-tight leading-[0.95] mb-6">
                        Pricing built for BYOK engineering.
                    </h1>
                    <p className="text-lg text-muted-foreground max-w-2xl leading-relaxed">
                        Start free forever on Personal using your own Gemini, OpenAI, Claude, Grok, or
                        OpenRouter keys. Upgrade when your squad needs shared reviews, multi-document
                        Validation Suites, or zero-third-party embedding residency.
                    </p>
                </div>
            </div>

            <PricingView />

            <FooterSection />
        </main>
    );
}
