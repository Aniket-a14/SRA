import type { Metadata } from "next";
import { Navigation } from "@/components/landing/navigation";
import { FooterSection } from "@/components/landing/footer-section";
import { ChangelogTimeline } from "@/components/changelog/changelog-timeline";
import { releases } from "@/content/changelog";
import { formatChangelogDate } from "@/lib/changelog";
import { JsonLd } from "@/components/seo/json-ld";
import { buildChangelogJsonLd, createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "Changelog",
  description:
    "What is new in SRA, release by release.",
  path: "/changelog",
});

export default function ChangelogPage() {
  const [latest] = releases;

  return (
    // No `overflow-x-hidden` here, unlike the landing page: it makes this element a
    // scroll container, which silently stops the sticky date rail from pinning.
    // Nothing on this page overflows horizontally to need clipping.
    <main className="relative min-h-screen noise-overlay">
      <JsonLd id="sra-changelog-jsonld" data={buildChangelogJsonLd(latest)} />
      <Navigation />

      <div className="border-b border-foreground/10 pt-28 md:pt-36">
        <div className="max-w-5xl mx-auto px-6 lg:px-10 pb-10">
          <p className="font-mono text-xs tracking-widest uppercase text-muted-foreground mb-4">
            Release notes
          </p>
          <h1 className="text-5xl md:text-6xl font-display tracking-tight mb-5">
            Changelog
          </h1>
          <p className="text-muted-foreground max-w-2xl leading-relaxed">
            What is new, and what it means for your work.
            {latest && (
              <>
                {" "}
                The current release is{" "}
                <span className="text-foreground font-medium">v{latest.version}</span>,
                published {formatChangelogDate(latest.date)}.
              </>
            )}
          </p>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-6 lg:px-10 pt-12">
        <ChangelogTimeline releases={releases} />
      </div>

      <FooterSection />
    </main>
  );
}
