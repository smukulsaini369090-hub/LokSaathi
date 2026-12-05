import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { Serwist, NetworkFirst, NetworkOnly, ExpirationPlugin } from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: any;

const PRIVATE_API_PREFIXES = [
  "/api/doc-explain",
  "/api/voice-process",
  "/api/verify-key",
  "/api/scheme-match",
  "/api/health",
];

const WARM_PAGES = ["/", "/schemes", "/saved", "/help", "/offline"];
const WARM_CATALOG = ["/api/schemes"];

// Precache static build manifest + offline recovery route
const extraPrecacheEntries: (PrecacheEntry | string)[] = [
  { url: "/offline", revision: "s2-v1" },
];

const serwist = new Serwist({
  precacheEntries: [...(self.__SW_MANIFEST || []), ...extraPrecacheEntries],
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
    // Cache public schemes catalog with fast 2G fallback timeout
    {
      matcher: ({ sameOrigin, url: { pathname } }) =>
        sameOrigin && pathname === "/api/schemes",
      handler: new NetworkFirst({
        cacheName: "schemes-catalog-cache",
        networkTimeoutSeconds: 3,
        plugins: [
          new ExpirationPlugin({
            maxEntries: 4,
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

if (typeof self !== "undefined" && typeof self.addEventListener === "function") {
  self.addEventListener("install", (event: any) => {
    if (typeof caches === "undefined" || typeof event?.waitUntil !== "function") return;
    event.waitUntil(
      Promise.allSettled([
        caches.open("pages").then((cache) => cache.addAll(WARM_PAGES)),
        caches.open("schemes-catalog-cache").then((cache) => cache.addAll(WARM_CATALOG)),
      ])
    );
  });
}

serwist.addEventListeners();
