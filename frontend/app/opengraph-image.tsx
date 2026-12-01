import { DEFAULT_DESCRIPTION, DEFAULT_TITLE } from "@/lib/seo";
import { renderSraOgImage } from "@/components/seo/og-card";

export const alt = DEFAULT_TITLE;
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function OpenGraphImage() {
  return renderSraOgImage({
    eyebrow: "Smart Requirements Analyzer",
    title: "Requirements you can ship.",
    description: DEFAULT_DESCRIPTION,
  });
}
