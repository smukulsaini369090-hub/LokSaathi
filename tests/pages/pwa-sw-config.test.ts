import { readFileSync } from "fs";
import { join } from "path";
import { describe, it, expect, vi, beforeEach } from "vitest";

const capturedSerwistOpts: any[] = [];
const capturedInstallListeners: Array<(event: any) => void> = [];

class MockCacheFirst {
  constructor(public opts: any = {}) {}
}
class MockNetworkOnly {
  constructor(public opts: any = {}) {}
}
class MockNetworkFirst {
  constructor(public opts: any = {}) {}
}
class MockExpirationPlugin {
  constructor(public opts: any = {}) {}
}
class MockSerwist {
  constructor(public opts: any) {
    capturedSerwistOpts.push(opts);
  }
  addEventListeners = vi.fn();
}

vi.mock("serwist", () => ({
  Serwist: MockSerwist,
  CacheFirst: MockCacheFirst,
  NetworkFirst: MockNetworkFirst,
  NetworkOnly: MockNetworkOnly,
  ExpirationPlugin: MockExpirationPlugin,
}));

vi.mock("@serwist/next/worker", () => ({
  defaultCache: [{ matcher: /.*/i, handler: new MockNetworkFirst({ cacheName: "default-mock" }) }],
}));

describe("PWA Service Worker Build Config & Runtime Caching Rules (app/sw.ts)", () => {
  beforeEach(() => {
    capturedSerwistOpts.length = 0;
    capturedInstallListeners.length = 0;
    vi.resetModules();
    (globalThis as any).self = {
      __SW_MANIFEST: [],
      addEventListener: vi.fn((event: string, cb: (e: any) => void) => {
        if (event === "install") capturedInstallListeners.push(cb);
      }),
    };
  });

  it("package.json enables webpack build for Serwist SW emission while keeping strict CSP intact", async () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf-8"));
    expect(pkg.scripts.build).toContain("--webpack");

    const nextConfig = (await import("@/next.config")).default;
    const headers = (await nextConfig.headers?.()) || [];
    const rootRule = headers.find((h) => h.source === "/(.*)");
    const csp = rootRule?.headers.find((h) => h.key === "Content-Security-Policy")?.value || "";
    expect(csp).toContain("worker-src 'self'");
    expect(csp).not.toContain("'unsafe-eval'");

    const apiWildcardIdx = headers.findIndex((h) => h.source === "/api/(.*)");
    const apiSchemesIdx = headers.findIndex((h) => h.source === "/api/schemes");
    expect(apiWildcardIdx).toBeGreaterThanOrEqual(0);
    expect(apiSchemesIdx).toBeGreaterThan(apiWildcardIdx);
    const wildcardCache =
      headers[apiWildcardIdx]?.headers.find((h) => h.key === "Cache-Control")?.value || "";
    const schemesCache =
      headers[apiSchemesIdx]?.headers.find((h) => h.key === "Cache-Control")?.value || "";
    expect(wildcardCache).toContain("no-store");
    expect(wildcardCache).toContain("private");
    expect(schemesCache).toContain("public");
    expect(schemesCache).not.toContain("no-store");
  });

  it("places explicit /packs/ (maxEntries 48) and /api/schemes (maxEntries 24) rules BEFORE defaultCache without localStorage usage", async () => {
    const swSrc = readFileSync(join(process.cwd(), "app/sw.ts"), "utf-8");
    expect(swSrc).not.toContain("localStorage");

    await import("@/app/sw");
    expect(capturedSerwistOpts.length).toBe(1);
    const config = capturedSerwistOpts[0];

    const findMatchingRuleIndex = (
      urlStr: string,
      method = "GET",
      headers: Record<string, string> = {},
      mode: RequestMode = "cors",
      destination: RequestDestination = ""
    ) => {
      const url = new URL(urlStr);
      const req = new Request(urlStr, { method, headers });
      Object.defineProperty(req, "mode", { value: mode });
      Object.defineProperty(req, "destination", { value: destination });
      return config.runtimeCaching.findIndex((entry: any) =>
        typeof entry.matcher === "function"
          ? entry.matcher({ url, request: req, sameOrigin: url.origin === "https://loksaathi.test" })
          : entry.matcher.test(urlStr)
      );
    };

    const defaultIdx = config.runtimeCaching.findIndex(
      (r: any) => r.handler?.opts?.cacheName === "default-mock"
    );
    expect(defaultIdx).toBeGreaterThan(0);

    // Private API routes MUST match NetworkOnly (even on GET and via PRIVATE_API_PREFIXES)
    expect(swSrc).toContain('"/api/voice-transcribe"');
    for (const privPath of [
      "https://loksaathi.test/api/doc-explain",
      "https://loksaathi.test/api/voice-process",
      "https://loksaathi.test/api/voice-transcribe",
      "https://loksaathi.test/api/verify-key",
      "https://loksaathi.test/api/scheme-match",
      "https://loksaathi.test/api/health",
    ]) {
      for (const method of ["POST", "GET"]) {
        const idx = findMatchingRuleIndex(privPath, method);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(defaultIdx);
        expect(config.runtimeCaching[idx].handler).toBeInstanceOf(MockNetworkOnly);
      }
    }

    // /packs/manifest.json MUST precede defaultCache with NetworkFirst (<=4s timeout)
    const manifestIdx = findMatchingRuleIndex("https://loksaathi.test/packs/manifest.json", "GET");
    expect(manifestIdx).toBeGreaterThanOrEqual(0);
    expect(manifestIdx).toBeLessThan(defaultIdx);
    expect(config.runtimeCaching[manifestIdx].handler).toBeInstanceOf(MockNetworkFirst);
    expect(config.runtimeCaching[manifestIdx].handler.opts.networkTimeoutSeconds).toBeLessThanOrEqual(4);

    // Hashed /packs/*.json MUST precede defaultCache with CacheFirst & maxEntries=48
    const packIdx = findMatchingRuleIndex("https://loksaathi.test/packs/central.355ab54d.json", "GET");
    expect(packIdx).toBeGreaterThanOrEqual(0);
    expect(packIdx).toBeLessThan(defaultIdx);
    const packRule = config.runtimeCaching[packIdx];
    expect(packRule.handler).toBeInstanceOf(MockCacheFirst);
    expect(packRule.handler.opts.plugins[0].opts.maxEntries).toBe(48);

    // /api/schemes MUST precede defaultCache with NetworkFirst (<=4s) & maxEntries=24
    const catalogIdx = findMatchingRuleIndex("https://loksaathi.test/api/schemes", "GET");
    expect(catalogIdx).toBeGreaterThanOrEqual(0);
    expect(catalogIdx).toBeLessThan(defaultIdx);
    const catalogRule = config.runtimeCaching[catalogIdx];
    expect(catalogRule.handler).toBeInstanceOf(MockNetworkFirst);
    expect(catalogRule.handler.opts.networkTimeoutSeconds).toBeLessThanOrEqual(4);
    expect(catalogRule.handler.opts.plugins[0].opts.maxEntries).toBe(24);

    // Navigation MUST use NetworkFirst with <=4s timeout
    const navIdx = findMatchingRuleIndex("https://loksaathi.test/schemes", "GET", {}, "navigate", "document");
    expect(navIdx).toBeLessThan(defaultIdx);
    expect(config.runtimeCaching[navIdx].handler).toBeInstanceOf(MockNetworkFirst);
    expect(config.runtimeCaching[navIdx].handler.opts.networkTimeoutSeconds).toBeLessThanOrEqual(4);
  });

  it("install handler warms pages + ONLY manifest.json and central pack (never /api/schemes)", async () => {
    const addedUrls: string[] = [];
    const putUrls: string[] = [];

    (globalThis as any).caches = {
      open: vi.fn(async () => ({
        addAll: vi.fn(async (urls: string[]) => {
          addedUrls.push(...urls);
        }),
        add: vi.fn(async (url: string) => {
          addedUrls.push(url);
        }),
        put: vi.fn(async (url: string) => {
          putUrls.push(url);
        }),
      })),
    };
    global.fetch = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url) === "/packs/manifest.json") {
        return new Response(
          JSON.stringify({ packs: { central: { file: "central.aaaa1111.json" }, delhi: { file: "delhi.bbbb2222.json" } } }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    await import("@/app/sw");
    expect(capturedInstallListeners.length).toBe(1);

    let pendingPromise: Promise<unknown> | undefined;
    capturedInstallListeners[0]({
      waitUntil: (p: Promise<unknown>) => {
        pendingPromise = p;
      },
    });
    await pendingPromise;

    expect(putUrls).toEqual(["/packs/manifest.json"]);
    expect(addedUrls).toContain("/packs/central.aaaa1111.json");
    expect(addedUrls).not.toContain("/packs/delhi.bbbb2222.json");
    expect(addedUrls).not.toContain("/api/schemes");
  });

  it("filters all /packs/* and /release-manifest.json out of Serwist __SW_MANIFEST so updates & packs stay unpinned", async () => {
    (globalThis as any).self.__SW_MANIFEST = [
      { url: "/_next/static/chunks/main.js", revision: "1" },
      { url: "/packs/manifest.json", revision: "2" },
      { url: "/packs/central.355ab54d.json", revision: "3" },
      { url: "/packs/delhi.c4c9ebd8.json", revision: "4" },
      { url: "/packs/up.159db290.json", revision: "5" },
      "/packs/lookup-slugs.157ef738.json",
      { url: "/release-manifest.json", revision: "6" },
    ];

    await import("@/app/sw");
    expect(capturedSerwistOpts.length).toBe(1);
    const urls = capturedSerwistOpts[0].precacheEntries.map((e: any) =>
      typeof e === "string" ? e : e.url
    );
    expect(urls).toContain("/_next/static/chunks/main.js");
    expect(urls).toContain("/offline");
    expect(urls.some((u: string) => u.includes("/packs/"))).toBe(false);
    expect(urls.some((u: string) => u.includes("/release-manifest.json"))).toBe(false);
  });

  it("keeps public/ free of unused Next.js starter SVGs and removes GitHub/fallback drift", async () => {
    const { existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    for (const starterSvg of ["file.svg", "globe.svg", "next.svg", "vercel.svg", "window.svg"]) {
      expect(existsSync(join(process.cwd(), "public", starterSvg))).toBe(false);
    }
  });
});
