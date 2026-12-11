import type { Metadata } from "next";
import type { MetadataRoute } from "next";
import { getAllDocCategories, type DocCategory } from "@/lib/docs-data";

export interface ReleaseMetaSummary {
  version?: string;
  date?: string;
}

function resolveSiteUrl(): string {
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`
      : "");
  const fallback = "https://sra-xi.vercel.app";
  const raw = configured || fallback;
  try {
    return new URL(raw).toString().replace(/\/$/, "");
  } catch {
    return fallback;
  }
}

export const SITE_URL = resolveSiteUrl();
export const SITE_NAME = "SRA - Smart Requirements Analyzer";
export const SHORT_SITE_NAME = "SRA";
export const DEFAULT_TITLE = "SRA - Smart Requirements Analyzer";
export const DEFAULT_DESCRIPTION =
  "Turn notes into reviewed requirements, validation, design, test and security documents with AI. Choose from 23 built-in types or your own template, work on them together, and keep them matched to your code.";

export const SEO_KEYWORDS: string[] = [
  "Smart Requirements Analyzer",
  "SRA",
  "Requirements Engineering",
  "SRS Generator",
  "IEEE 830",
  "ISO/IEC/IEEE 29148",
  "Volere Requirements",
  "Agile PRD",
  "AI Requirements Writing",
  "Software Architecture",
  "Requirements Traceability",
  "Collaborative Specification Editing",
  "Validation Documentation",
];

export const DEFAULT_ROBOTS: Metadata["robots"] = {
  index: true,
  follow: true,
  googleBot: {
    index: true,
    follow: true,
    "max-video-preview": -1,
    "max-image-preview": "large",
    "max-snippet": -1,
  },
};

export const NOINDEX_ROBOTS: Metadata["robots"] = {
  index: false,
  follow: false,
  nocache: true,
  googleBot: {
    index: false,
    follow: false,
    noimageindex: true,
  },
};

export function canonicalUrl(path = "/"): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return normalized === "/" ? SITE_URL : `${SITE_URL}${normalized}`;
}

export interface PageMetadataOptions {
  title: string;
  description: string;
  path: string;
  absoluteTitle?: boolean;
  type?: "website" | "article";
  noIndex?: boolean;
  keywords?: string[];
}

export function createPageMetadata({
  title,
  description,
  path,
  absoluteTitle = false,
  type = "website",
  noIndex = false,
  keywords,
}: PageMetadataOptions): Metadata {
  const fullTitle = absoluteTitle ? title : `${title} | ${SHORT_SITE_NAME}`;
  const url = canonicalUrl(path);

  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    ...(keywords ? { keywords } : {}),
    alternates: {
      canonical: path,
    },
    robots: noIndex ? NOINDEX_ROBOTS : DEFAULT_ROBOTS,
    openGraph: {
      type,
      locale: "en_US",
      url,
      siteName: SITE_NAME,
      title: fullTitle,
      description,
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
    },
  };
}

export function buildRobotsConfig(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/pricing", "/developers", "/docs", "/docs/", "/changelog", "/privacy", "/terms"],
        disallow: [
          "/api/",
          "/auth/",
          "/cli/",
          "/analysis/",
          "/projects/",
          "/teams/",
          "/org/",
          "/settings/",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}

function resolveReleaseDate(latestRelease?: ReleaseMetaSummary | null): Date {
  const latest = latestRelease?.date;
  const parsed = latest ? new Date(latest) : new Date("2026-11-30T00:00:00.000Z");
  return Number.isNaN(parsed.getTime()) ? new Date("2026-11-30T00:00:00.000Z") : parsed;
}

export function buildSitemapEntries(latestRelease?: ReleaseMetaSummary | null): MetadataRoute.Sitemap {
  const latestReleaseDate = resolveReleaseDate(latestRelease);
  const legalDate = new Date("2026-12-08T00:00:00.000Z");

  const docEntries: MetadataRoute.Sitemap = getAllDocCategories().map((cat) => ({
    url: canonicalUrl(`/docs/${cat.slug}`),
    lastModified: latestReleaseDate,
    changeFrequency: "weekly",
    priority: 0.8,
  }));

  return [
    {
      url: canonicalUrl("/"),
      lastModified: latestReleaseDate,
      changeFrequency: "weekly",
      priority: 1.0,
    },
    {
      url: canonicalUrl("/pricing"),
      lastModified: latestReleaseDate,
      changeFrequency: "weekly",
      priority: 0.85,
    },
    {
      url: canonicalUrl("/developers"),
      lastModified: latestReleaseDate,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: canonicalUrl("/docs"),
      lastModified: latestReleaseDate,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    ...docEntries,
    {
      url: canonicalUrl("/changelog"),
      lastModified: latestReleaseDate,
      changeFrequency: "weekly",
      priority: 0.7,
    },
    {
      url: canonicalUrl("/privacy"),
      lastModified: legalDate,
      changeFrequency: "yearly",
      priority: 0.4,
    },
    {
      url: canonicalUrl("/terms"),
      lastModified: legalDate,
      changeFrequency: "yearly",
      priority: 0.4,
    },
  ];
}

export function buildHomeJsonLd(latestRelease?: ReleaseMetaSummary | null) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: SITE_URL,
        name: SITE_NAME,
        description: DEFAULT_DESCRIPTION,
        inLanguage: "en-US",
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#application`,
        name: SITE_NAME,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Web, Linux, macOS, Windows",
        url: SITE_URL,
        ...(latestRelease?.version ? { softwareVersion: latestRelease.version } : {}),
        description: DEFAULT_DESCRIPTION,
        featureList: [
          "AI-drafted, reviewed specifications in 11 built-in standards or your own Word and PDF templates",
          "Organizations with six roles, GAMP 5 validation suites and approved versions",
          "Learns from your finalised documents, with an option to keep indexing in-house",
          "Live collaborative editing, GitHub Issues sync and coding-assistant connection",
          "PDF, Word, Markdown and CSV export",
          "Use your own Gemini, OpenAI, Claude, Grok or Groq key",
          "Command line tool to keep specifications and code in step",
        ],
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
        releaseNotes: canonicalUrl("/changelog"),
      },
    ],
  };
}

export function buildDocsOverviewJsonLd() {
  const categories = getAllDocCategories();
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        name: "SRA Documentation",
        description:
          "How to create, review and share requirements documents with SRA, plus developer guides.",
        url: canonicalUrl("/docs"),
        inLanguage: "en-US",
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: canonicalUrl("/") },
          { "@type": "ListItem", position: 2, name: "Documentation", item: canonicalUrl("/docs") },
        ],
      },
      {
        "@type": "ItemList",
        itemListElement: categories.map((cat, idx) => ({
          "@type": "ListItem",
          position: idx + 1,
          name: cat.title,
          url: canonicalUrl(`/docs/${cat.slug}`),
        })),
      },
    ],
  };
}

export function buildDocArticleJsonLd(category: DocCategory) {
  const articleUrl = canonicalUrl(`/docs/${category.slug}`);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        headline: category.title,
        description: category.description,
        url: articleUrl,
        mainEntityOfPage: articleUrl,
        inLanguage: "en-US",
        author: {
          "@type": "Organization",
          name: SHORT_SITE_NAME,
          url: SITE_URL,
        },
        publisher: {
          "@type": "Organization",
          name: SHORT_SITE_NAME,
          url: SITE_URL,
        },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: canonicalUrl("/") },
          { "@type": "ListItem", position: 2, name: "Documentation", item: canonicalUrl("/docs") },
          {
            "@type": "ListItem",
            position: 3,
            name: category.shortTitle || category.title,
            item: articleUrl,
          },
        ],
      },
    ],
  };
}

export function buildChangelogJsonLd(latestRelease?: ReleaseMetaSummary | null) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        name: "SRA Changelog",
        description:
          "What is new in SRA.",
        url: canonicalUrl("/changelog"),
        ...(latestRelease?.date ? { dateModified: latestRelease.date } : {}),
        inLanguage: "en-US",
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: canonicalUrl("/") },
          { "@type": "ListItem", position: 2, name: "Changelog", item: canonicalUrl("/changelog") },
        ],
      },
    ],
  };
}

export function buildPricingJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        name: "SRA Pricing",
        description:
          "Plans for individuals, teams and regulated organizations.",
        url: canonicalUrl("/pricing"),
        inLanguage: "en-US",
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: canonicalUrl("/") },
          { "@type": "ListItem", position: 2, name: "Pricing", item: canonicalUrl("/pricing") },
        ],
      },
    ],
  };
}
