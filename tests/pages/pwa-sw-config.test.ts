import { readFileSync } from "fs";
import { join } from "path";
import { describe, it, expect, vi, beforeEach } from "vitest";

const capturedSerwistOpts: any[] = [];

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
    vi.resetModules();
    (globalThis as any).self = {
      __SW_MANIFEST: [],
      addEventListener: vi.fn(),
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
  });

  it("never caches private POST/API endpoints and enforces <=4s timeout on 2G navigation & catalog fetches", async () => {
    await import("@/app/sw");
    expect(capturedSerwistOpts.length).toBe(1);
    const config = capturedSerwistOpts[0];

    const findMatchingRule = (urlStr: string, method = "GET", headers: Record<string, string> = {}, mode: RequestMode = "cors", destination: RequestDestination = "") => {
      const url = new URL(urlStr);
      const req = new Request(urlStr, { method, headers });
      Object.defineProperty(req, "mode", { value: mode });
      Object.defineProperty(req, "destination", { value: destination });
      return config.runtimeCaching.find((entry: any) =>
        typeof entry.matcher === "function"
          ? entry.matcher({ url, request: req, sameOrigin: url.origin === "https://loksaathi.test" })
          : entry.matcher.test(urlStr)
      );
    };

    // Private API routes MUST match NetworkOnly (never cached)
    for (const privPath of [
      "https://loksaathi.test/api/doc-explain",
      "https://loksaathi.test/api/voice-process",
      "https://loksaathi.test/api/verify-key",
      "https://loksaathi.test/api/scheme-match",
      "https://loksaathi.test/api/health",
    ]) {
      const rule = findMatchingRule(privPath, "POST");
      expect(rule).toBeDefined();
      expect(rule.handler).toBeInstanceOf(MockNetworkOnly);
    }

    // Navigation & /api/schemes MUST use NetworkFirst with 3-4s timeout
    const navRule = findMatchingRule("https://loksaathi.test/schemes", "GET", {}, "navigate", "document");
    expect(navRule?.handler).toBeInstanceOf(MockNetworkFirst);
    expect(navRule?.handler.opts.networkTimeoutSeconds).toBeLessThanOrEqual(4);
    expect(navRule?.handler.opts.networkTimeoutSeconds).toBeGreaterThanOrEqual(2);

    const catalogRule = findMatchingRule("https://loksaathi.test/api/schemes", "GET");
    expect(catalogRule?.handler).toBeInstanceOf(MockNetworkFirst);
    expect(catalogRule?.handler.opts.networkTimeoutSeconds).toBeLessThanOrEqual(4);
  });
});
