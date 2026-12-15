import catalogMetaData from "@/data/catalog-meta.json";
import { JURISDICTIONS, STATE_JURISDICTIONS } from "@/lib/jurisdictions";

export const TOTAL_SCHEMES: number = catalogMetaData.totalSchemes;
export const STATE_JURISDICTION_COUNT: number = catalogMetaData.stateCount;
export const BY_JURISDICTION_COUNTS: Record<string, number> = catalogMetaData.byJurisdiction;

export function formatStatesList(lang: "hi" | "en", includeCentral = true): string {
  const clean = (label: string) => label.replace(/\s*\(NCT\)$/, "").trim();
  const stateNames = STATE_JURISDICTIONS.map((j) => clean(j.display[lang]));
  const all = includeCentral
    ? [lang === "hi" ? "केंद्र" : "Central Government", ...stateNames]
    : stateNames;

  if (all.length <= 1) return all[0] || "";
  const head = all.slice(0, -1).join(", ");
  const tail = all[all.length - 1];
  return lang === "hi" ? `${head} और ${tail}` : `${head}, and ${tail}`;
}

export function formatJurisdictionCountsLine(lang: "hi" | "en"): string {
  const parts: string[] = [];
  const shortEn: Record<string, string> = {
    delhi: "Delhi",
    haryana: "Haryana",
    up: "UP",
    punjab: "Punjab",
    central: "Central",
  };
  const shortHi: Record<string, string> = {
    delhi: "दिल्ली",
    haryana: "हरियाणा",
    up: "यूपी",
    punjab: "पंजाब",
    central: "केंद्र",
  };

  for (const j of JURISDICTIONS) {
    const count = BY_JURISDICTION_COUNTS[j.id] ?? 0;
    const label =
      lang === "hi"
        ? shortHi[j.id] || j.display.hi
        : shortEn[j.id] || j.display.en;
    parts.push(`${label} ${count}`);
  }
  return lang === "hi" ? parts.join(" • ") : parts.join(", ");
}
