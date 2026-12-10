import { create, insertMultiple, search, type AnyOrama } from "@orama/orama";
import type { Scheme } from "@/lib/scheme-types";

const SCHEME_SEARCH_SCHEMA = {
  id: "string",
  scheme_code: "string",
  state_key: "string",
  category: "string",
  department: "string",
  name_hi: "string",
  name_en: "string",
  benefit_hi: "string",
  benefit_en: "string",
  documents_text: "string",
  aliases: "string",
} as const;

const BILINGUAL_SYNONYM_GROUPS: Array<string[]> = [
  ["kisan", "kishan", "kisaan", "farmer", "krishi", "fasal", "किसान", "कृषि", "फसल"],
  ["pension", "penshon", "vridha", "widow", "vidhwa", "senior", "old age", "पेंशन", "वृद्धा", "विधवा"],
  ["ration", "rasan", "food", "grain", "wheat", "rice", "अनाज", "राशन", "खाद्य"],
  ["scholarship", "scolarship", "student", "chhatravritti", "study", "school", "college", "छात्रवृत्ति", "छात्र", "शिक्षा"],
  ["ladli", "laadli", "beti", "kanya", "girl", "women", "mahila", "maternity", "महिला", "बालिका", "लाड़ली", "कन्या"],
  ["awas", "house", "housing", "home", "ghar", "pmay", "आवास", "मकान", "घर"],
  ["health", "ayushman", "ilaj", "hospital", "medical", "bima", "स्वास्थ्य", "इलाज", "अस्पताल", "आयुष्मान"],
  ["bijli", "electricity", "solar", "surya", "power", "water", "paani", "बिजली", "सोलर", "सूर्य", "पानी"],
  ["labour", "labor", "shramik", "majdoor", "worker", "bocw", "construction", "श्रमिक", "मजदूर", "कामगार"],
  ["loan", "msme", "mudra", "business", "rozgar", "skill", "kaushal", "ऋण", "लोन", "रोजगार", "कौशल"],
];

interface SchemeSearchEntry {
  db: AnyOrama;
  schemeById: Map<string, Scheme>;
  count: number;
  fingerprint: string;
}

const indexCache = new WeakMap<Scheme[], SchemeSearchEntry>();

function buildAliasesForScheme(scheme: Scheme): string {
  const haystack = [
    scheme.id,
    scheme.scheme_code || "",
    scheme.category || "",
    scheme.department || "",
    scheme.name.en,
    scheme.name.hi,
    scheme.benefit.summary_en,
    scheme.benefit.summary_hi,
  ]
    .join(" ")
    .toLowerCase();

  const aliasTokens = new Set<string>();
  for (const group of BILINGUAL_SYNONYM_GROUPS) {
    if (group.some((kw) => haystack.includes(kw))) {
      for (const kw of group) aliasTokens.add(kw);
    }
  }
  return Array.from(aliasTokens).join(" ");
}

function getFingerprint(schemes: Scheme[]): string {
  const first = schemes[0]?.id ?? "";
  const last = schemes[schemes.length - 1]?.id ?? "";
  return `${schemes.length}:${first}:${last}`;
}

function getOrBuildIndex(schemes: Scheme[]): SchemeSearchEntry {
  const fingerprint = getFingerprint(schemes);
  const cached = indexCache.get(schemes);
  if (cached && cached.fingerprint === fingerprint) {
    return cached;
  }

  const db = create({ schema: SCHEME_SEARCH_SCHEMA });
  const schemeById = new Map<string, Scheme>();
  const docs = schemes.map((scheme) => {
    schemeById.set(scheme.id, scheme);
    return {
      id: scheme.id,
      scheme_code: scheme.scheme_code || "",
      state_key: scheme.state || "central",
      category: scheme.category || "",
      department: scheme.department || "",
      name_hi: scheme.name.hi || "",
      name_en: scheme.name.en || "",
      benefit_hi: scheme.benefit.summary_hi || "",
      benefit_en: scheme.benefit.summary_en || "",
      documents_text: (scheme.documents_required || []).join(" "),
      aliases: buildAliasesForScheme(scheme),
    };
  });

  if (docs.length > 0) {
    // Pass batchSize > docs.length so Orama executes purely synchronously without event-loop yields
    const maybePromise = insertMultiple(db, docs, docs.length + 1);
    if (maybePromise instanceof Promise) {
      // Defensive guard: standard in-memory Orama without async plugins returns string[] synchronously
      void maybePromise.catch(() => {});
    }
  }

  const entry: SchemeSearchEntry = { db, schemeById, count: schemes.length, fingerprint };
  indexCache.set(schemes, entry);
  return entry;
}

function matchesStateAndCategory(
  scheme: Scheme,
  selectedState: string,
  selectedCategory: string
): boolean {
  if (selectedState !== "all") {
    if (selectedState === "central") {
      if (scheme.state) return false;
    } else if (scheme.state !== selectedState) {
      return false;
    }
  }

  if (selectedCategory !== "all") {
    if (!scheme.category || scheme.category !== selectedCategory) {
      return false;
    }
  }

  return true;
}

function matchesExactSubstring(scheme: Scheme, lowerQuery: string): boolean {
  if (scheme.id.toLowerCase().includes(lowerQuery)) return true;
  if (scheme.scheme_code?.toLowerCase().includes(lowerQuery)) return true;
  if (scheme.department?.toLowerCase().includes(lowerQuery)) return true;
  if (scheme.name.hi.toLowerCase().includes(lowerQuery)) return true;
  if (scheme.name.en.toLowerCase().includes(lowerQuery)) return true;
  if (scheme.benefit.summary_hi.toLowerCase().includes(lowerQuery)) return true;
  if (scheme.benefit.summary_en.toLowerCase().includes(lowerQuery)) return true;
  if (scheme.documents_required?.some((d) => d.toLowerCase().includes(lowerQuery))) return true;
  return false;
}

/**
 * Offline, zero-cost bilingual + typo-tolerant scheme catalog search powered by @orama/orama,
 * combined with deterministic substring coverage for exact codes and compound Devanagari words.
 */
export function searchSchemesCatalog(
  schemes: Scheme[],
  query: string,
  selectedState = "all",
  selectedCategory = "all"
): Scheme[] {
  if (!Array.isArray(schemes) || schemes.length === 0) return [];

  const trimmed = query.trim();
  const baseFiltered = schemes.filter((s) =>
    matchesStateAndCategory(s, selectedState, selectedCategory)
  );
  if (!trimmed || baseFiltered.length === 0) {
    return baseFiltered;
  }

  const lowerQuery = trimmed.toLowerCase();
  const { db, schemeById } = getOrBuildIndex(schemes);
  const tolerance = lowerQuery.length >= 5 && !/^([a-z]{2}-\d+)/i.test(lowerQuery) ? 2 : 1;

  const searchRes = search(db, {
    term: trimmed,
    properties: [
      "scheme_code",
      "name_en",
      "name_hi",
      "aliases",
      "benefit_en",
      "benefit_hi",
      "department",
      "documents_text",
      "id",
    ],
    tolerance,
    threshold: 0.4,
    limit: schemes.length,
    boost: {
      scheme_code: 4,
      name_en: 3.2,
      name_hi: 3.2,
      aliases: 2.2,
      benefit_en: 1.5,
      benefit_hi: 1.5,
      department: 1.2,
      documents_text: 1,
    },
  });

  const ranked: Scheme[] = [];
  const seen = new Set<string>();

  // 1. Exact scheme_code or title substring matches float to the very top
  for (const scheme of baseFiltered) {
    if (
      scheme.scheme_code?.toLowerCase() === lowerQuery ||
      scheme.id.toLowerCase() === lowerQuery
    ) {
      ranked.push(scheme);
      seen.add(scheme.id);
    }
  }

  // 2. Orama BM25 + typo-tolerant matches
  if (!(searchRes instanceof Promise)) {
    for (const hit of searchRes.hits) {
      const docId = String(hit.document.id);
      if (seen.has(docId)) continue;
      const scheme = schemeById.get(docId);
      if (scheme && matchesStateAndCategory(scheme, selectedState, selectedCategory)) {
        ranked.push(scheme);
        seen.add(docId);
      }
    }
  }

  // 3. Deterministic substring catch-all (covers partial codes like "DL-0" and compound Devanagari phrases)
  for (const scheme of baseFiltered) {
    if (!seen.has(scheme.id) && matchesExactSubstring(scheme, lowerQuery)) {
      ranked.push(scheme);
      seen.add(scheme.id);
    }
  }

  return ranked;
}
