import { ImageResponse } from "next/og";
import { getBundledDevanagariFonts, prepareOgCardCopy } from "@/lib/og-card";

export const alt = "LokSaathi Verified Government Scheme Card";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default async function Image({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const fonts = getBundledDevanagariFonts();
  const hasDevanagariFont = fonts.length > 0;
  const copy = prepareOgCardCopy(id, hasDevanagariFont);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "48px 60px",
          background: "linear-gradient(135deg, #0f172a 0%, #1e3a8a 60%, #1d4ed8 100%)",
          color: "#ffffff",
          fontFamily: hasDevanagariFont
            ? '"Noto Sans Devanagari", sans-serif'
            : "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div
              style={{
                width: "56px",
                height: "56px",
                borderRadius: "14px",
                background: "#2563eb",
                border: "2px solid #93c5fd",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: hasDevanagariFont ? "28px" : "24px",
                fontWeight: 700,
              }}
            >
              {hasDevanagariFont ? "लो" : "LS"}
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: "26px", fontWeight: 700 }}>
                {hasDevanagariFont ? "LokSaathi (लोकसाथी)" : "LokSaathi"}
              </span>
              <span style={{ fontSize: "16px", color: "#bfdbfe", fontWeight: 400 }}>
                {hasDevanagariFont
                  ? "₹0 दलाल-मुक्त नागरिक कल्याण सहायक"
                  : "100% Free Citizen Welfare Navigator"}
              </span>
            </div>
          </div>

          <div
            style={{
              background: copy.isRedirect ? "#f59e0b" : "#10b981",
              color: "#0f172a",
              padding: "10px 22px",
              borderRadius: "999px",
              fontSize: "18px",
              fontWeight: 700,
              display: "flex",
            }}
          >
            {copy.badgeText}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <div style={{ fontSize: "42px", fontWeight: 700, lineHeight: 1.2 }}>
              {copy.titlePrimary}
            </div>
            {copy.titleSecondary && (
              <div style={{ fontSize: "22px", fontWeight: 400, color: "#bfdbfe" }}>
                {copy.titleSecondary}
              </div>
            )}
          </div>

          <div
            style={{
              background: "rgba(255, 255, 255, 0.12)",
              border: "1px solid rgba(255, 255, 255, 0.25)",
              borderRadius: "20px",
              padding: "20px 26px",
              fontSize: "23px",
              fontWeight: 400,
              lineHeight: 1.45,
              color: "#f8fafc",
              display: "flex",
            }}
          >
            {copy.summaryText}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid rgba(255, 255, 255, 0.22)",
            paddingTop: "18px",
            fontSize: "18px",
            fontWeight: 400,
            color: "#dbeafe",
          }}
        >
          <span>{copy.footerLeft}</span>
          <span>{copy.footerRight}</span>
        </div>
      </div>
    ),
    {
      ...size,
      ...(fonts.length > 0 ? { fonts } : {}),
    }
  );
}
