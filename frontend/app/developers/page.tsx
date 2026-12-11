import type { Metadata } from "next";
import { Navigation } from "@/components/landing/navigation";
import { FooterSection } from "@/components/landing/footer-section";
import { DevelopersView } from "@/components/developers/developers-view";
import { createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
    title: "Command line and AI assistants",
    description:
        "Run SRA from a terminal or CI, and let Claude Code, Cursor or Codex read your requirements and see which code a change touches.",
    path: "/developers",
    keywords: [
        "SRA command line",
        "requirements CLI",
        "MCP server requirements",
        "Claude Code MCP",
        "requirements traceability in CI",
    ],
});

export default function DevelopersPage() {
    return (
        <main className="relative min-h-screen noise-overlay">
            <Navigation />
            <DevelopersView />
            <FooterSection />
        </main>
    );
}
