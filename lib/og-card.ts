import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripVerificationTags } from "@/lib/eligibility-core";
import { findSchemeByIdOrCode } from "@/lib/schemes-loader";
import { getRedirectByLegacySlug } from "@/lib/scheme-redirects";
import { getJurisdictionDisplayName } from "@/lib/jurisdictions";

export interface OgFontEntry {
  name: string;
  data: Buffer;
  weight: 400 | 700;
  style: "normal";
}

export interface OgCardCopy {
  isRedirect: boolean;
  badgeText: string;
  titlePrimary: string;
  titleSecondary: string;
  summaryText: string;
  footerLeft: string;
  footerRight: string;
}

let cachedFonts: OgFontEntry[] | null = null;

export function getBundledDevanagariFonts(): OgFontEntry[] {
  if (cachedFonts) return cachedFonts;

  const fonts: OgFontEntry[] = [];
  const specs: Array<{ file: string; weight: 400 | 700 }> = [
    { file: "NotoSansDevanagari-Regular.ttf", weight: 400 },
    { file: "NotoSansDevanagari-Bold.ttf", weight: 700 },
  ];

  for (const spec of specs) {
    const fullPath = join(process.cwd(), "data/fonts", spec.file);
    if (!existsSync(fullPath)) continue;
    try {
      const data = readFileSync(fullPath);
      if (data && data.length > 1000) {
        fonts.push({
          name: "Noto Sans Devanagari",
          data,
          weight: spec.weight,
          style: "normal",
        });
      }
    } catch {
      // Skip unreadable font and let caller degrade gracefully
    }
  }

  cachedFonts = fonts;
  return cachedFonts;
}

export function toOgAscii(input: string, maxLen = 140): string {
  const cleaned = (input || "")
    .replace(/₹\s*/g, "Rs. ")
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3).trim()}...`;
}

export function sanitizeOgUnicode(input: string, maxLen = 140): string {
  const cleaned = stripVerificationTags(input || "")
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(cleaned);
  if (chars.length <= maxLen) return cleaned;
  return `${chars.slice(0, Math.max(0, maxLen - 1)).join("").trim()}…`;
}

export function prepareOgCardCopy(
  id: string,
  hasDevanagariFont = getBundledDevanagariFonts().length > 0
): OgCardCopy {
  const scheme = findSchemeByIdOrCode(id);
  const redirect = !scheme ? getRedirectByLegacySlug(id) : null;

  const jurisdictionLabel = scheme
    ? hasDevanagariFont
      ? getJurisdictionDisplayName(scheme.jurisdiction || scheme.state || "central", "en")
          .replace(/\s*\(NCT\)$/, "")
          .toUpperCase()
      : (scheme.state || "CENTRAL INDIA").toUpperCase()
    : "";

  const badgeText = scheme
    ? `${scheme.scheme_code || "SCHEME"} • ${jurisdictionLabel}`
    : redirect
    ? `PUBLIC NOTICE • ${redirect.status.replace(/_/g, " ").toUpperCase()}`
    : "LOKSAATHI CITIZEN GUIDE";

  if (hasDevanagariFont) {
    const titlePrimary = sanitizeOgUnicode(
      scheme
        ? scheme.name.hi || scheme.name.en
        : redirect
        ? redirect.old_name_hi || redirect.old_name_en
        : "लोकसाथी सरकारी योजना मार्गदर्शिका",
      78
    );

    const titleSecondary = toOgAscii(
      scheme
        ? scheme.name.en
        : redirect
        ? redirect.old_name_en
        : "LokSaathi Government Scheme Guide",
      88
    );

    const summaryText = sanitizeOgUnicode(
      scheme
        ? scheme.benefit.summary_hi || scheme.benefit.summary_en
        : redirect
        ? redirect.alert_message_hi || redirect.alert_message_en
        : "आधिकारिक पात्रता नियम, ज़रूरी दस्तावेज़ और दलाल-मुक्त सरकारी पोर्टल जानकारी।",
      150
    );

    return {
      isRedirect: Boolean(redirect),
      badgeText,
      titlePrimary,
      titleSecondary,
      summaryText,
      footerLeft: "केवल आधिकारिक .gov.in पोर्टल • ₹0 दलाल-मुक्त",
      footerRight: "DPDP निजता सुरक्षित",
    };
  }

  return {
    isRedirect: Boolean(redirect),
    badgeText,
    titlePrimary: toOgAscii(
      scheme
        ? scheme.name.en
        : redirect
        ? redirect.old_name_en
        : "LokSaathi Government Scheme Guide",
      88
    ),
    titleSecondary: "",
    summaryText: toOgAscii(
      scheme
        ? scheme.benefit.summary_en
        : redirect
        ? redirect.alert_message_en
        : "Check statutory eligibility criteria, required documents, and official portals free.",
      165
    ),
    footerLeft: "Official Portals Only | Anti-Dalal Fee Transparency",
    footerRight: "DPDP Privacy-First",
  };
}
