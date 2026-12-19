import { readdirSync, readFileSync, statSync, existsSync } from "fs";
import { join, resolve, sep } from "path";
import { STATE_JURISDICTION_IDS } from "@/lib/jurisdictions";
import type { Scheme } from "@/lib/scheme-types";

interface ServerIndexTarget {
  id: string;
  scheme_code: string;
  jurisdiction: string;
}

interface ServerSitemapEntry {
  id: string;
  last_verified?: string;
}

interface ServerIndex {
  version: number;
  total: number;
  byJurisdiction: Record<string, number>;
  verifyLatestCount: number;
  slugToTarget: Record<string, ServerIndexTarget>;
  sitemapEntries?: ServerSitemapEntry[];
}

let cachedSchemes: Scheme[] | null = null;
let cachedServerIndex: ServerIndex | null | undefined;
const perJurisdictionCache = new Map<string, Scheme[]>();

function jurisdictionSortKey(scheme: Scheme): string {
  const code = scheme.scheme_code || scheme.id;
  return `${scheme.jurisdiction || scheme.state || "central"}:${code}`;
}

function getPacksDir(): string {
  return resolve(process.cwd(), "data/packs");
}

export function loadServerIndex(): ServerIndex | null {
  if (cachedServerIndex !== undefined) {
    return cachedServerIndex;
  }
  const indexPath = join(getPacksDir(), "server-index.json");
  if (!existsSync(indexPath)) {
    cachedServerIndex = null;
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(indexPath, "utf-8")) as ServerIndex;
    if (!parsed || typeof parsed !== "object" || !parsed.slugToTarget) {
      cachedServerIndex = null;
      return null;
    }
    cachedServerIndex = parsed;
    return cachedServerIndex;
  } catch (err) {
    console.error("Failed to read server-index.json, falling back to directory scan:", err);
    cachedServerIndex = null;
    return null;
  }
}

const SAFE_JURISDICTION_RE = /^[a-z0-9_-]{1,40}$/;

export function loadSchemesByJurisdiction(jurisdiction: string): Scheme[] {
  const cleanJur = (jurisdiction || "").trim().toLowerCase();
  if (!cleanJur || !SAFE_JURISDICTION_RE.test(cleanJur)) return [];
  const cached = perJurisdictionCache.get(cleanJur);
  if (cached) return cached;

  const packsRoot = resolve(getPacksDir());
  const packPath = resolve(packsRoot, `${cleanJur}.json`);
  if (packPath.startsWith(packsRoot + sep) && existsSync(packPath)) {
    try {
      const parsed = JSON.parse(readFileSync(packPath, "utf-8")) as Scheme[];
      if (Array.isArray(parsed)) {
        perJurisdictionCache.set(cleanJur, parsed);
        return parsed;
      }
    } catch (err) {
      console.error(`Failed to read server pack ${cleanJur}.json:`, err);
    }
  }

  // Fallback ONLY if compiled packs do not exist
  const all = loadAllSchemesFromDisk();
  return all.filter((s) => (s.jurisdiction || s.state || "central").toLowerCase() === cleanJur);
}

function loadAllSchemesFromDisk(): Scheme[] {
  const baseDir = resolve(process.cwd(), "data/schemes");
  const seenIds = new Set<string>();
  const seenCodes = new Set<string>();
  const schemes: Scheme[] = [];

  function walk(dir: string) {
    if (!existsSync(dir)) return;
    const entries = readdirSync(dir);
    for (const entry of entries) {
      const fullPath = resolve(dir, entry);
      if (!fullPath.startsWith(baseDir + sep)) continue;
      if (statSync(fullPath).isDirectory()) {
        walk(fullPath);
      } else if (entry.endsWith(".json")) {
        try {
          const content = readFileSync(fullPath, "utf-8");
          const parsed = JSON.parse(content) as Scheme;
          if (!parsed?.id) continue;

          const normId = parsed.id.toLowerCase();
          const normCode = parsed.scheme_code?.toLowerCase();
          if (seenIds.has(normId)) continue;
          if (normCode && seenCodes.has(normCode)) continue;

          seenIds.add(normId);
          if (normCode) seenCodes.add(normCode);
          schemes.push(parsed);
        } catch (err) {
          console.error("Failed to load scheme file:", fullPath, err);
        }
      }
    }
  }

  walk(baseDir);
  schemes.sort((a, b) => jurisdictionSortKey(a).localeCompare(jurisdictionSortKey(b)));
  return schemes;
}

/**
 * Loads all scheme JSON records from compiled `data/packs/` (zero directory tree walk).
 * Falls back to walking `data/schemes/` only if compiled server packs are missing.
 */
export function loadAllSchemes(): Scheme[] {
  if (cachedSchemes && cachedSchemes.length > 0) {
    return cachedSchemes;
  }

  const index = loadServerIndex();
  if (index) {
    const jurisdictions = Object.keys(index.byJurisdiction || {});
    const seenIds = new Set<string>();
    const seenCodes = new Set<string>();
    const combined: Scheme[] = [];

    for (const jur of jurisdictions) {
      const list = loadSchemesByJurisdiction(jur);
      for (const item of list) {
        if (!item?.id) continue;
        const normId = item.id.toLowerCase();
        const normCode = item.scheme_code?.toLowerCase();
        if (seenIds.has(normId)) continue;
        if (normCode && seenCodes.has(normCode)) continue;
        seenIds.add(normId);
        if (normCode) seenCodes.add(normCode);
        combined.push(item);
      }
    }

    if (combined.length > 0) {
      combined.sort((a, b) => jurisdictionSortKey(a).localeCompare(jurisdictionSortKey(b)));
      cachedSchemes = combined;
      return combined;
    }
  }

  const diskSchemes = loadAllSchemesFromDisk();
  cachedSchemes = diskSchemes;
  return diskSchemes;
}

/**
 * Loads only the relevant state pack + central pack (max 2 server pack reads)
 * when citizen state is already known, avoiding full 5-pack reads.
 */
export function loadSchemesForCitizenState(state?: string | null): Scheme[] {
  const cleanState = (state || "").trim().toLowerCase();
  if (!cleanState) {
    return loadAllSchemes();
  }
  if (cleanState === "other" || cleanState === "central") {
    return loadSchemesByJurisdiction("central");
  }
  if (STATE_JURISDICTION_IDS.includes(cleanState)) {
    const statePack = loadSchemesByJurisdiction(cleanState);
    const centralPack = loadSchemesByJurisdiction("central");
    return [...statePack, ...centralPack];
  }
  return loadAllSchemes();
}

/**
 * Resolves an active scheme via `server-index.json` in O(1), reading only its
 * single jurisdiction pack instead of all 519 files or remaining state packs.
 */
export function findSchemeFast(idOrCode: string): Scheme | null {
  if (!idOrCode) return null;
  const key = idOrCode.trim().toLowerCase();
  if (!key) return null;

  const index = loadServerIndex();
  if (index) {
    const target = index.slugToTarget[key];
    if (!target) return null;
    const pack = loadSchemesByJurisdiction(target.jurisdiction);
    return (
      pack.find(
        (s) =>
          s.id.toLowerCase() === key ||
          (s.scheme_code && s.scheme_code.toLowerCase() === key)
      ) || null
    );
  }

  return findSchemeByIdOrCode(idOrCode, loadAllSchemes());
}

/**
 * Loads target scheme + minimal candidate pool (target jurisdiction + central pack)
 * for `/schemes/[id]` without reading all 5 state packs.
 */
export function loadSchemeDetailBundle(idOrCode: string): {
  scheme: Scheme | null;
  candidatePool: Scheme[];
} {
  const scheme = findSchemeFast(idOrCode);
  if (!scheme) {
    return { scheme: null, candidatePool: [] };
  }
  const jur = (scheme.jurisdiction || scheme.state || "central").toLowerCase();
  const targetPack = loadSchemesByJurisdiction(jur);
  if (jur === "central") {
    return { scheme, candidatePool: targetPack };
  }
  const centralPack = loadSchemesByJurisdiction("central");
  return {
    scheme,
    candidatePool: [...targetPack, ...centralPack],
  };
}

/**
 * Finds an active scheme by either its canonical slug `id` (e.g. "pm-kisan")
 * or its Master Index `scheme_code` (e.g. "DL-022", "IN-041") case-insensitively.
 */
export function findSchemeByIdOrCode(
  idOrCode: string,
  allSchemes?: Scheme[]
): Scheme | null {
  if (!idOrCode) return null;
  if (!allSchemes) {
    return findSchemeFast(idOrCode);
  }
  const key = idOrCode.trim().toLowerCase();
  return (
    allSchemes.find(
      (s) =>
        s.id.toLowerCase() === key ||
        (s.scheme_code && s.scheme_code.toLowerCase() === key)
    ) || null
  );
}

/**
 * Clears in-memory scheme cache (primarily for unit tests).
 */
export function resetSchemesCache(): void {
  cachedSchemes = null;
  cachedServerIndex = undefined;
  perJurisdictionCache.clear();
}

export function getSitemapEntriesFast(): ServerSitemapEntry[] {
  const index = loadServerIndex();
  if (index?.sitemapEntries && index.sitemapEntries.length > 0) {
    return index.sitemapEntries;
  }
  return loadAllSchemes().map((s) => ({
    id: s.id,
    last_verified: s.last_verified,
  }));
}

export function getCatalogStats(allSchemes?: Scheme[]) {
  if (!allSchemes) {
    const index = loadServerIndex();
    if (index) {
      return {
        total: index.total,
        byJurisdiction: { ...index.byJurisdiction },
        verifyLatestCount: index.verifyLatestCount,
      };
    }
  }

  const list = allSchemes || loadAllSchemes();
  const counts: Record<string, number> = {
    delhi: 0,
    haryana: 0,
    up: 0,
    punjab: 0,
    central: 0,
  };
  let verifyLatestCount = 0;

  for (const s of list) {
    const j = s.jurisdiction || s.state || "central";
    counts[j] = (counts[j] || 0) + 1;
    if (
      s.verification_status === "verify_latest_notification" ||
      s.confidence === "needs-verification"
    ) {
      verifyLatestCount++;
    }
  }

  return {
    total: list.length,
    byJurisdiction: counts,
    verifyLatestCount,
  };
}
