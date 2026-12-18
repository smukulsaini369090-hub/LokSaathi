import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { Serwist, CacheFirst, NetworkFirst, NetworkOnly, ExpirationPlugin } from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: any;

const PRIVATE_API_PREFIXES = [
  "/api/doc-explain",
  "/api/voice-process",
  "/api/voice-transcribe",
  "/api/verify-key",
  "/api/scheme-match",
  "/api/health",
];

const WARM_PAGES = ["/", "/schemes", "/saved", "/help", "/offline"];
const PACK_MANIFEST_URL = "/packs/manifest.json";
const RELEASE_MANIFEST_URL = "/release-manifest.json";

// Precache static build manifest + offline recovery route.
// Exclude lazy /packs/* assets and dynamic /release-manifest.json so state packs remain
// on-demand on 2G and release version checks never get pinned to stale install precaches.
function shouldExcludeFromPrecache(entry: PrecacheEntry | string): boolean {
  const rawUrl = typeof entry === "string" ? entry : entry?.url;
  if (!rawUrl) return false;
  try {
    const pathname = new URL(rawUrl, "http://localhost").pathname;
    return pathname.startsWith("/packs/") || pathname === RELEASE_MANIFEST_URL;
  } catch {
    return (
      rawUrl.startsWith("/packs/") ||
      rawUrl.includes("/packs/") ||
      rawUrl.includes(RELEASE_MANIFEST_URL)
    );
  }
}

const extraPrecacheEntries: (PrecacheEntry | string)[] = [
  { url: "/offline", revision: "s2-v1" },
];

const filteredPrecacheManifest = (self.__SW_MANIFEST || []).filter(
  (entry: PrecacheEntry | string) => !shouldExcludeFromPrecache(entry)
);

const serwist = new Serwist({
  precacheEntries: [...filteredPrecacheManifest, ...extraPrecacheEntries],
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    // Strictly NEVER cache mutations or private citizen API responses
    {
      matcher: ({ request }) => request.method !== "GET",
      handler: new NetworkOnly(),
    },
    {
      matcher: ({ sameOrigin, url: { pathname } }) =>
        sameOrigin && PRIVATE_API_PREFIXES.some((prefix) => pathname.startsWith(prefix)),
      handler: new NetworkOnly(),
    },
    // Always fetch live release manifest from network so in-app update prompts are immediate
    {
      matcher: ({ sameOrigin, url: { pathname } }) =>
        sameOrigin && pathname === RELEASE_MANIFEST_URL,
      handler: new NetworkOnly(),
    },
    // Explicit /packs/ rules MUST precede defaultCache:
    // 1. manifest.json revalidates quickly with 3s 2G timeout
    {
      matcher: ({ sameOrigin, url: { pathname } }) =>
        sameOrigin && pathname === PACK_MANIFEST_URL,
      handler: new NetworkFirst({
        cacheName: "scheme-packs-manifest",
        networkTimeoutSeconds: 3,
        plugins: [
          new ExpirationPlugin({
            maxEntries: 4,
            maxAgeSeconds: 7 * 24 * 60 * 60,
          }),
        ],
      }),
    },
    // 2. Hashed immutable packs (/packs/*.json) served fast from CacheFirst (maxEntries: 48)
    {
      matcher: ({ sameOrigin, url: { pathname } }) =>
        sameOrigin && pathname.startsWith("/packs/"),
      handler: new CacheFirst({
        cacheName: "scheme-packs-cache",
        plugins: [
          new ExpirationPlugin({
            maxEntries: 48,
            maxAgeSeconds: 30 * 24 * 60 * 60,
          }),
        ],
      }),
    },
    // Cache public schemes catalog & ?id=... hydrations with fast 2G timeout (before defaultCache)
    {
      matcher: ({ sameOrigin, url: { pathname } }) =>
        sameOrigin && pathname === "/api/schemes",
      handler: new NetworkFirst({
        cacheName: "schemes-catalog-cache",
        networkTimeoutSeconds: 3,
        plugins: [
          new ExpirationPlugin({
            maxEntries: 24,
            maxAgeSeconds: 7 * 24 * 60 * 60,
          }),
        ],
      }),
    },
    // Fast 2G timeout on HTML page navigations so slow/stalled connections fall back cleanly
    {
      matcher: ({ request, sameOrigin, url: { pathname } }) =>
        sameOrigin &&
        (request.mode === "navigate" || request.destination === "document") &&
        !pathname.startsWith("/api/"),
      handler: new NetworkFirst({
        cacheName: "pages",
        networkTimeoutSeconds: 3,
        plugins: [
          new ExpirationPlugin({
            maxEntries: 64,
            maxAgeSeconds: 7 * 24 * 60 * 60,
          }),
        ],
      }),
    },
    // Fast 2G timeout on Next.js App Router RSC transitions
    {
      matcher: ({ request, sameOrigin, url: { pathname } }) =>
        sameOrigin && request.headers.get("RSC") === "1" && !pathname.startsWith("/api/"),
      handler: new NetworkFirst({
        cacheName: "pages-rsc",
        networkTimeoutSeconds: 3,
        plugins: [
          new ExpirationPlugin({
            maxEntries: 64,
            maxAgeSeconds: 24 * 60 * 60,
          }),
        ],
      }),
    },
    {
      matcher: ({ sameOrigin, url: { pathname } }) => sameOrigin && pathname === "/help",
      handler: new NetworkFirst({
        cacheName: "help-page-cache",
        networkTimeoutSeconds: 3,
      }),
    },
    ...defaultCache,
  ],
  fallbacks: {
    entries: [
      {
        url: "/offline",
        matcher({ request }) {
          return request.destination === "document";
        },
      },
    ],
  },
});

async function warmInitialOfflinePacks(): Promise<void> {
  if (typeof caches === "undefined" || typeof fetch !== "function") return;
  try {
    const manifestCache = await caches.open("scheme-packs-manifest");
    const manifestResp = await fetch(PACK_MANIFEST_URL, { cache: "no-store" });
    if (!manifestResp || !manifestResp.ok) return;
    await manifestCache.put(PACK_MANIFEST_URL, manifestResp.clone());
    const manifest = (await manifestResp.json().catch(() => null)) as {
      packs?: { central?: { file?: string } };
    } | null;
    const centralFile = manifest?.packs?.central?.file;
    if (centralFile) {
      const packsCache = await caches.open("scheme-packs-cache");
      await packsCache.add(`/packs/${centralFile}`);
    }
  } catch {
    // Graceful skip if offline during install
  }
}

if (typeof self !== "undefined" && typeof self.addEventListener === "function") {
  self.addEventListener("message", (event: any) => {
    if (event?.data?.type === "SKIP_WAITING" && typeof self.skipWaiting === "function") {
      self.skipWaiting();
    }
  });

  self.addEventListener("install", (event: any) => {
    if (typeof caches === "undefined" || typeof event?.waitUntil !== "function") return;
    event.waitUntil(
      Promise.allSettled([
        caches.open("pages").then((cache) => cache.addAll(WARM_PAGES)),
        warmInitialOfflinePacks(),
      ])
    );
  });
}

serwist.addEventListeners();
