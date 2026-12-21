/**
 * Lightweight bilingual document label translation dictionaries and helper.
 * Backed by `data/document-labels.json` and kept intentionally separate from
 * step-by-step guide prose in `lib/document-guides.ts` so catalog and saved views
 * avoid bundling heavy acquisition instructions.
 */
import rawDocumentLabels from "@/data/document-labels.json";

const LABELS_DATA = rawDocumentLabels as unknown as {
  version: number;
  enMap: Record<string, string>;
  extraHiMap: Record<string, string>;
};

export const DOCUMENT_TRANSLATIONS_EN: Record<string, string> = LABELS_DATA.enMap;

const DOCUMENT_TRANSLATIONS_HI: Record<string, string> = Object.fromEntries(
  Object.entries(DOCUMENT_TRANSLATIONS_EN).map(([hi, en]) => [en.toLowerCase(), hi])
);

const ENGLISH_TO_HINDI_EXTRA: Record<string, string> = LABELS_DATA.extraHiMap;

/**
 * Translates any document string from scheme data into Hindi or clean English.
 */
export function translateDocumentName(docString: string, language: "hi" | "en" = "hi"): string {
  const clean = (docString || "").trim();
  if (!clean) return "";

  if (language === "hi") {
    const lower = clean.toLowerCase();
    if (DOCUMENT_TRANSLATIONS_HI[lower]) return DOCUMENT_TRANSLATIONS_HI[lower];
    if (ENGLISH_TO_HINDI_EXTRA[lower]) return ENGLISH_TO_HINDI_EXTRA[lower];
    if (/^[\x00-\x7F\u20B9]+$/.test(clean)) {
      if (lower.includes("aadhaar")) return `आधार कार्ड (${clean})`;
      if (lower.includes("domicile") || lower.includes("residence")) return `निवास प्रमाण पत्र (${clean})`;
      if (lower.includes("income")) return `आय प्रमाण पत्र (${clean})`;
      if (lower.includes("caste") || /\bsc\b|\bst\b|\bobc\b/.test(lower)) return `जाति प्रमाण पत्र (${clean})`;
      if (lower.includes("bank") || lower.includes("passbook")) return `बैंक खाता पासबुक (${clean})`;
      if (lower.includes("udid") || lower.includes("disability")) return `यूडीआईडी / दिव्यांगता प्रमाण (${clean})`;
      if (lower.includes("dbocwwb")) return `निर्माण श्रमिक बोर्ड कार्ड (${clean})`;
    }
    return clean;
  }

  if (DOCUMENT_TRANSLATIONS_EN[clean]) {
    return DOCUMENT_TRANSLATIONS_EN[clean];
  }

  const norm = clean.toLowerCase();
  if (/^[\x00-\x7F\u20B9]+$/.test(clean)) return clean;
  if (norm.includes("आधार")) return "Aadhaar Card";
  if (norm.includes("आय प्रमाण")) return "Income Certificate";
  if (norm.includes("निवास") || norm.includes("अधिवास")) return "Residence / Domicile Certificate";
  if (norm.includes("जाति")) return "Caste Certificate";
  if (norm.includes("बैंक") || norm.includes("पासबुक")) return "Bank Account Passbook";
  if (norm.includes("राशन")) return "Ration Card";
  if (norm.includes("खतौनी") || norm.includes("जमाबंदी") || norm.includes("भूमि")) return "Land Ownership Record";
  if (norm.includes("दिव्यांग") || norm.includes("विकलांग")) return "Disability Certificate (UDID)";
  if (norm.includes("फोटो")) return "Passport-Size Photograph";
  if (norm.includes("मार्कशीट") || norm.includes("अंकतालिका")) return "Educational Marksheet";
  if (norm.includes("जन्म प्रमाण")) return "Birth Certificate";
  if (norm.includes("मृत्यु प्रमाण")) return "Death Certificate";
  if (norm.includes("विवाह") || norm.includes("शादी")) return "Marriage Proof / Certificate";
  if (norm.includes("पैन")) return "PAN Card";
  if (norm.includes("मोबाइल")) return "Mobile Number";
  return clean;
}
