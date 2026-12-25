import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";

// Note: imported dynamically in tests or directly once created
import {
  isBlockedIpAddress,
  isAllowedCivicHost,
  sanitizeExternalText,
  sanitizeExternalUrl,
  safeAuditUrl,
  parseLycheeReport,
  runLycheeCommand,
  selectRollingBotIssue,
  extractEmbeddedState,
  renderRollingIssueBody,
  classifyLinkFailure,
  summarizeFailureCategories,
  runFreshnessAudit,
  auditCircularTargets,
  LYCHEE_TIMEOUT_MS,
  MAX_AUDIT_REDIRECTS,
  MAX_AUDIT_BODY_BYTES,
} from "../../scripts/check-scheme-links.mjs";

const allowlist = JSON.parse(
  readFileSync(join(process.cwd(), "data/domain-allowlist.json"), "utf-8")
);

describe("Milestone 3 (D5): SSRF-Hardened Weekly Freshness Audit & Rolling Bot Digest", () => {
  it("blocks private, loopback, link-local, CGNAT, multicast, and IPv4-mapped IPv6 addresses", () => {
    const blocked = [
      "127.0.0.1",
      "127.255.255.254",
      "10.0.0.1",
      "10.255.0.8",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:10.0.0.1",
    ];
    for (const ip of blocked) {
      expect(isBlockedIpAddress(ip), `Expected ${ip} to be blocked`).toBe(true);
    }

    const allowed = ["164.100.58.12", "14.139.60.1", "8.8.8.8", "2405:200::1", "2001:4860:4860::8888"];
    for (const ip of allowed) {
      expect(isBlockedIpAddress(ip), `Expected ${ip} to be allowed`).toBe(false);
    }
  });

  it("blocks SSRF targets on initial URL and redirect hops before issuing fetch", async () => {
    const fetchSpy = vi.fn(async () => new Response("", { status: 200 }));

    // Case 1: Initial host resolves to cloud metadata / loopback IP
    const res1 = await safeAuditUrl("https://portal.gov.in/scheme", {
      allowlist,
      lookupImpl: async () => [{ address: "169.254.169.254", family: 4 }],
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    expect(res1.ok).toBe(false);
    expect(res1.reason).toBe("ssrf_blocked");
    expect(fetchSpy).not.toHaveBeenCalled();

    // Case 2: Public host redirects to host resolving to internal RFC1918 IP
    const redirectFetch = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).startsWith("https://public.gov.in")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://internal-admin.gov.in/secret" },
        });
      }
      return new Response("secret", { status: 200 });
    });

    const res2 = await safeAuditUrl("https://public.gov.in/start", {
      allowlist,
      lookupImpl: async (host: string) =>
        host === "public.gov.in"
          ? [{ address: "164.100.10.20", family: 4 }]
          : [{ address: "10.0.0.42", family: 4 }],
      fetchImpl: redirectFetch as unknown as typeof fetch,
    });
    expect(res2.ok).toBe(false);
    expect(res2.reason).toBe("ssrf_blocked");
    // Only initial public hop was fetched; internal target was NEVER contacted
    expect(redirectFetch).toHaveBeenCalledTimes(1);
  });

  it("enforces <= 3 redirect hops, status < 400 strictness, and <= 5 MB body cap", async () => {
    expect(MAX_AUDIT_REDIRECTS).toBe(3);
    expect(MAX_AUDIT_BODY_BYTES).toBe(5 * 1024 * 1024);

    // 4 hops -> must abort
    let hop = 0;
    const tooManyHopsFetch = vi.fn(async () => {
      hop += 1;
      return new Response(null, {
        status: 302,
        headers: { location: `https://portal.gov.in/step-${hop}` },
      });
    });

    const hopRes = await safeAuditUrl("https://portal.gov.in/step-0", {
      allowlist,
      lookupImpl: async () => [{ address: "164.100.10.20", family: 4 }],
      fetchImpl: tooManyHopsFetch as unknown as typeof fetch,
    });
    expect(hopRes.ok).toBe(false);
    expect(hopRes.reason).toBe("too_many_redirects");
    expect(tooManyHopsFetch).toHaveBeenCalledTimes(4);

    // Status 403 and 429 MUST fail in strict audit mode (no --accept 403,429 masking)
    const forbiddenRes = await safeAuditUrl("https://portal.gov.in/closed", {
      allowlist,
      lookupImpl: async () => [{ address: "164.100.10.20", family: 4 }],
      fetchImpl: (async () => new Response("Forbidden", { status: 403 })) as unknown as typeof fetch,
    });
    expect(forbiddenRes.ok).toBe(false);
    expect(forbiddenRes.status).toBe(403);

    // Response stream exceeding 5 MB MUST be aborted cleanly mid-stream
    const hugeChunk = new Uint8Array(2 * 1024 * 1024);
    let cancelCalled = false;
    let pulledChunks = 0;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulledChunks += 1;
        if (pulledChunks <= 5) {
          controller.enqueue(hugeChunk);
        } else {
          controller.close();
        }
      },
      cancel() {
        cancelCalled = true;
      },
    });
    const bigRes = await safeAuditUrl("https://portal.gov.in/huge.pdf", {
      allowlist,
      method: "GET",
      readBody: true,
      lookupImpl: async () => [{ address: "164.100.10.20", family: 4 }],
      fetchImpl: (async () => new Response(hugeStream, { status: 200 })) as unknown as typeof fetch,
    });
    expect(bigRes.ok).toBe(false);
    expect(bigRes.reason).toBe("body_too_large");
    expect(cancelCalled).toBe(true);
    expect(pulledChunks).toBeLessThanOrEqual(4);
  });

  it("flags 301 off-gov redirects (even if final 200 OK) while permitting trusted civic redirects", async () => {
    expect(isAllowedCivicHost("pmkisan.gov.in", allowlist)).toBe(true);
    expect(isAllowedCivicHost("pmkisan.gov.in.evil.com", allowlist)).toBe(false);

    // 301 -> external parked domain -> 200 OK MUST be flagged as off_gov_redirect
    const offGovFetch = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes("legacy.gov.in")) {
        return new Response(null, {
          status: 301,
          headers: { location: "https://parked-domain-ads.example/landing" },
        });
      }
      return new Response("Buy this domain", { status: 200 });
    });

    const offGovRes = await safeAuditUrl("https://legacy.gov.in/scheme", {
      allowlist,
      lookupImpl: async () => [{ address: "164.100.10.20", family: 4 }],
      fetchImpl: offGovFetch as unknown as typeof fetch,
    });
    expect(offGovRes.ok).toBe(false);
    expect(offGovRes.reason).toBe("off_gov_redirect");

    // 301 -> valid .nic.in portal -> 200 OK passes cleanly
    const validGovFetch = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes("old.gov.in")) {
        return new Response(null, {
          status: 301,
          headers: { location: "https://services.india.gov.in/new-portal" },
        });
      }
      return new Response("OK", { status: 200 });
    });
    const okRes = await safeAuditUrl("https://old.gov.in/scheme", {
      allowlist,
      lookupImpl: async () => [{ address: "164.100.10.20", family: 4 }],
      fetchImpl: validGovFetch as unknown as typeof fetch,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.finalUrl).toBe("https://services.india.gov.in/new-portal");
  });

  it("hashes ONLY opt-in circular_url schemes and detects notification PDF changes cleanly", async () => {
    const schemes = [
      {
        id: "no-circular-scheme",
        scheme_code: "DL-001",
        name: { en: "Regular Scheme" },
        apply_url: "https://edistrict.delhigovt.nic.in/",
        source_url: "https://edistrict.delhigovt.nic.in/",
      },
      {
        id: "with-circular-scheme",
        scheme_code: "IN-018",
        name: { en: "Circular Tracked Scheme" },
        apply_url: "https://nhm.gov.in/",
        source_url: "https://nhm.gov.in/",
        circular_url: "https://nhm.gov.in/circular-2026.pdf",
      },
    ];

    const fetchedUrls: string[] = [];
    const res = await auditCircularTargets(schemes, {
      previousHashes: {
        "with-circular-scheme": "0000000000000000000000000000000000000000000000000000000000000000",
      },
      allowlist,
      lookupImpl: async () => [{ address: "164.100.10.20", family: 4 }],
      fetchImpl: (async (url: RequestInfo | URL) => {
        fetchedUrls.push(String(url));
        return new Response("Updated Gazette PDF Content", { status: 200 });
      }) as unknown as typeof fetch,
    });

    expect(fetchedUrls).toEqual(["https://nhm.gov.in/circular-2026.pdf"]);
    expect(res.updated).toHaveLength(1);
    expect(res.updated[0].scheme_code).toBe("IN-018");
    expect(res.hashes["no-circular-scheme"]).toBeUndefined();
    expect(res.hashes["with-circular-scheme"]).toMatch(/^[a-f0-9]{64}$/);
  });

  it("strips HTML, Markdown phishing links, and @mentions from external titles, URLs, and issue bodies", () => {
    const hostileTitle = `<script>alert(1)</script> [Claim Free ₹5000 Now](https://phish.example) @everyone @octocat`;
    const cleanedTitle = sanitizeExternalText(hostileTitle);
    expect(cleanedTitle).not.toContain("<script>");
    expect(cleanedTitle).not.toContain("](");
    expect(cleanedTitle).not.toContain("[");
    expect(cleanedTitle).not.toContain("]");
    expect(cleanedTitle).not.toMatch(/@[a-z]/i);

    const hostileUrl = "https://evil.example/steal?x=[click](https://bad.test)&u=@admin\n## Fake";
    const cleanedUrl = sanitizeExternalUrl(hostileUrl);
    expect(cleanedUrl).not.toContain("[");
    expect(cleanedUrl).not.toContain("]");
    expect(cleanedUrl).not.toContain("@");
    expect(cleanedUrl).not.toContain("\n");

    const body = renderRollingIssueBody({
      auditedAt: "2026-12-15T00:00:00Z",
      totalSchemes: 519,
      totalUrls: 1038,
      brokenLinks: [
        {
          id: "DL-999",
          name: hostileTitle,
          url: "https://legacy.gov.in/old",
          finalUrl: hostileUrl,
          reason: "off_gov_redirect",
          status: 301,
        },
      ],
      circularUpdates: [],
      state: { lastRunAt: "2026-12-15T00:00:00Z", circularHashes: {} },
    });

    expect(body).not.toContain("<script>");
    expect(body).not.toContain("@everyone");
    expect(body).not.toContain("@admin");
    expect(body).not.toMatch(/\[Claim Free[^\]]*\]\(https:\/\/phish\.example\)/);
    expect(extractEmbeddedState(body)?.lastRunAt).toBe("2026-12-15T00:00:00Z");
  });

  it("handles lychee exit code 2 via lychee-report.json with >=360s timeout and drops --accept 403,429", () => {
    expect(LYCHEE_TIMEOUT_MS).toBeGreaterThanOrEqual(360_000);

    let capturedArgs: string[] = [];
    let capturedTimeout = 0;

    const mockSpawn = (_cmd: string, args: string[], opts: { timeout: number }) => {
      capturedArgs = args;
      capturedTimeout = opts.timeout;
      const outIdx = args.indexOf("--output");
      const outFile = args[outIdx + 1];
      // Write mock report matching lychee exit code 2 (broken links found)
      writeFileSync(
        outFile,
        JSON.stringify({
          total: 2,
          successful: 1,
          errors: 1,
          excludes: 0,
          timeouts: 0,
          fail_map: {
            "scheme-urls.txt": [{ url: "https://portal.gov.in/dead", status: { code: 404, text: "Not Found" } }],
          },
        }),
        "utf-8"
      );
      return { status: 2, error: null };
    };

    const res = runLycheeCommand(["https://portal.gov.in/ok", "https://portal.gov.in/dead"], {
      spawnImpl: mockSpawn as never,
    });

    expect(capturedTimeout).toBeGreaterThanOrEqual(360_000);
    const acceptArg = capturedArgs[capturedArgs.indexOf("--accept") + 1] || "";
    expect(acceptArg).not.toContain("403");
    expect(acceptArg).not.toContain("429");
    expect(res.ran).toBe(true);
    expect(res.exitCode).toBe(2);
    expect(res.summary.broken).toHaveLength(1);
    expect(res.summary.broken[0].url).toBe("https://portal.gov.in/dead");

    const v24Parsed = parseLycheeReport({
      total: 3,
      successful: 2,
      errors: 1,
      excludes: 0,
      timeouts: 0,
      error_map: {
        input: [{ url: "https://portal.gov.in/gone", status: { code: 410, text: "Gone" } }],
      },
    });
    expect(v24Parsed.broken).toEqual([
      { url: "https://portal.gov.in/gone", code: 410, text: "Gone" },
    ]);
  });

  it("selects ONLY github-actions[bot]-authored rolling state issue and validates workflow security", () => {
    const selected = selectRollingBotIssue([
      {
        number: 99,
        user: { login: "external-attacker" },
        labels: [{ name: "freshness-audit" }],
        body: '<!-- LOKSAATHI_FRESHNESS_STATE {"lastRunAt":"poison"} -->',
      },
      {
        number: 42,
        user: { login: "github-actions[bot]" },
        labels: [{ name: "freshness-audit" }],
        body: '<!-- LOKSAATHI_FRESHNESS_STATE {"lastRunAt":"2026-12-08T00:00:00Z"} -->',
      },
    ]);
    expect(selected?.number).toBe(42);
    expect(extractEmbeddedState(selected?.body || "")?.lastRunAt).toBe("2026-12-08T00:00:00Z");

    const wfPath = join(process.cwd(), ".github/workflows/scheme-freshness.yml");
    const wf = readFileSync(wfPath, "utf-8");
    expect(wf).toContain("schedule:");
    expect(wf).toContain("workflow_dispatch:");
    expect(wf).not.toMatch(/^\s*pull_request(_target)?\s*:/m);
    expect(wf).toContain("contents: read");
    expect(wf).toContain("issues: write");
    expect(wf).toContain("timeout-minutes: 10");
    expect(wf).toContain('github-actions[bot]');
    expect(wf).toMatch(/uses:\s*lycheeverse\/lychee-action@[a-f0-9]{40}\b/);
    expect(wf).toMatch(/lycheeVersion:\s*v?\d+\.\d+\.\d+/);
    // Every `uses:` in workflow must be SHA-pinned
    const usesMatches = [...wf.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]);
    expect(usesMatches.length).toBeGreaterThanOrEqual(3);
    for (const ref of usesMatches) {
      expect(ref, `Action ${ref} must be pinned to 40-char SHA`).toMatch(/@[a-f0-9]{40}$/);
    }
  });

  it("classifies flagged links into actionable triage buckets and deduplicates lychee + safeAuditUrl entries", async () => {
    expect(classifyLinkFailure({ status: 404, reason: "Not Found" })).toBe("confirmed_broken_or_moved");
    expect(classifyLinkFailure({ status: 301, reason: "off_gov_redirect" })).toBe("confirmed_broken_or_moved");
    expect(classifyLinkFailure({ status: null, reason: "SSL certificate expired" })).toBe("tls_or_cert_issue");
    expect(classifyLinkFailure({ status: 403, reason: "Rejected status code: 403 Forbidden" })).toBe("likely_bot_blocked");
    expect(classifyLinkFailure({ status: 503, reason: "Service Unavailable" })).toBe("transient_or_geo_blocked");
    expect(classifyLinkFailure({ status: null, reason: "Connection failed" })).toBe("transient_or_geo_blocked");

    const counts = summarizeFailureCategories([
      { status: 404, reason: "Not Found" },
      { status: 403, reason: "Forbidden" },
      { status: null, reason: "SSL certificate expired" },
      { status: null, reason: "Connection failed" },
    ]);
    expect(counts).toEqual({
      confirmed_broken_or_moved: 1,
      tls_or_cert_issue: 1,
      likely_bot_blocked: 1,
      transient_or_geo_blocked: 1,
    });

    const rendered = renderRollingIssueBody({
      auditedAt: "2026-12-25T00:00:00Z",
      totalSchemes: 4,
      totalUrls: 4,
      brokenLinks: [
        { id: "S1", name: "Bot", url: "https://a.gov.in/", reason: "Forbidden", status: 403 },
        { id: "S2", name: "Dead", url: "https://b.gov.in/", reason: "Not Found", status: 404 },
      ],
      circularUpdates: [],
      state: { lastRunAt: "2026-12-25T00:00:00Z", circularHashes: {} },
    });
    expect(rendered).toContain("### Triage Summary");
    expect(rendered.indexOf("Confirmed Broken, Moved, or Off-Gov Redirects")).toBeLessThan(
      rendered.indexOf("Likely Bot-Blocked / WAF")
    );

    const mockSpawn = (_cmd: string, args: string[]) => {
      const outFile = args[args.indexOf("--output") + 1];
      writeFileSync(
        outFile,
        JSON.stringify({
          total: 1,
          successful: 0,
          errors: 1,
          fail_map: {
            "scheme-urls.txt": [
              { url: "https://dup.gov.in/", status: { code: 403, text: "Rejected status code: 403 Forbidden" } },
            ],
          },
        }),
        "utf-8"
      );
      return { status: 2, error: null };
    };

    const auditRes = await runFreshnessAudit({
      argv: ["node", "check-scheme-links.mjs", "--audit", "--lychee"],
      allowlist,
      links: [
        {
          id: "dup-1",
          scheme_code: "IN-999",
          name: "Dup Scheme",
          apply_url: "https://dup.gov.in/",
          source_url: "https://dup.gov.in/",
          circular_url: "",
        },
      ],
      lookupImpl: async () => [{ address: "164.100.10.20", family: 4 }],
      fetchImpl: (async () => new Response("Forbidden", { status: 403 })) as unknown as typeof fetch,
      spawnImpl: mockSpawn as never,
    });
    expect(auditRes.brokenCount).toBe(1);
    expect(auditRes.categoryCounts.likely_bot_blocked).toBe(1);
  });
});
