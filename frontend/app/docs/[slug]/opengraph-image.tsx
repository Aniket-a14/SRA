import { getAllDocCategories, getDocCategory } from "@/lib/docs-data";
import { renderSraOgImage } from "@/components/seo/og-card";

export const alt = "SRA Documentation";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export async function generateStaticParams() {
  return getAllDocCategories().map((cat) => ({
    slug: cat.slug,
  }));
}

export default async function DocsSlugOpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const category = getDocCategory(slug);

  return renderSraOgImage({
    eyebrow: `Docs · ${category?.badge || "Reference"}`,
    title: category?.title || "SRA Documentation",
    description:
      category?.description ||
      "Technical documentation, standards reference, and API contracts for Smart Requirements Analyzer.",
    badge: `SRA DOCUMENTATION  ·  /DOCS/${slug.toUpperCase()}`,
  });
}
