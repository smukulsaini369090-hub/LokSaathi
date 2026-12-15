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

export type JurisdictionFilterScope = "all" | "state_plus_central" | "state_only" | "central_only";

interface SharedSearchIndex {
  db: AnyOrama;
  schemeById: Map<string, Scheme>;
  indexedSignatures: Map<string, string>;
}

let sharedIndex: SharedSearchIndex | null = null;

function createEmptyIndex(): SharedSearchIndex {
  return {
    db: create({ schema: SCHEME_SEARCH_SCHEMA }),
    schemeById: new Map<string, Scheme>(),
    indexedSignatures: new Map<string, string>(),
  };
}

export function resetSearchIndexCache(): void {
  sharedIndex = null;
}

export function getIndexedSchemeCount(): number {
  return sharedIndex?.indexedSignatures.size ?? 0;
}

export function getSchemeJurisdictionKey(scheme: Scheme): string {
  return (scheme.jurisdiction || scheme.state || "central").toLowerCase();
}

function getSchemeSignature(scheme: Scheme): string {
  return `${getSchemeJurisdictionKey(scheme)}|${scheme.scheme_code || ""}|${scheme.name?.en || ""}|${scheme.name?.hi || ""}`;
}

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

function toOramaDoc(scheme: Scheme) {
  return {
    id: scheme.id,
    scheme_code: scheme.scheme_code || "",
    state_key: getSchemeJurisdictionKey(scheme),
    category: scheme.category || "",
    department: scheme.department || "",
    name_hi: scheme.name.hi || "",
    name_en: scheme.name.en || "",
    benefit_hi: scheme.benefit.summary_hi || "",
    benefit_en: scheme.benefit.summary_en || "",
    documents_text: (scheme.documents_required || []).join(" "),
    aliases: buildAliasesForScheme(scheme),
  };
}

function insertDocsSynchronously(idx: SharedSearchIndex, list: Scheme[]): SharedSearchIndex {
  if (list.length === 0) return idx;

  // Reset if any existing ID was replaced by a different test fixture / version
  for (const scheme of list) {
    const existingSig = idx.indexedSignatures.get(scheme.id);
    if (existingSig !== undefined && existingSig !== getSchemeSignature(scheme)) {
      const rebuilt = createEmptyIndex();
      sharedIndex = rebuilt;
      idx = rebuilt;
      break;
    }
  }

  const seenInBatch = new Set<string>();
  const pendingDocs: ReturnType<typeof toOramaDoc>[] = [];

  for (const scheme of list) {
    if (!scheme?.id) continue;
    if (seenInBatch.has(scheme.id)) continue;
    seenInBatch.add(scheme.id);

    idx.schemeById.set(scheme.id, scheme);
    if (idx.indexedSignatures.has(scheme.id)) continue;

    idx.indexedSignatures.set(scheme.id, getSchemeSignature(scheme));
    pendingDocs.push(toOramaDoc(scheme));
  }

  if (pendingDocs.length > 0) {
    // Pass batchSize > pendingDocs.length so Orama executes synchronously without yielding
    const maybePromise = insertMultiple(idx.db, pendingDocs, pendingDocs.length + 1);
    if (maybePromise instanceof Promise) {
      void maybePromise.catch(() => {});
    }
  }

  return idx;
}

function getOrEnsureSharedIndex(schemes: Scheme[]): SharedSearchIndex {
  if (!sharedIndex) {
    sharedIndex = createEmptyIndex();
  }
  sharedIndex = insertDocsSynchronously(sharedIndex, schemes);
  return sharedIndex;
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== "undefined" && typeof (window as unknown as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback === "function") {
      (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(
        () => resolve(),
        { timeout: 50 }
      );
      return;
    }
    setTimeout(resolve, 0);
  });
}

/**
 * Progressively warms the Orama search index across idle chunks (`useEffect`),
 * deduplicating IDs beforehand so `DOCUMENT_ALREADY_EXISTS` is impossible.
 */
export async function warmSearchIndex(
  schemes: Scheme[],
  signal?: AbortSignal
): Promise<void> {
  if (!Array.isArray(schemes) || schemes.length === 0) return;
  if (!sharedIndex) {
    sharedIndex = createEmptyIndex();
  }

  const CHUNK_SIZE = 40;
  for (let i = 0; i < schemes.length; i += CHUNK_SIZE) {
    if (signal?.aborted) return;
    const chunk = schemes.slice(i, i + CHUNK_SIZE);
    sharedIndex = insertDocsSynchronously(sharedIndex || createEmptyIndex(), chunk);
    if (i + CHUNK_SIZE < schemes.length) {
      await yieldToMainThread();
    }
  }
}

export function matchesStateAndCategory(
  scheme: Scheme,
  selectedState: string,
  selectedCategory: string,
  jurisdictionScope?: JurisdictionFilterScope
): boolean {
  const jur = getSchemeJurisdictionKey(scheme);
  const cleanState = (selectedState || "all").toLowerCase();

  if (jurisdictionScope) {
    if (jurisdictionScope === "central_only") {
      if (jur !== "central") return false;
    } else if (jurisdictionScope === "state_only") {
      if (cleanState !== "all" && cleanState !== "central" && cleanState !== "other") {
        if (jur !== cleanState) return false;
      } else if (cleanState === "central" || cleanState === "other") {
        if (jur !== "central") return false;
      }
    } else if (jurisdictionScope === "state_plus_central") {
      if (cleanState !== "all" && cleanState !== "central" && cleanState !== "other") {
        if (jur !== cleanState && jur !== "central") return false;
      } else if (cleanState === "central" || cleanState === "other") {
        if (jur !== "central") return false;
      }
    }
  } else if (cleanState !== "all") {
    if (cleanState === "central" || cleanState === "other") {
      if (jur !== "central") return false;
    } else if (cleanState.endsWith("+central")) {
      const targetState = cleanState.slice(0, -"+central".length);
      if (jur !== targetState && jur !== "central") return false;
    } else if (jur !== cleanState) {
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
 * kept synchronous for useMemo while deduplicating IDs against incremental background warming.
 */
export function searchSchemesCatalog(
  schemes: Scheme[],
  query: string,
  selectedState = "all",
  selectedCategory = "all",
  jurisdictionScope?: JurisdictionFilterScope
): Scheme[] {
  if (!Array.isArray(schemes) || schemes.length === 0) return [];

  const trimmed = query.trim();
  const baseFiltered = schemes.filter((s) =>
    matchesStateAndCategory(s, selectedState, selectedCategory, jurisdictionScope)
  );
  if (!trimmed || baseFiltered.length === 0) {
    return baseFiltered;
  }

  const allowedIds = new Set(baseFiltered.map((s) => s.id));
  const lowerQuery = trimmed.toLowerCase();
  const idx = getOrEnsureSharedIndex(schemes);
  const tolerance = lowerQuery.length >= 5 && !/^([a-z]{2}-\d+)/i.test(lowerQuery) ? 2 : 1;

  const searchRes = search(idx.db, {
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
    limit: Math.max(schemes.length, idx.indexedSignatures.size),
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

  // 1. Exact scheme_code or id matches float to the very top
  for (const scheme of baseFiltered) {
    if (
      scheme.scheme_code?.toLowerCase() === lowerQuery ||
      scheme.id.toLowerCase() === lowerQuery
    ) {
      ranked.push(scheme);
      seen.add(scheme.id);
    }
  }

  // 2. Orama BM25 + typo-tolerant matches scoped to current active scheme list
  if (!(searchRes instanceof Promise)) {
    for (const hit of searchRes.hits) {
      const docId = String(hit.document.id);
      if (seen.has(docId) || !allowedIds.has(docId)) continue;
      const scheme = idx.schemeById.get(docId);
      if (scheme) {
        ranked.push(scheme);
        seen.add(docId);
      }
    }
  }

  // 3. Deterministic substring catch-all
  for (const scheme of baseFiltered) {
    if (!seen.has(scheme.id) && matchesExactSubstring(scheme, lowerQuery)) {
      ranked.push(scheme);
      seen.add(scheme.id);
    }
  }

  return ranked;
}
