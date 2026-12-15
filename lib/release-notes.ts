import releasesDoc from "@/data/releases.json";

export const SEEN_BUILD_STORAGE_KEY = "loksaathi_seen_build_v1";
export const UPDATE_DISMISSED_SESSION_KEY = "loksaathi_update_prompt_dismissed";

export interface ReleaseManifest {
  version: string;
  buildId: string;
  date: string;
  title_hi: string;
  title_en: string;
  highlights_hi: string[];
  highlights_en: string[];
  totalSchemes?: number;
}

export type UpdateNoticeKind = "none" | "remote_available" | "just_updated";

export interface ReleaseComparisonResult {
  kind: UpdateNoticeKind;
  release: ReleaseManifest;
  shouldPersistBaseline: boolean;
}

/**
 * Returns the release metadata compiled into the currently executing client bundle.
 */
export function getBundledRelease(): ReleaseManifest {
  const latest = Array.isArray(releasesDoc?.releases) && releasesDoc.releases.length > 0
    ? releasesDoc.releases[0]
    : null;

  const fallbackVersion = latest?.version || "1.0.0";
  const envBuildId =
    typeof process !== "undefined" ? process.env.NEXT_PUBLIC_APP_BUILD_ID : undefined;
  const envVersion =
    typeof process !== "undefined" ? process.env.NEXT_PUBLIC_APP_VERSION : undefined;

  const version = (envVersion && envVersion.trim()) || fallbackVersion;
  const buildId = (envBuildId && envBuildId.trim()) || `${version}-bundled`;

  return {
    version,
    buildId,
    date: latest?.date || "2026-12-15",
    title_hi: latest?.title_hi || `नया अपडेट उपलब्ध है — LokSaathi v${version}`,
    title_en: latest?.title_en || `New Update Available — LokSaathi v${version}`,
    highlights_hi: Array.isArray(latest?.highlights_hi) ? latest.highlights_hi : [],
    highlights_en: Array.isArray(latest?.highlights_en) ? latest.highlights_en : [],
  };
}

/**
 * Safely validates a remote `/release-manifest.json` JSON payload.
 */
export function parseRemoteReleaseManifest(raw: unknown): ReleaseManifest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.version !== "string" || !obj.version.trim()) return null;
  if (typeof obj.buildId !== "string" || !obj.buildId.trim()) return null;

  const sanitizeList = (arr: unknown): string[] =>
    Array.isArray(arr)
      ? arr
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          .map((x) => x.trim().slice(0, 260))
          .slice(0, 8)
      : [];

  return {
    version: obj.version.trim().slice(0, 32),
    buildId: obj.buildId.trim().slice(0, 64),
    date: typeof obj.date === "string" ? obj.date.trim().slice(0, 24) : "",
    title_hi:
      typeof obj.title_hi === "string" && obj.title_hi.trim()
        ? obj.title_hi.trim().slice(0, 140)
        : `नया अपडेट उपलब्ध है — LokSaathi v${obj.version.trim()}`,
    title_en:
      typeof obj.title_en === "string" && obj.title_en.trim()
        ? obj.title_en.trim().slice(0, 140)
        : `New Update Available — LokSaathi v${obj.version.trim()}`,
    highlights_hi: sanitizeList(obj.highlights_hi),
    highlights_en: sanitizeList(obj.highlights_en),
  };
}

/**
 * Compares live remote manifest, currently loaded bundle buildId, and the returning user's
 * previously acknowledged buildId in localStorage.
 * First-time visitors silently establish a baseline (no confusing update popup on Day 1).
 */
export function evaluateAppUpdateState({
  bundled,
  remote,
  seenBuildId,
  hasWaitingWorker = false,
}: {
  bundled: ReleaseManifest;
  remote: ReleaseManifest | null;
  seenBuildId: string | null;
  hasWaitingWorker?: boolean;
}): ReleaseComparisonResult {
  if (remote && remote.buildId !== bundled.buildId) {
    return {
      kind: "remote_available",
      release: remote,
      shouldPersistBaseline: false,
    };
  }

  if (hasWaitingWorker) {
    return {
      kind: "remote_available",
      release: remote || bundled,
      shouldPersistBaseline: false,
    };
  }

  if (!seenBuildId) {
    return {
      kind: "none",
      release: remote || bundled,
      shouldPersistBaseline: true,
    };
  }

  if (seenBuildId !== bundled.buildId) {
    return {
      kind: "just_updated",
      release: bundled,
      shouldPersistBaseline: false,
    };
  }

  return {
    kind: "none",
    release: remote || bundled,
    shouldPersistBaseline: false,
  };
}

export function readSeenBuildId(): string | null {
  try {
    return localStorage.getItem(SEEN_BUILD_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeSeenBuildId(buildId: string): void {
  try {
    localStorage.setItem(SEEN_BUILD_STORAGE_KEY, buildId);
  } catch {}
}

/**
 * Clears stale HTML / RSC navigation caches and reloads smoothly into the newest release
 * without touching saved citizen schemes (IndexedDB) or citizen profile.
 */
export async function applyLiveAppUpdate(targetBuildId: string): Promise<void> {
  writeSeenBuildId(targetBuildId);
  try {
    sessionStorage.removeItem(UPDATE_DISMISSED_SESSION_KEY);
  } catch {}

  if (typeof caches !== "undefined") {
    for (const cacheName of ["pages", "pages-rsc", "help-page-cache"]) {
      await caches.delete(cacheName).catch(() => false);
    }
  }

  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        if (reg.waiting) {
          reg.waiting.postMessage({ type: "SKIP_WAITING" });
        }
        await reg.update().catch(() => {});
      }
    } catch {}
  }

  if (typeof window !== "undefined") {
    window.location.reload();
  }
}
