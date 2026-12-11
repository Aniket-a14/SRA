import { describe, expect, it } from "vitest";
import { getAllDocCategories } from "@/lib/docs-data";
import {
  NOINDEX_ROBOTS,
  SITE_NAME,
  SITE_URL,
  buildChangelogJsonLd,
  buildDocArticleJsonLd,
  buildDocsOverviewJsonLd,
  buildHomeJsonLd,
  buildPricingJsonLd,
  buildRobotsConfig,
  buildSitemapEntries,
  canonicalUrl,
  createPageMetadata,
} from "@/lib/seo";

describe("SEO utilities and metadata builders", () => {
  it("builds canonical URLs anchored to SITE_URL", () => {
    expect(canonicalUrl("/")).toBe(SITE_URL);
    expect(canonicalUrl("/docs")).toBe(`${SITE_URL}/docs`);
    expect(canonicalUrl("changelog")).toBe(`${SITE_URL}/changelog`);
  });

  it("excludes private app/auth routes and indexes every doc page in sitemap.ts", () => {
    const entries = buildSitemapEntries();
    const urls = entries.map((entry) => entry.url);

    expect(urls).toContain(SITE_URL);
    expect(urls).toContain(`${SITE_URL}/pricing`);
    expect(urls).toContain(`${SITE_URL}/developers`);
    expect(urls).toContain(`${SITE_URL}/docs`);
    expect(urls).toContain(`${SITE_URL}/changelog`);
    expect(urls).toContain(`${SITE_URL}/privacy`);
    expect(urls).toContain(`${SITE_URL}/terms`);

    for (const category of getAllDocCategories()) {
      expect(urls).toContain(`${SITE_URL}/docs/${category.slug}`);
    }

    for (const privatePrefix of ["/auth", "/analysis", "/projects", "/teams", "/org", "/settings", "/api"]) {
      expect(urls.some((url) => url.startsWith(`${SITE_URL}${privatePrefix}`))).toBe(false);
    }
  });

  it("configures robots.txt rules allowing public content and blocking private paths", () => {
    const robots = buildRobotsConfig();
    const rule = Array.isArray(robots.rules) ? robots.rules[0] : robots.rules;

    expect(robots.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    expect(rule?.allow).toEqual(expect.arrayContaining(["/", "/pricing", "/developers", "/docs", "/changelog", "/privacy", "/terms"]));
    expect(rule?.disallow).toEqual(
      expect.arrayContaining(["/api/", "/auth/", "/analysis/", "/projects/", "/teams/", "/org/", "/settings/"])
    );
  });

  it("builds complete OpenGraph, Twitter, canonical, and noindex page metadata", () => {
    const docMeta = createPageMetadata({
      title: "Pipeline Docs",
      description: "Multi-agent pipeline architecture.",
      path: "/docs/pipeline",
      type: "article",
    });

    expect(docMeta.alternates?.canonical).toBe("/docs/pipeline");
    expect(docMeta.openGraph?.siteName).toBe(SITE_NAME);
    expect(docMeta.openGraph?.title).toBe("Pipeline Docs | SRA");
    expect(docMeta.openGraph?.url).toBe(`${SITE_URL}/docs/pipeline`);
    expect(docMeta.twitter).toMatchObject({
      card: "summary_large_image",
      title: "Pipeline Docs | SRA",
      description: "Multi-agent pipeline architecture.",
    });

    const authMeta = createPageMetadata({
      title: "Sign In",
      description: "Private auth page",
      path: "/auth/login",
      noIndex: true,
    });
    expect(authMeta.robots).toEqual(NOINDEX_ROBOTS);
  });

  it("emits valid Schema.org JSON-LD graphs for home, docs, articles, and changelog", () => {
    const home = buildHomeJsonLd({ version: "4.3.0", date: "2026-11-30" });
    const docs = buildDocsOverviewJsonLd();
    const [firstCategory] = getAllDocCategories();
    const article = buildDocArticleJsonLd(firstCategory);
    const changelog = buildChangelogJsonLd({ date: "2026-11-30" });
    const pricing = buildPricingJsonLd();

    expect(home["@context"]).toBe("https://schema.org");
    expect(home["@graph"].map((n) => n["@type"])).toEqual(["WebSite", "SoftwareApplication"]);

    expect(docs["@graph"].map((n) => n["@type"])).toEqual(["CollectionPage", "BreadcrumbList", "ItemList"]);
    expect(article["@graph"].map((n) => n["@type"])).toEqual(["TechArticle", "BreadcrumbList"]);
    expect(article["@graph"][0]).toMatchObject({
      headline: firstCategory.title,
      url: `${SITE_URL}/docs/${firstCategory.slug}`,
    });
    expect(changelog["@graph"].map((n) => n["@type"])).toEqual(["CollectionPage", "BreadcrumbList"]);
    expect(pricing["@graph"].map((n) => n["@type"])).toEqual(["WebPage", "BreadcrumbList"]);
  });
});
