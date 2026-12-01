import { ImageResponse } from "next/og";

export const OG_IMAGE_SIZE = {
  width: 1200,
  height: 630,
} as const;

export interface OgCardOptions {
  eyebrow: string;
  title: string;
  description: string;
  badge?: string;
}

export function renderSraOgImage({
  eyebrow,
  title,
  description,
  badge = "IEEE 830  ·  ISO 29148  ·  VOLERE  ·  AGILE PRD",
}: OgCardOptions): ImageResponse {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          backgroundColor: "#09090b",
          color: "#fafafa",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
          border: "1px solid #27272a",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div
              style={{
                width: "44px",
                height: "44px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                border: "1px solid #fafafa",
                fontSize: "18px",
                fontWeight: 700,
                letterSpacing: "0.08em",
              }}
            >
              SRA
            </div>
            <span
              style={{
                fontSize: "16px",
                letterSpacing: "0.18em",
                textTransform: "uppercase",
                color: "#a1a1aa",
              }}
            >
              {eyebrow}
            </span>
          </div>

          <div
            style={{
              fontSize: "14px",
              color: "#d4d4d8",
              border: "1px solid #27272a",
              padding: "8px 16px",
              backgroundColor: "#18181b",
            }}
          >
            sra-xi.vercel.app
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px", maxWidth: "980px" }}>
          <div
            style={{
              fontSize: title.length > 42 ? "54px" : "66px",
              fontWeight: 600,
              lineHeight: 1.08,
              letterSpacing: "-0.03em",
              color: "#ffffff",
            }}
          >
            {title}
          </div>
          <div
            style={{
              fontSize: "24px",
              lineHeight: 1.4,
              color: "#a1a1aa",
              maxWidth: "920px",
            }}
          >
            {description}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid #27272a",
            paddingTop: "24px",
            fontSize: "14px",
            letterSpacing: "0.14em",
            color: "#71717a",
          }}
        >
          <span>{badge}</span>
          <span>MULTI-AGENT REQUIREMENTS ENGINEERING</span>
        </div>
      </div>
    ),
    OG_IMAGE_SIZE
  );
}
