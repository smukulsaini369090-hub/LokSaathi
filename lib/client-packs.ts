/**
 * Client-Side Scheme Pack Loader with 404/410 Self-Heal Retry.
 * Reads `/packs/manifest.json` (must-revalidate) and lazily loads immutable hashed
 * jurisdiction packs or ultra-slim lookup slugs for offline / 2G budgets.
 */
import { STATE_JURISDICTION_IDS } from "@/lib/jurisdictions";
import type { Scheme } from "@/lib/scheme-types";

export interface PackManifestEntry {
  file: string;
  count: number;
  hash: string;
  rawBytes: number;
  gzipBytes: number;
}

export interface PackManifest {
  version: number;
  totalSchemes: number;
  lookupSlugs: PackManifestEntry;
  packs: Record<string, PackManifestEntry>;
}

export interface LookupSlugEntry {
  id: string;
  c: string;
  j: string;
}

export interface ClientPackLoadOptions {
  fetchImpl?: typeof fetch;
  forceRefresh?: boolean;
}

let cachedManifest: PackManifest | null = null;
let manifestInFlight: Promise<PackManifest> | null = null;
let cachedLookupSlugs: LookupSlugEntry[] | null = null;
const cachedPacks = new Map<string, Scheme[]>();
const packInFlight = new Map<string, Promise<unknown>>();

export function resetClientPacksCache(): void {
  cachedManifest = null;
  manifestInFlight = null;
  cachedLookupSlugs = null;
  cachedPacks.clear();
  packInFlight.clear();
}

function getFetcher(customFetch?: typeof fetch): typeof fetch {
  return customFetch ?? fetch;
}

export async function loadClientManifest(
  options: ClientPackLoadOptions = {}
): Promise<PackManifest> {
  const { fetchImpl, forceRefresh = false } = options;
  if (!forceRefresh && cachedManifest) {
    return cachedManifest;
  }
  if (!forceRefresh && manifestInFlight) {
    return manifestInFlight;
  }

  const doFetch = async (): Promise<PackManifest> => {
    const res = await getFetcher(fetchImpl)("/packs/manifest.json", {
      cache: forceRefresh ? "no-store" : "default",
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch /packs/manifest.json (HTTP ${res.status})`);
    }
    const parsed = (await res.json()) as PackManifest;
    if (!parsed || typeof parsed !== "object" || !parsed.packs || !parsed.lookupSlugs) {
      throw new Error("Invalid /packs/manifest.json schema");
    }
    cachedManifest = parsed;
    return parsed;
  };

  manifestInFlight = doFetch().finally(() => {
    manifestInFlight = null;
  });
  return manifestInFlight;
}

async function fetchHashedPackWithSelfHeal<T>(
  resolveFileName: (manifest: PackManifest) => string | undefined,
  options: ClientPackLoadOptions = {}
): Promise<T> {
  const { fetchImpl, forceRefresh = false } = options;
  const fetcher = getFetcher(fetchImpl);

  const attempt = async (refreshManifest: boolean): Promise<Response> => {
    const manifest = await loadClientManifest({
      fetchImpl: fetcher,
      forceRefresh: refreshManifest,
    });
    const fileName = resolveFileName(manifest);
    if (!fileName) {
      throw new Error("Requested scheme pack is not listed in manifest.json");
    }
    return fetcher(`/packs/${fileName}`);
  };

  let res = await attempt(forceRefresh);
  if (res.status === 404 || res.status === 410) {
    // Stale manifest pointing at superseded hashed asset — bust cache once and retry
    cachedManifest = null;
    res = await attempt(true);
  }

  if (!res.ok) {
    throw new Error(`Failed to load scheme pack (HTTP ${res.status})`);
  }

  return (await res.json()) as T;
}

export async function loadLookupSlugs(
  options: ClientPackLoadOptions = {}
): Promise<LookupSlugEntry[]> {
  if (!options.forceRefresh && cachedLookupSlugs) {
    return cachedLookupSlugs;
  }
  const cacheKey = "__lookup_slugs__";
  const existing = !options.forceRefresh ? packInFlight.get(cacheKey) : undefined;
  if (existing) {
    return existing as Promise<LookupSlugEntry[]>;
  }

  const promise = fetchHashedPackWithSelfHeal<LookupSlugEntry[]>(
    (m) => m.lookupSlugs?.file,
    options
  )
    .then((entries) => {
      cachedLookupSlugs = entries;
      return entries;
    })
    .finally(() => {
      packInFlight.delete(cacheKey);
    });

  packInFlight.set(cacheKey, promise);
  return promise;
}

export async function resolveLookupTarget(
  idOrCode: string,
  options: ClientPackLoadOptions = {}
): Promise<LookupSlugEntry | null> {
  const clean = (idOrCode || "").trim().toLowerCase();
  if (!clean) return null;
  const slugs = await loadLookupSlugs(options);
  return (
    slugs.find(
      (entry) =>
        entry.id.toLowerCase() === clean ||
        (entry.c && entry.c.toLowerCase() === clean)
    ) || null
  );
}

export async function loadClientJurisdictionPack(
  jurisdiction: string,
  options: ClientPackLoadOptions = {}
): Promise<Scheme[]> {
  const cleanJur = (jurisdiction || "").trim().toLowerCase();
  if (!cleanJur) return [];
  if (!options.forceRefresh && cachedPacks.has(cleanJur)) {
    return cachedPacks.get(cleanJur)!;
  }

  const cacheKey = `jur:${cleanJur}`;
  const existing = !options.forceRefresh ? packInFlight.get(cacheKey) : undefined;
  if (existing) {
    return existing as Promise<Scheme[]>;
  }

  const promise = fetchHashedPackWithSelfHeal<Scheme[]>(
    (m) => m.packs[cleanJur]?.file,
    options
  )
    .then((schemes) => {
      cachedPacks.set(cleanJur, schemes);
      return schemes;
    })
    .finally(() => {
      packInFlight.delete(cacheKey);
    });

  packInFlight.set(cacheKey, promise);
  return promise;
}

export async function loadAllClientPacks(
  options: ClientPackLoadOptions = {}
): Promise<Scheme[]> {
  const manifest = await loadClientManifest(options);
  const jurisdictions = Object.keys(manifest.packs || {});
  const packLists = await Promise.all(
    jurisdictions.map((jur) => loadClientJurisdictionPack(jur, options))
  );
  const seen = new Set<string>();
  const combined: Scheme[] = [];
  for (const list of packLists) {
    for (const scheme of list) {
      if (!scheme?.id) continue;
      const key = scheme.id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      combined.push(scheme);
    }
  }
  return combined;
}

export async function loadStatePlusCentralPacks(
  state?: string | null,
  options: ClientPackLoadOptions = {}
): Promise<Scheme[]> {
  const cleanState = (state || "").trim().toLowerCase();
  if (!cleanState) {
    return loadAllClientPacks(options);
  }
  if (cleanState === "other" || cleanState === "central") {
    return loadClientJurisdictionPack("central", options);
  }
  if (STATE_JURISDICTION_IDS.includes(cleanState)) {
    const [stateSchemes, centralSchemes] = await Promise.all([
      loadClientJurisdictionPack(cleanState, options),
      loadClientJurisdictionPack("central", options),
    ]);
    return [...stateSchemes, ...centralSchemes];
  }
  return loadAllClientPacks(options);
}
