import type { Metadata } from "next";
import { DocsOverviewClient } from "@/components/docs/docs-overview-client";
import { JsonLd } from "@/components/seo/json-ld";
import { buildDocsOverviewJsonLd, createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "Documentation & Reference",
  description:
    "Architecture blueprints, multi-format SRS standards (IEEE 830, ISO 29148, Volere, Agile PRD), SRA CLI guides, and REST API reference.",
  path: "/docs",
  keywords: [
    "SRA Documentation",
    "Requirements Engineering Docs",
    "IEEE 830 Guide",
    "ISO 29148 Guide",
    "SRA CLI",
  ],
});

export default function DocsOverviewPage() {
  return (
    <>
      <JsonLd id="sra-docs-jsonld" data={buildDocsOverviewJsonLd()} />
      <DocsOverviewClient />
    </>
  );
}
