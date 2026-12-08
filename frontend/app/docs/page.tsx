import type { Metadata } from "next";
import { DocsOverviewClient } from "@/components/docs/docs-overview-client";
import { JsonLd } from "@/components/seo/json-ld";
import { buildDocsOverviewJsonLd, createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "Documentation",
  description:
    "How to create, review and share requirements documents with SRA, plus command line and API guides for developers.",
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
