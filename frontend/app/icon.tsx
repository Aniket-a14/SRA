import { ImageResponse } from "next/og";

export const size = {
  width: 192,
  height: 192,
};

export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#09090b",
          color: "#fafafa",
          border: "6px solid #27272a",
          fontFamily: "system-ui, -apple-system, sans-serif",
          fontSize: "64px",
          fontWeight: 700,
          letterSpacing: "0.06em",
        }}
      >
        SRA
      </div>
    ),
    { ...size }
  );
}
