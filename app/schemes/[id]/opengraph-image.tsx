import { ImageResponse } from "next/og";
import { loadAllSchemes, findSchemeByIdOrCode } from "@/lib/schemes-loader";
import { getRedirectByLegacySlug } from "@/lib/scheme-redirects";

export const alt = "LokSaathi Verified Government Scheme Card";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

function toOgAscii(input: string, maxLen = 140): string {
  const cleaned = (input || "")
    .replace(/₹\s*/g, "Rs. ")
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3).trim()}...`;
}

export default async function Image({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const allSchemes = loadAllSchemes();
  const scheme = findSchemeByIdOrCode(id, allSchemes);
  const redirect = !scheme ? getRedirectByLegacySlug(id) : null;

  const badgeText = scheme
    ? `${scheme.scheme_code || "SCHEME"} | ${(scheme.state || "CENTRAL INDIA").toUpperCase()}`
    : redirect
    ? `PUBLIC NOTICE | ${redirect.status.replace(/_/g, " ").toUpperCase()}`
    : "LOKSAATHI CITIZEN GUIDE";

  const titleText = toOgAscii(
    scheme
      ? scheme.name.en
      : redirect
      ? redirect.old_name_en
      : "LokSaathi Government Scheme Guide",
    90
  );

  const summaryText = toOgAscii(
    scheme
      ? scheme.benefit.summary_en
      : redirect
      ? redirect.alert_message_en
      : "Check statutory eligibility criteria, required documents, and official portals free.",
    165
  );

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          background: "linear-gradient(135deg, #0f172a 0%, #1e3a8a 60%, #1d4ed8 100%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div
              style={{
                width: "54px",
                height: "54px",
                borderRadius: "14px",
                background: "#2563eb",
                border: "2px solid #93c5fd",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "24px",
                fontWeight: 900,
              }}
            >
              LS
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: "26px", fontWeight: 800 }}>LokSaathi</span>
              <span style={{ fontSize: "15px", color: "#bfdbfe" }}>
                100% Free Citizen Welfare Navigator
              </span>
            </div>
          </div>

          <div
            style={{
              background: redirect ? "#f59e0b" : "#10b981",
              color: "#0f172a",
              padding: "10px 20px",
              borderRadius: "999px",
              fontSize: "18px",
              fontWeight: 800,
            }}
          >
            {badgeText}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <div style={{ fontSize: "46px", fontWeight: 900, lineHeight: 1.15 }}>
            {titleText}
          </div>
          <div
            style={{
              background: "rgba(255, 255, 255, 0.12)",
              border: "1px solid rgba(255, 255, 255, 0.25)",
              borderRadius: "20px",
              padding: "22px 26px",
              fontSize: "24px",
              lineHeight: 1.4,
              color: "#f8fafc",
            }}
          >
            {summaryText}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid rgba(255, 255, 255, 0.22)",
            paddingTop: "20px",
            fontSize: "19px",
            color: "#dbeafe",
          }}
        >
          <span>Official Portals Only | Anti-Dalal Fee Transparency</span>
          <span>DPDP Privacy-First</span>
        </div>
      </div>
    ),
    {
      ...size,
    }
  );
}
