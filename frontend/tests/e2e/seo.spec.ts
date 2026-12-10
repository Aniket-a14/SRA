import { expect, test } from "@playwright/test";

test.describe("SEO metadata, crawler endpoints, and structured data", () => {
  test("home page exposes canonical, OpenGraph, Twitter, viewport without maximum-scale, and JSON-LD", async ({
    page,
  }) => {
    await page.goto("/");

    await expect(page).toHaveTitle("SRA - Smart Requirements Analyzer");
    const description = await page.locator('meta[name="description"]').getAttribute("content");
    expect(description).toContain("23 built-in types");

    const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
    expect(canonical).toMatch(/^https:\/\/sra-xi\.vercel\.app\/?$/);

    const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
    expect(viewport).toContain("width=device-width");
    expect(viewport).not.toContain("maximum-scale");

    const ogTitle = await page.locator('meta[property="og:title"]').getAttribute("content");
    const ogImage = await page.locator('meta[property="og:image"]').getAttribute("content");
    const twitterCard = await page.locator('meta[name="twitter:card"]').getAttribute("content");
    expect(ogTitle).toBe("SRA - Smart Requirements Analyzer");
    expect(ogImage).toContain("/opengraph-image");
    expect(twitterCard).toBe("summary_large_image");

    const jsonLdRaw = await page.locator('script#sra-home-jsonld[type="application/ld+json"]').textContent();
    expect(jsonLdRaw).toBeTruthy();
    const parsed = JSON.parse(jsonLdRaw!);
    expect(parsed["@graph"].map((n: { "@type": string }) => n["@type"])).toEqual([
      "WebSite",
      "SoftwareApplication",
    ]);
  });

  test("docs overview and category articles expose per-page titles, canonicals, and TechArticle JSON-LD", async ({
    page,
  }) => {
    await page.goto("/docs");
    await expect(page).toHaveTitle("Documentation | SRA");
    expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toBe(
      "https://sra-xi.vercel.app/docs"
    );

    await page.goto("/docs/pipeline");
    await expect(page).toHaveTitle("How It Works Docs | SRA");
    expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toBe(
      "https://sra-xi.vercel.app/docs/pipeline"
    );
    const ogImage = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect(ogImage).toContain("/docs/pipeline/opengraph-image");

    const articleLdRaw = await page
      .locator('script#sra-doc-article-jsonld[type="application/ld+json"]')
      .textContent();
    const articleLd = JSON.parse(articleLdRaw!);
    expect(articleLd["@graph"].map((n: { "@type": string }) => n["@type"])).toEqual([
      "TechArticle",
      "BreadcrumbList",
    ]);
  });

  test("the removed operations chapter sends readers to the docs", async ({ page }) => {
    await page.goto("/docs/operations");
    await expect(page).toHaveURL(/\/docs$/);
    await expect(page).toHaveTitle("Documentation | SRA");
  });

  test("auth routes emit noindex robots directive", async ({ page }) => {
    await page.goto("/auth/login");
    const robots = await page.locator('meta[name="robots"]').getAttribute("content");
    expect(robots).toContain("noindex");
    expect(robots).toContain("nofollow");
  });

  test("serves valid robots.txt, sitemap.xml, manifest.webmanifest, icons, and OG image", async ({
    request,
  }) => {
    const robotsRes = await request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain("Sitemap: https://sra-xi.vercel.app/sitemap.xml");
    expect(robotsText).toContain("Disallow: /auth/");

    const sitemapRes = await request.get("/sitemap.xml");
    expect(sitemapRes.status()).toBe(200);
    const sitemapXml = await sitemapRes.text();
    expect(sitemapXml).toContain("<loc>https://sra-xi.vercel.app/pricing</loc>");
    expect(sitemapXml).toContain("<loc>https://sra-xi.vercel.app/docs/pipeline</loc>");
    expect(sitemapXml).toContain("<loc>https://sra-xi.vercel.app/changelog</loc>");
    expect(sitemapXml).not.toContain("/auth/");
    expect(sitemapXml).not.toContain("/org/");
    expect(sitemapXml).not.toContain("/projects");

    const manifestRes = await request.get("/manifest.webmanifest");
    expect(manifestRes.status()).toBe(200);
    const manifestJson = await manifestRes.json();
    expect(manifestJson.short_name).toBe("SRA");
    expect(manifestJson.start_url).toBe("/");

    const ogRes = await request.get("/opengraph-image");
    expect(ogRes.status()).toBe(200);
    expect(ogRes.headers()["content-type"]).toContain("image/png");

    const iconRes = await request.get("/icon");
    expect(iconRes.status()).toBe(200);
    expect(iconRes.headers()["content-type"]).toContain("image/png");
  });

  test("pricing page renders editorial tiers, billing toggle, and org registration CTA", async ({
    page,
  }) => {
    await page.goto("/pricing");
    await expect(page).toHaveTitle("Pricing | SRA");
    await expect(page.getByRole("heading", { name: "Simple pricing. Your own AI key." })).toBeVisible();
    await page.getByRole("button", { name: "Monthly" }).click();
    await expect(page.getByText("$19", { exact: true })).toBeVisible();
    await expect(page.getByText("$49", { exact: true })).toBeVisible();
    await expect(page.getByText("per month").first()).toBeVisible();
    await expect(page.getByText("Custom", { exact: true })).toBeVisible();
    await expect(page.getByText("7 day free trial, then priced to your needs")).toBeVisible();
    await expect(page.getByText(/3 analyses a day/i).first()).toBeVisible();
    const orgCta = page.getByRole("link", { name: /Create Organization workspace/i });
    await expect(orgCta).toHaveAttribute("href", "/auth/login?mode=org&action=register");
  });
});
