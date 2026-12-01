import type { MetadataRoute } from "next";
import { releases } from "@/content/changelog";
import { buildSitemapEntries } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  return buildSitemapEntries(releases[0]);
}
