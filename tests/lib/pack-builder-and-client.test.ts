import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadClientJurisdictionPack,
  loadStatePlusCentralPacks,
  resetClientPacksCache,
  resolveLookupTarget,
} from "@/lib/client-packs";

const tempDirs: string[] = [];

afterEach(() => {
  resetClientPacksCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Milestone 1: Scheme Pack Builder, Client Loader & Governance", () => {
  it("verifies emitted manifest, hashed packs, server index, and lookup-slugs gzip budget", () => {
    const root = process.cwd();
    const manifestPath = join(root, "public/packs/manifest.json");
    const serverIndexPath = join(root, "data/packs/server-index.json");

    expect(existsSync(manifestPath)).toBe(true);
    expect(existsSync(serverIndexPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    const serverIndex = JSON.parse(readFileSync(serverIndexPath, "utf-8"));

    expect(manifest.totalSchemes).toBe(519);
    expect(serverIndex.total).toBe(519);
    expect(serverIndex.byJurisdiction).toEqual({
      delhi: 95,
      haryana: 119,
      up: 112,
      punjab: 90,
      central: 103,
    });
    expect(serverIndex.sitemapEntries).toHaveLength(519);

    // Lookup slugs check: compact { id, c, j } schema & under 15 KB gzip at 519 schemes
    const lookupFile = manifest.lookupSlugs.file;
    expect(lookupFile).toMatch(/^lookup-slugs\.[a-f0-9]{8}\.json$/);
    const lookupRaw = readFileSync(join(root, "public/packs", lookupFile), "utf-8");
    const lookupEntries = JSON.parse(lookupRaw);
    expect(lookupEntries).toHaveLength(519);
    expect(Object.keys(lookupEntries[0]).sort()).toEqual(["c", "id", "j"]);
    expect(gzipSync(lookupRaw).length).toBeLessThanOrEqual(15_360);

    // Verify canonical client packs exist, keep localized_docs & minimal anti_dalal, strip duplicate fields
    for (const [jur, meta] of Object.entries(manifest.packs) as Array<[string, { file: string; count: number }]>) {
      expect(meta.file).toMatch(new RegExp(`^${jur}\\.[a-f0-9]{8}\\.json$`));
      const packPath = join(root, "public/packs", meta.file);
      expect(existsSync(packPath)).toBe(true);
      const packData = JSON.parse(readFileSync(packPath, "utf-8"));
      expect(packData).toHaveLength(meta.count);
      const first = packData[0];
      expect(first.bilingual_title).toBeUndefined();
      expect(first.benefit_summary).toBeUndefined();
      expect(first.localized_docs?.hi?.length).toBeGreaterThan(0);
      expect(first.localized_docs?.en?.length).toBeGreaterThan(0);
      if (first.anti_dalal) {
        expect(first.anti_dalal.middleman_warning).toBeUndefined();
      }
    }
  });

  it("produces deterministic hashes in buildSchemePacks across consecutive runs", async () => {
    const { buildSchemePacks } = await import("@/scripts/build-scheme-packs.mjs");
    const tmp = mkdtempSync(join(tmpdir(), "loksaathi-packs-"));
    tempDirs.push(tmp);

    const outS1 = join(tmp, "s1");
    const outC1 = join(tmp, "c1");
    const outS2 = join(tmp, "s2");
    const outC2 = join(tmp, "c2");

    const m1 = buildSchemePacks({ outServerDir: outS1, outClientDir: outC1, quiet: true });
    const m2 = buildSchemePacks({ outServerDir: outS2, outClientDir: outC2, quiet: true });

    expect(m1.lookupSlugs.hash).toBe(m2.lookupSlugs.hash);
    expect(m1.packs.delhi.hash).toBe(m2.packs.delhi.hash);
    expect(m1.packs.central.hash).toBe(m2.packs.central.hash);
  }, 15_000);

  it("loads only state+central packs and self-heals on HTTP 404 by refreshing manifest", async () => {
    const staleManifest = {
      version: 1,
      totalSchemes: 2,
      lookupSlugs: { file: "lookup-slugs.oldhash1.json", hash: "oldhash1", count: 2, rawBytes: 50, gzipBytes: 40 },
      packs: {
        delhi: { file: "delhi.oldhash1.json", count: 1, hash: "oldhash1", rawBytes: 50, gzipBytes: 40 },
        central: { file: "central.centralh.json", count: 1, hash: "centralh", rawBytes: 50, gzipBytes: 40 },
      },
    };
    const freshManifest = {
      ...staleManifest,
      lookupSlugs: { file: "lookup-slugs.newhash2.json", hash: "newhash2", count: 2, rawBytes: 50, gzipBytes: 40 },
      packs: {
        delhi: { file: "delhi.newhash2.json", count: 1, hash: "newhash2", rawBytes: 50, gzipBytes: 40 },
        central: staleManifest.packs.central,
      },
    };

    const mockDelhiScheme = { id: "dl-test", scheme_code: "DL-999", jurisdiction: "delhi", state: "delhi" };
    const mockCentralScheme = { id: "in-test", scheme_code: "IN-999", jurisdiction: "central" };

    let manifestFetchCount = 0;
    const requestedUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requestedUrls.push(`${url}:${init?.cache ?? "default"}`);
      if (url === "/packs/manifest.json") {
        manifestFetchCount++;
        const payload = manifestFetchCount === 1 ? staleManifest : freshManifest;
        return new Response(JSON.stringify(payload), { status: 200 });
      }
      if (url === "/packs/delhi.oldhash1.json") {
        return new Response("Not Found", { status: 404 });
      }
      if (url === "/packs/delhi.newhash2.json") {
        return new Response(JSON.stringify([mockDelhiScheme]), { status: 200 });
      }
      if (url === "/packs/central.centralh.json") {
        return new Response(JSON.stringify([mockCentralScheme]), { status: 200 });
      }
      if (url === "/packs/lookup-slugs.newhash2.json") {
        return new Response(
          JSON.stringify([{ id: "dl-test", c: "DL-999", j: "delhi" }]),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const combined = await loadStatePlusCentralPacks("delhi", { fetchImpl: mockFetch as unknown as typeof fetch });
    expect(combined.map((s) => s.id)).toEqual(["dl-test", "in-test"]);
    expect(manifestFetchCount).toBe(2);
    expect(requestedUrls).toContain("/packs/manifest.json:no-store");

    // Subsequent call uses warm cache without extra network requests
    const cachedDelhi = await loadClientJurisdictionPack("delhi", { fetchImpl: mockFetch as unknown as typeof fetch });
    expect(cachedDelhi).toHaveLength(1);

    const target = await resolveLookupTarget("DL-999", { fetchImpl: mockFetch as unknown as typeof fetch });
    expect(target).toEqual({ id: "dl-test", c: "DL-999", j: "delhi" });
  });

  it("validates 519 real schemes cleanly and catches D6 governance violations", async () => {
    const { validateSchemesDataset } = await import("@/scripts/validate-schemes.mjs");

    const passRes = validateSchemesDataset();
    expect(passRes.ok).toBe(true);
    expect(passRes.totalSchemes).toBe(519);
    expect(passRes.errors).toHaveLength(0);

    // Build small invalid fixtures in temp dir to prove failure gates
    const tmp = mkdtempSync(join(tmpdir(), "loksaathi-val-"));
    tempDirs.push(tmp);
    const delhiDir = join(tmp, "state/delhi");
    mkdirSync(delhiDir, { recursive: true });

    const baseScheme = {
      id: "dl-bad-1",
      scheme_code: "DL-888",
      jurisdiction: "delhi",
      state: "haryana", // mismatch!
      category: "Welfare",
      name: { hi: "टेस्ट", en: "Test" },
      benefit: { summary_hi: "लाभ", summary_en: "Benefit" },
      documents_required: ["आधार कार्ड"],
      eligibility: { must_match_all: [] }, // 0 rules!
      apply_url: "http://untrusted-site.evil.com/apply", // http + untrusted host!
      source_url: "https://edistrict.delhigovt.nic.in",
      last_verified: "2026-12-01",
    };
    writeFileSync(join(delhiDir, "bad1.json"), JSON.stringify(baseScheme), "utf-8");
    writeFileSync(
      join(delhiDir, "bad2.json"),
      JSON.stringify({
        ...baseScheme,
        state: "delhi",
        eligibility: { must_match_all: [{ field: "state", operator: "eq", value: "delhi" }] },
        apply_url: "https://edistrict.delhigovt.nic.in",
      }),
      "utf-8"
    );

    const failRes = validateSchemesDataset({
      schemesDir: tmp,
      enforceRedirectTargets: false,
    });
    expect(failRes.ok).toBe(false);
    expect(failRes.errors.some((e: string) => e.includes("Duplicate id"))).toBe(true);
    expect(failRes.errors.some((e: string) => e.includes("Duplicate scheme_code"))).toBe(true);
    expect(failRes.errors.some((e: string) => e.includes("State scheme state="))).toBe(true);
    expect(failRes.errors.some((e: string) => e.includes("concrete statutory eligibility rule"))).toBe(true);
    expect(failRes.errors.some((e: string) => e.includes("Disallowed or insecure apply_url"))).toBe(true);
  });

  it("enforces cache headers in next.config.ts & vercel.json and excludes packs in middleware.ts", () => {
    const root = process.cwd();
    const nextCfg = readFileSync(join(root, "next.config.ts"), "utf-8");
    const vercelCfg = JSON.parse(readFileSync(join(root, "vercel.json"), "utf-8"));
    const middlewareSrc = readFileSync(join(root, "middleware.ts"), "utf-8");

    expect(nextCfg).toContain('"/packs/manifest.json"');
    expect(nextCfg).toContain("public, max-age=0, must-revalidate");
    expect(nextCfg).toContain("public, max-age=31536000, immutable");
    expect(nextCfg).toContain('"/schemes/[id]/opengraph-image"');
    expect(nextCfg).toContain('"/sitemap.xml"');

    const manifestHeader = vercelCfg.headers.find((h: { source: string }) => h.source === "/packs/manifest.json");
    expect(manifestHeader?.headers[0]?.value).toBe("public, max-age=0, must-revalidate");

    const hashedHeader = vercelCfg.headers.find((h: { source: string }) => h.source.includes("[a-f0-9]{8}"));
    expect(hashedHeader?.headers[0]?.value).toBe("public, max-age=31536000, immutable");

    expect(middlewareSrc).toContain('"/api/:path*"');
    expect(middlewareSrc).not.toContain('"/((?!');
  });
});
