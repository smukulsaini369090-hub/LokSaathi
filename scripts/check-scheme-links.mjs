import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isIP, isIPv4, isIPv6 } from "node:net";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const LYCHEE_TIMEOUT_MS = 360_000;
export const MAX_AUDIT_REDIRECTS = 3;
export const MAX_AUDIT_BODY_BYTES = 5 * 1024 * 1024;
export const PER_REQUEST_TIMEOUT_MS = 10_000;

const STATE_COMMENT_PREFIX = "<!-- LOKSAATHI_FRESHNESS_STATE ";
const STATE_COMMENT_SUFFIX = " -->";

/**
 * Loads canonical civic domain allowlist registry.
 * @param {string} [allowlistPath]
 */
export function loadDomainAllowlist(
  allowlistPath = join(process.cwd(), "data/domain-allowlist.json")
) {
  return JSON.parse(readFileSync(allowlistPath, "utf-8"));
}

/**
 * Checks whether hostname matches trusted Indian civic suffixes or allowlisted hosts.
 * Rejects IP literals, spoofed subdomains like pmkisan.gov.in.evil.com, and malformed hosts.
 * @param {string} hostname
 * @param {{ trustedSuffixes?: string[], trustedExactHosts?: string[], verifiedNonGovHosts?: string[] }} allowlist
 */
export function isAllowedCivicHost(hostname, allowlist) {
  if (typeof hostname !== "string") return false;
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!host || !host.includes(".") || isIP(host) !== 0 || /[@\s]/.test(host)) {
    return false;
  }
  if ((allowlist?.trustedExactHosts || []).some((h) => h.toLowerCase() === host)) {
    return true;
  }
  if ((allowlist?.verifiedNonGovHosts || []).some((h) => h.toLowerCase() === host)) {
    return true;
  }
  return (allowlist?.trustedSuffixes || []).some((suffix) => {
    const cleanSuffix = String(suffix || "").toLowerCase();
    return cleanSuffix.startsWith(".") && host.length > cleanSuffix.length && host.endsWith(cleanSuffix);
  });
}

function parseIpv4ToUint32(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const val = Number(part);
    if (val < 0 || val > 255) return null;
    num = (num * 256 + val) >>> 0;
  }
  return num;
}

function inIpv4Cidr(ipNum, baseStr, prefixBits) {
  const base = parseIpv4ToUint32(baseStr);
  if (base === null) return false;
  const mask = prefixBits === 0 ? 0 : (~0 << (32 - prefixBits)) >>> 0;
  return (ipNum & mask) === (base & mask);
}

function isBlockedIpv4Num(ipNum) {
  const blockedCidrs = [
    ["0.0.0.0", 8],       // Current network
    ["10.0.0.0", 8],      // RFC 1918 private
    ["100.64.0.0", 10],   // RFC 6598 CGNAT
    ["127.0.0.0", 8],     // Loopback
    ["169.254.0.0", 16],  // Link-local / cloud metadata (169.254.169.254)
    ["172.16.0.0", 12],   // RFC 1918 private
    ["192.0.0.0", 24],    // IETF protocol assignments
    ["192.0.2.0", 24],    // TEST-NET-1
    ["192.168.0.0", 16],  // RFC 1918 private
    ["198.18.0.0", 15],   // Benchmarking
    ["198.51.100.0", 24], // TEST-NET-2
    ["203.0.113.0", 24],  // TEST-NET-3
    ["224.0.0.0", 4],     // Multicast
    ["240.0.0.0", 4],     // Reserved / Broadcast
  ];
  return blockedCidrs.some(([base, prefix]) => inIpv4Cidr(ipNum, base, prefix));
}

function expandIpv6ToGroups(ip) {
  const clean = ip.split("%")[0].toLowerCase();
  if (!isIPv6(clean)) return null;

  let working = clean;
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const ipv4Num = parseIpv4ToUint32(working.slice(lastColon + 1));
    if (ipv4Num === null) return null;
    const hi = ((ipv4Num >>> 16) & 0xffff).toString(16);
    const lo = (ipv4Num & 0xffff).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const dblParts = working.split("::");
  if (dblParts.length > 2) return null;
  const left = dblParts[0] ? dblParts[0].split(":").filter(Boolean) : [];
  const right = dblParts.length === 2 && dblParts[1] ? dblParts[1].split(":").filter(Boolean) : [];
  const missing = dblParts.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0) return null;

  const groups = [
    ...left.map((h) => Number.parseInt(h, 16)),
    ...Array(missing).fill(0),
    ...right.map((h) => Number.parseInt(h, 16)),
  ];
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)) {
    return null;
  }
  return groups;
}

/**
 * Returns true if the IPv4 or IPv6 address belongs to loopback, private, link-local,
 * metadata, CGNAT, ULA, multicast, or reserved ranges (fail-closed on parse failure).
 * @param {string} ip
 */
export function isBlockedIpAddress(ip) {
  if (typeof ip !== "string" || !ip.trim()) return true;
  const clean = ip.trim();

  if (isIPv4(clean)) {
    const num = parseIpv4ToUint32(clean);
    return num === null ? true : isBlockedIpv4Num(num);
  }

  if (isIPv6(clean)) {
    const g = expandIpv6ToGroups(clean);
    if (!g) return true;

    const allZeroExceptLast = g.slice(0, 7).every((x) => x === 0);
    // Unspecified (::/128) or loopback (::1/128)
    if (allZeroExceptLast && (g[7] === 0 || g[7] === 1)) return true;

    // IPv4-mapped (::ffff:0:0/96) or IPv4-compatible (::/96)
    if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) {
      const embeddedIpv4 = (((g[6] << 16) | g[7]) >>> 0);
      return isBlockedIpv4Num(embeddedIpv4);
    }

    // NAT64 (64:ff9b::/96)
    if (g[0] === 0x0064 && g[1] === 0xff9b) return true;
    // Discard (100::/64)
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
    // Teredo (2001::/32) or Docs (2001:db8::/32)
    if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) return true;
    // ULA (fc00::/7)
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    // Link-local (fe80::/10) or deprecated site-local (fec0::/10)
    if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
    // Multicast (ff00::/8)
    if ((g[0] & 0xff00) === 0xff00) return true;

    return false;
  }

  return true;
}

/**
 * Resolves DNS records and verifies NO resolved IP belongs to a private/blocked CIDR.
 * @param {string} hostname
 * @param {(host: string, opts: { all: true, verbatim: true }) => Promise<Array<{ address: string, family?: number }>>} [lookupImpl]
 */
export async function assertSafePublicHost(
  hostname,
  lookupImpl = /** @type {any} */ (dnsLookup)
) {
  if (!hostname || isIP(hostname) !== 0) {
    return { ok: false, reason: "ssrf_blocked" };
  }
  let records;
  try {
    records = await lookupImpl(hostname, { all: true, verbatim: true });
  } catch (err) {
    return {
      ok: false,
      reason: "dns_error",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, reason: "dns_no_records" };
  }
  for (const rec of records) {
    if (isBlockedIpAddress(rec?.address)) {
      return { ok: false, reason: "ssrf_blocked", blockedIp: rec?.address };
    }
  }
  return { ok: true };
}

async function readStreamCapped(response, maxBytes) {
  if (!response?.body || typeof response.body.getReader !== "function") {
    const ab = await response.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.byteLength > maxBytes) {
      return { ok: false, reason: "body_too_large", buffer: null };
    }
    return { ok: true, buffer: buf };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel("Response exceeded max audit body limit").catch(() => {});
        return { ok: false, reason: "body_too_large", buffer: null };
      }
      chunks.push(Buffer.from(value));
    }
    return { ok: true, buffer: Buffer.concat(chunks) };
  } catch (err) {
    await reader.cancel().catch(() => {});
    return {
      ok: false,
      reason: "stream_error",
      detail: err instanceof Error ? err.message : String(err),
      buffer: null,
    };
  }
}

/**
 * Performs an SSRF-hardened hop-by-hop HTTPS request (`redirect: "manual"`, <=3 hops,
 * <=5 MB cap, <=10s timeout) with off-government redirect detection.
 * @param {string} rawUrl
 * @param {{
 *   allowlist: any,
 *   lookupImpl?: (host: string, opts: { all: true, verbatim: true }) => Promise<Array<{ address: string, family?: number }>>,
 *   fetchImpl?: typeof fetch,
 *   method?: "HEAD" | "GET",
 *   readBody?: boolean,
 *   maxRedirects?: number,
 *   maxBodyBytes?: number,
 *   timeoutMs?: number,
 * }} options
 */
export async function safeAuditUrl(rawUrl, options) {
  const {
    allowlist,
    lookupImpl = /** @type {any} */ (dnsLookup),
    fetchImpl = fetch,
    method = "HEAD",
    readBody = false,
    maxRedirects = MAX_AUDIT_REDIRECTS,
    maxBodyBytes = MAX_AUDIT_BODY_BYTES,
    timeoutMs = PER_REQUEST_TIMEOUT_MS,
  } = options || {};

  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    let parsed;
    try {
      parsed = new URL(currentUrl);
    } catch {
      return { ok: false, reason: "invalid_url", url: rawUrl, finalUrl: currentUrl };
    }

    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      return {
        ok: false,
        reason: hop === 0 ? "non_https_url" : "ssrf_blocked",
        url: rawUrl,
        finalUrl: currentUrl,
      };
    }

    const hostCheck = await assertSafePublicHost(parsed.hostname, lookupImpl);
    if (!hostCheck.ok) {
      return { ...hostCheck, url: rawUrl, finalUrl: currentUrl };
    }

    if (!isAllowedCivicHost(parsed.hostname, allowlist)) {
      return {
        ok: false,
        reason: hop > 0 ? "off_gov_redirect" : "disallowed_host",
        url: rawUrl,
        finalUrl: currentUrl,
      };
    }

    const reqMethod = readBody ? "GET" : method;
    let res;
    try {
      res = await fetchImpl(currentUrl, {
        method: reqMethod,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });

      // Some NIC/Gov portals reject HEAD with 400/403/404/405/501; fall back to bounded GET on that hop only.
      if (
        reqMethod === "HEAD" &&
        (res.status === 400 || res.status === 403 || res.status === 404 || res.status === 405 || res.status === 501)
      ) {
        await res.body?.cancel?.().catch(() => {});
        res = await fetchImpl(currentUrl, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        });
      }
    } catch (err) {
      return {
        ok: false,
        reason: "network_error",
        detail: err instanceof Error ? err.message : String(err),
        url: rawUrl,
        finalUrl: currentUrl,
      };
    }

    // Manual redirect handling
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.get?.("location");
      await res.body?.cancel?.().catch(() => {});

      if (!location) {
        return {
          ok: false,
          reason: "broken_redirect",
          status: res.status,
          url: rawUrl,
          finalUrl: currentUrl,
        };
      }

      if (hop === maxRedirects) {
        return {
          ok: false,
          reason: "too_many_redirects",
          status: res.status,
          url: rawUrl,
          finalUrl: currentUrl,
        };
      }

      let resolvedNext;
      try {
        resolvedNext = new URL(location, currentUrl);
      } catch {
        return {
          ok: false,
          reason: "invalid_redirect",
          status: res.status,
          url: rawUrl,
          finalUrl: currentUrl,
        };
      }

      if (resolvedNext.protocol !== "https:" || resolvedNext.username || resolvedNext.password) {
        return {
          ok: false,
          reason: "ssrf_blocked",
          status: res.status,
          url: rawUrl,
          finalUrl: resolvedNext.href,
        };
      }

      const nextHostCheck = await assertSafePublicHost(resolvedNext.hostname, lookupImpl);
      if (!nextHostCheck.ok) {
        return {
          ...nextHostCheck,
          status: res.status,
          url: rawUrl,
          finalUrl: resolvedNext.href,
        };
      }

      if (!isAllowedCivicHost(resolvedNext.hostname, allowlist)) {
        return {
          ok: false,
          reason: "off_gov_redirect",
          status: res.status,
          url: rawUrl,
          finalUrl: resolvedNext.href,
        };
      }

      currentUrl = resolvedNext.href;
      continue;
    }

    if (res.status < 200 || res.status >= 400) {
      await res.body?.cancel?.().catch(() => {});
      return {
        ok: false,
        reason: "http_error",
        status: res.status,
        url: rawUrl,
        finalUrl: currentUrl,
      };
    }

    let bodyBuffer = null;
    if (readBody) {
      const streamRes = await readStreamCapped(res, maxBodyBytes);
      if (!streamRes.ok) {
        return {
          ok: false,
          reason: streamRes.reason,
          status: res.status,
          url: rawUrl,
          finalUrl: currentUrl,
        };
      }
      bodyBuffer = streamRes.buffer;
    } else {
      await res.body?.cancel?.().catch(() => {});
    }

    return {
      ok: true,
      status: res.status,
      url: rawUrl,
      finalUrl: currentUrl,
      bodyBuffer,
    };
  }

  return { ok: false, reason: "too_many_redirects", url: rawUrl, finalUrl: currentUrl };
}

/**
 * Strips HTML tags, Markdown link syntax, control characters, and @mentions from
 * untrusted external text so issue updates cannot inject phishing links or pings.
 * @param {unknown} input
 * @param {number} [maxLen]
 */
export function sanitizeExternalText(input, maxLen = 140) {
  const str = String(input ?? "");
  const noHtml = str.replace(/<[^>]*>?/g, " ");
  const noMarkdownOrControl = noHtml
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[[\]<>`*_]/g, "")
    .replace(/@+/g, "(at)")
    .replace(/[\r\n\t]+|\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return noMarkdownOrControl.slice(0, maxLen);
}

/**
 * Sanitizes external URLs and Location headers before embedding in Markdown code spans.
 * @param {unknown} rawUrl
 * @param {number} [maxLen]
 */
export function sanitizeExternalUrl(rawUrl, maxLen = 200) {
  return String(rawUrl ?? "")
    .replace(/<[^>]*>?/g, "")
    .replace(/[[\]()<>`"'\\\r\n\t\s]+|\p{Cc}+/gu, "")
    .replace(/@+/g, "(at)")
    .slice(0, maxLen);
}

/**
 * Parses Lychee JSON output (supporting both legacy fail_map and modern error_map).
 * @param {any} report
 */
export function parseLycheeReport(report) {
  if (!report || typeof report !== "object") {
    return {
      total: 0,
      successful: 0,
      errors: 0,
      timeouts: 0,
      excludes: 0,
      broken: [],
    };
  }

  const rawMap = report.fail_map || report.error_map || {};
  const entries = Object.values(rawMap).flat();
  const broken = entries
    .filter((entry) => entry && typeof entry.url === "string")
    .map((entry) => ({
      url: entry.url,
      code: entry.status?.code ?? null,
      text: entry.status?.text ? String(entry.status.text) : "",
    }));

  return {
    total: Number(report.total || 0),
    successful: Number(report.successful || 0),
    errors: Number(report.errors || broken.length || 0),
    timeouts: Number(report.timeouts || 0),
    excludes: Number(report.excludes || 0),
    broken,
  };
}

/**
 * Executes `lychee` without 403/429 masking, >=360s timeout, handling exit code 2 via JSON report.
 * @param {string[]} urls
 * @param {{ spawnImpl?: typeof spawnSync }} [options]
 */
export function runLycheeCommand(urls, options = {}) {
  const spawnImpl = options.spawnImpl || spawnSync;
  const tempRoot = mkdtempSync(join(tmpdirPath(), "loksaathi-lychee-"));
  const urlListPath = join(tempRoot, "scheme-urls.txt");
  const reportPath = join(tempRoot, "lychee-report.json");

  try {
    mkdirSync(tempRoot, { recursive: true });
    writeFileSync(urlListPath, `${urls.join("\n")}\n`, "utf-8");

    const args = [
      "--no-progress",
      "--max-concurrency",
      "16",
      "--timeout",
      "10",
      "--max-retries",
      "1",
      "--retry-wait-time",
      "1",
      "--accept",
      "100..=103,200..=299,301..=308",
      "--format",
      "json",
      "--output",
      reportPath,
      urlListPath,
    ];

    const proc = spawnImpl("lychee", args, {
      encoding: "utf-8",
      windowsHide: true,
      timeout: LYCHEE_TIMEOUT_MS,
    });

    if (proc.error) {
      const errCode = /** @type {NodeJS.ErrnoException} */ (proc.error).code;
      if (errCode === "ENOENT") {
        return {
          ran: false,
          exitCode: null,
          summary: parseLycheeReport(null),
          error: "lychee binary not installed",
        };
      }
      return {
        ran: true,
        exitCode: proc.status ?? 1,
        summary: parseLycheeReport(null),
        error: proc.error.message || String(proc.error),
      };
    }

    if (existsSync(reportPath)) {
      try {
        const rawJson = JSON.parse(readFileSync(reportPath, "utf-8"));
        const summary = parseLycheeReport(rawJson);
        return {
          ran: true,
          exitCode: proc.status ?? 0,
          summary,
          error: null,
        };
      } catch (err) {
        return {
          ran: true,
          exitCode: proc.status ?? 1,
          summary: parseLycheeReport(null),
          error: `Invalid lychee JSON report: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    return {
      ran: true,
      exitCode: proc.status ?? 1,
      summary: parseLycheeReport(null),
      error: proc.status === 0 ? null : `lychee exited with code ${proc.status} without report`,
    };
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

function tmpdirPath() {
  return process.env.TMPDIR || process.env.TEMP || process.env.TMP || "/tmp";
}

/**
 * Loads scheme URL metadata (plus optional circular_url) from data/schemes.
 * @param {string} [baseDir]
 */
export function loadAllSchemeLinks(baseDir = join(process.cwd(), "data/schemes")) {
  const links = [];

  function walk(dir) {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir).sort()) {
      const fullPath = join(dir, entry);
      if (statSync(fullPath).isDirectory()) {
        walk(fullPath);
      } else if (entry.endsWith(".json")) {
        const scheme = JSON.parse(readFileSync(fullPath, "utf-8"));
        links.push({
          id: scheme.id || entry,
          scheme_code: scheme.scheme_code || scheme.id || entry,
          name: scheme.name?.en || scheme.name?.hi || entry,
          apply_url: scheme.apply_url || "",
          source_url: scheme.source_url || "",
          circular_url: typeof scheme.circular_url === "string" ? scheme.circular_url.trim() : "",
        });
      }
    }
  }

  walk(baseDir);
  return links;
}

/**
 * Hashes ONLY schemes declaring opt-in `circular_url` (never root portal pages).
 * @param {Array<any>} schemes
 * @param {{
 *   previousHashes?: Record<string, string>,
 *   allowlist: any,
 *   lookupImpl?: (host: string, opts: { all: true, verbatim: true }) => Promise<Array<{ address: string, family?: number }>>,
 *   fetchImpl?: typeof fetch,
 * }} options
 */
export async function auditCircularTargets(schemes, options) {
  const {
    previousHashes = {},
    allowlist,
    lookupImpl = /** @type {any} */ (dnsLookup),
    fetchImpl = fetch,
  } = options || {};
  /** @type {Record<string, string>} */
  const nextHashes = { ...previousHashes };
  const updated = [];
  const errors = [];

  for (const s of schemes) {
    const cUrl = typeof s?.circular_url === "string" ? s.circular_url.trim() : "";
    if (!cUrl) continue;

    const auditRes = await safeAuditUrl(cUrl, {
      allowlist,
      lookupImpl,
      fetchImpl,
      method: "GET",
      readBody: true,
    });

    if (!auditRes.ok || !auditRes.bodyBuffer) {
      errors.push({
        id: s.scheme_code || s.id,
        url: cUrl,
        reason: auditRes.reason || "circular_fetch_failed",
        status: auditRes.status ?? null,
      });
      continue;
    }

    const hash = createHash("sha256").update(auditRes.bodyBuffer).digest("hex");
    const prevHash = previousHashes[s.id];
    if (prevHash && prevHash !== hash) {
      updated.push({
        id: s.id,
        scheme_code: s.scheme_code || s.id,
        name: s.name?.en || s.name?.hi || s.id,
        circular_url: cUrl,
        prevHash,
        nextHash: hash,
      });
    }
    nextHashes[s.id] = hash;
  }

  return { hashes: nextHashes, updated, errors };
}

/**
 * Selects the single rolling state issue authored strictly by `github-actions[bot]`.
 * Ignores comments and issues opened by any other user.
 * @param {Array<any>} issues
 */
export function selectRollingBotIssue(issues) {
  if (!Array.isArray(issues)) return null;
  return (
    issues.find((issue) => {
      const creator = issue?.user?.login;
      const hasLabel = Array.isArray(issue?.labels)
        ? issue.labels.some((lbl) => (typeof lbl === "string" ? lbl : lbl?.name) === "freshness-audit")
        : true;
      return creator === "github-actions[bot]" && hasLabel;
    }) || null
  );
}

/**
 * Extracts previous JSON audit state from the rolling bot issue body safely.
 * @param {string} body
 */
export function extractEmbeddedState(body) {
  if (typeof body !== "string" || !body) return null;
  const start = body.indexOf(STATE_COMMENT_PREFIX);
  if (start === -1) return null;
  const afterStart = start + STATE_COMMENT_PREFIX.length;
  const end = body.indexOf(STATE_COMMENT_SUFFIX, afterStart);
  if (end === -1) return null;

  try {
    const parsed = JSON.parse(body.slice(afterStart, end).trim());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return {
      lastRunAt: typeof parsed.lastRunAt === "string" ? parsed.lastRunAt : null,
      circularHashes:
        parsed.circularHashes &&
        typeof parsed.circularHashes === "object" &&
        !Array.isArray(parsed.circularHashes)
          ? { ...parsed.circularHashes }
          : {},
    };
  } catch {
    return null;
  }
}

/**
 * Classifies a flagged scheme portal link so genuine broken/moved URLs and TLS errors
 * are separated from WAF bot-blocking (403/429) and transient/geo-blocked timeouts.
 * @param {{ status?: number | null, reason?: string }} entry
 * @returns {"confirmed_broken_or_moved" | "tls_or_cert_issue" | "likely_bot_blocked" | "transient_or_geo_blocked"}
 */
export function classifyLinkFailure(entry) {
  const status = typeof entry?.status === "number" ? entry.status : null;
  const reason = String(entry?.reason || "").toLowerCase();

  const confirmedReasons = new Set([
    "off_gov_redirect",
    "non_https_url",
    "invalid_url",
    "disallowed_host",
    "broken_redirect",
    "too_many_redirects",
    "invalid_redirect",
  ]);
  if (confirmedReasons.has(reason) || status === 404 || status === 410 || status === 451) {
    return "confirmed_broken_or_moved";
  }

  if (
    /ssl|tls|certificate|cert expired|not trusted|unable to get local issuer|self.signed/.test(
      reason
    )
  ) {
    return "tls_or_cert_issue";
  }

  if (status === 403 || status === 429 || status === 406 || /forbidden|too many requests|waf/.test(reason)) {
    return "likely_bot_blocked";
  }

  if (
    (status !== null && status >= 500 && status <= 599) ||
    status === 400 ||
    status === 408 ||
    /timeout|connection failed|connection reset|network_error|network error|dns_error|dns_no_records|econn|enotfound/.test(
      reason
    )
  ) {
    return "transient_or_geo_blocked";
  }

  return "transient_or_geo_blocked";
}

/**
 * Counts flagged links by triage category.
 * @param {Array<{ status?: number | null, reason?: string, category?: string }>} entries
 */
export function summarizeFailureCategories(entries) {
  const counts = {
    confirmed_broken_or_moved: 0,
    tls_or_cert_issue: 0,
    likely_bot_blocked: 0,
    transient_or_geo_blocked: 0,
  };
  for (const item of entries || []) {
    const cat = item.category || classifyLinkFailure(item);
    if (cat in counts) counts[cat]++;
  }
  return counts;
}

const FAILURE_SECTIONS = [
  ["confirmed_broken_or_moved", "Confirmed Broken, Moved, or Off-Gov Redirects (Fix First)", 60],
  ["tls_or_cert_issue", "TLS / Certificate Issues (Verify Renewal / Chain)", 40],
  ["likely_bot_blocked", "Likely Bot-Blocked / WAF (403 / 429 — Check in Browser)", 40],
  ["transient_or_geo_blocked", "Transient, Timeout, or Geo-Blocked Connections", 40],
];

/**
 * Renders a sanitized rolling GitHub Issue digest + embedded JSON state comment.
 * @param {{
 *   auditedAt: string,
 *   totalSchemes: number,
 *   totalUrls: number,
 *   brokenLinks: Array<{ id?: string, name?: string, url: string, finalUrl?: string, reason?: string, status?: number | null, category?: string }>,
 *   circularUpdates: Array<{ id?: string, scheme_code?: string, name?: string, circular_url: string, prevHash: string, nextHash: string }>,
 *   state: { lastRunAt: string, circularHashes: Record<string, string> },
 * }} report
 */
export function renderRollingIssueBody(report) {
  const broken = (report.brokenLinks || []).map((item) => ({
    ...item,
    category: item.category || classifyLinkFailure(item),
  }));
  const counts = summarizeFailureCategories(broken);
  const circular = report.circularUpdates || [];
  const lines = [
    "## LokSaathi Weekly Scheme Freshness & Redirect Audit",
    "",
    `- **Last Audited (UTC):** \`${sanitizeExternalText(report.auditedAt, 64)}\``,
    `- **Schemes Scanned:** ${Number(report.totalSchemes || 0)} (${Number(report.totalUrls || 0)} static portal links)`,
    `- **Unique Flagged URLs:** ${broken.length}`,
    `- **Opt-In Circular PDF Updates:** ${circular.length}`,
    "",
  ];

  if (broken.length === 0) {
    lines.push("All audited civic scheme portals passed HTTP `< 400`, SSRF IP checks, and `.gov.in`/allowlist redirect verification.");
  } else {
    lines.push("### Triage Summary");
    lines.push("");
    lines.push("| Category | Count | Recommended Action |");
    lines.push("| :--- | :---: | :--- |");
    lines.push(`| Confirmed broken / moved / off-gov | ${counts.confirmed_broken_or_moved} | Replace, redirect, or archive immediately |`);
    lines.push(`| TLS / certificate issues | ${counts.tls_or_cert_issue} | Verify renewal in browser; flag portal instability |`);
    lines.push(`| Likely bot-blocked / WAF (403/429) | ${counts.likely_bot_blocked} | Spot-check from India IP / real browser |`);
    lines.push(`| Transient / timeout / geo-blocked | ${counts.transient_or_geo_blocked} | Retry next weekly run; investigate persistent outages |`);

    for (const [catKey, heading, limit] of FAILURE_SECTIONS) {
      const bucket = broken.filter((item) => item.category === catKey);
      if (bucket.length === 0) continue;
      lines.push("", `### ${heading} (${bucket.length})`, "");
      lines.push("| Scheme | URL | Destination / Reason | Status |");
      lines.push("| :--- | :--- | :--- | :--- |");
      for (const item of bucket.slice(0, limit)) {
        const schemeCell = sanitizeExternalText(`${item.id || "—"} — ${item.name || ""}`, 80) || "—";
        const urlCell = `\`${sanitizeExternalUrl(item.url)}\``;
        const destCell = item.finalUrl && item.finalUrl !== item.url
          ? `${sanitizeExternalText(item.reason || "issue", 32)}: \`${sanitizeExternalUrl(item.finalUrl)}\``
          : sanitizeExternalText(item.reason || "http_error", 48);
        const statusCell = sanitizeExternalText(item.status ?? "N/A", 16);
        lines.push(`| ${schemeCell} | ${urlCell} | ${destCell} | ${statusCell} |`);
      }
      if (bucket.length > limit) {
        lines.push("", `_Showing first ${limit} of ${bucket.length} links in this category._`);
      }
    }
  }

  if (circular.length > 0) {
    lines.push("", "### Opt-In Gazette / Circular Content Changes", "");
    for (const item of circular.slice(0, 30)) {
      lines.push(
        `- **${sanitizeExternalText(item.scheme_code || item.id, 32)}** (${sanitizeExternalText(item.name, 80)}): \`${sanitizeExternalUrl(item.circular_url)}\` changed (\`${sanitizeExternalText(item.prevHash.slice(0, 12), 16)}\` -> \`${sanitizeExternalText(item.nextHash.slice(0, 12), 16)}\`)`
      );
    }
  }

  const serializedState = JSON.stringify(report.state || { lastRunAt: report.auditedAt, circularHashes: {} })
    .replace(/-->/g, "--\\u003e");
  lines.push("", `${STATE_COMMENT_PREFIX}${serializedState}${STATE_COMMENT_SUFFIX}`);
  return lines.join("\n");
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function runner() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length || 1) }, () => runner());
  await Promise.all(workers);
  return results;
}

function getArgValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= argv.length) return null;
  return argv[idx + 1];
}

/**
 * Main verification orchestrator.
 * Default CLI run performs fast zero-network static HTTPS + civic allowlist checks.
 * Pass `--audit` (optionally with `--lychee` or `--lychee-report <file>`) for weekly live checks.
 * @param {{
 *   argv?: string[],
 *   allowlist?: any,
 *   links?: any[],
 *   lookupImpl?: (host: string, opts: { all: true, verbatim: true }) => Promise<Array<{ address: string, family?: number }>>,
 *   fetchImpl?: typeof fetch,
 *   spawnImpl?: typeof spawnSync,
 * }} [options]
 */
export async function runFreshnessAudit(options = {}) {
  const {
    argv = process.argv,
    allowlist = loadDomainAllowlist(),
    links = loadAllSchemeLinks(),
    lookupImpl = /** @type {any} */ (dnsLookup),
    fetchImpl = fetch,
    spawnImpl = spawnSync,
  } = options;

  const isAuditMode = argv.includes("--audit") || argv.includes("--live") || argv.includes("--lychee");
  const strictLive = argv.includes("--strict-live");
  const useLychee = argv.includes("--lychee");
  const exportUrlsPath = getArgValue(argv, "--export-urls");
  const lycheeReportPath = getArgValue(argv, "--lychee-report");
  const stateInPath = getArgValue(argv, "--state-in");
  const reportOutPath = getArgValue(argv, "--report-out");
  const summaryOutPath = getArgValue(argv, "--summary-out");

  let validCount = 0;
  let invalidCount = 0;
  const uniqueUrlsMap = new Map(); // url -> { id, name }

  for (const item of links) {
    const urlsToCheck = [item.apply_url, item.source_url];
    if (item.circular_url) urlsToCheck.push(item.circular_url);

    for (const rawUrl of urlsToCheck) {
      try {
        const parsed = new URL(rawUrl);
        if (
          parsed.protocol !== "https:" ||
          parsed.username ||
          parsed.password ||
          !isAllowedCivicHost(parsed.hostname, allowlist)
        ) {
          invalidCount++;
          console.error(`INVALID [${item.scheme_code}] Disallowed/non-HTTPS URL: ${rawUrl}`);
        } else {
          validCount++;
          if (!uniqueUrlsMap.has(rawUrl)) {
            uniqueUrlsMap.set(rawUrl, { id: item.scheme_code, name: item.name });
          }
        }
      } catch {
        invalidCount++;
        console.error(`INVALID [${item.scheme_code}] Unparseable URL: ${rawUrl}`);
      }
    }
  }

  const uniqueUrls = Array.from(uniqueUrlsMap.keys());
  if (exportUrlsPath) {
    mkdirSync(dirname(resolve(exportUrlsPath)), { recursive: true });
    writeFileSync(exportUrlsPath, `${uniqueUrls.join("\n")}\n`, "utf-8");
  }

  const canonicalUrlKey = (raw) => {
    try {
      const u = new URL(String(raw || "").trim());
      u.hostname = u.hostname.toLowerCase();
      if (u.pathname === "/" && !u.search && !u.hash) {
        return `${u.protocol}//${u.host}`;
      }
      return u.href;
    } catch {
      return String(raw || "").trim().replace(/\/+$/, "");
    }
  };
  const brokenByUrl = new Map();
  const priorityReason = (reason) => {
    const r = String(reason || "").toLowerCase();
    if (["off_gov_redirect", "ssrf_blocked", "non_https_url", "disallowed_host", "broken_redirect", "too_many_redirects"].includes(r)) {
      return 3;
    }
    if (/ssl|tls|certificate|not trusted|expired/.test(r)) return 2;
    if (r && r !== "http_error" && r !== "lychee_error") return 1;
    return 0;
  };
  const addBroken = (entry) => {
    const normalized = {
      ...entry,
      category: classifyLinkFailure(entry),
    };
    const key = canonicalUrlKey(normalized.url);
    const existing = brokenByUrl.get(key);
    if (!existing) {
      brokenByUrl.set(key, normalized);
      return;
    }
    const existingScore = priorityReason(existing.reason);
    const nextScore = priorityReason(normalized.reason);
    const merged =
      nextScore > existingScore
        ? { ...existing, ...normalized, status: normalized.status ?? existing.status }
        : {
            ...normalized,
            ...existing,
            finalUrl: existing.finalUrl || normalized.finalUrl,
            status: existing.status ?? normalized.status,
          };
    merged.category = classifyLinkFailure(merged);
    brokenByUrl.set(key, merged);
  };

  let lycheeToolError = false;
  if (isAuditMode && uniqueUrls.length > 0) {
    if (lycheeReportPath && existsSync(lycheeReportPath)) {
      const summary = parseLycheeReport(JSON.parse(readFileSync(lycheeReportPath, "utf-8")));
      for (const item of summary.broken) {
        const meta = uniqueUrlsMap.get(item.url) || {};
        addBroken({
          id: meta.id || "URL",
          name: meta.name || "",
          url: item.url,
          reason: item.text || "lychee_error",
          status: item.code,
        });
      }
    } else if (useLychee) {
      const lycheeRes = runLycheeCommand(uniqueUrls, { spawnImpl });
      if (lycheeRes.ran && lycheeRes.error) {
        lycheeToolError = true;
        console.error(`Lychee tool error: ${lycheeRes.error}`);
      }
      for (const item of lycheeRes.summary.broken) {
        const meta = uniqueUrlsMap.get(item.url) || {};
        addBroken({
          id: meta.id || "URL",
          name: meta.name || "",
          url: item.url,
          reason: item.text || "lychee_error",
          status: item.code,
        });
      }
    }

    // SSRF-hardened hop-by-hop audit + off-gov redirect check across all unique URLs
    await mapWithConcurrency(uniqueUrls, 12, async (urlStr) => {
      const res = await safeAuditUrl(urlStr, { allowlist, lookupImpl, fetchImpl });
      if (!res.ok) {
        const meta = uniqueUrlsMap.get(urlStr) || {};
        addBroken({
          id: meta.id || "URL",
          name: meta.name || "",
          url: urlStr,
          finalUrl: res.finalUrl,
          reason: res.reason,
          status: res.status ?? null,
        });
      }
    });
  }

  let prevHashes = {};
  if (stateInPath && existsSync(stateInPath)) {
    try {
      const parsedState = JSON.parse(readFileSync(stateInPath, "utf-8"));
      if (parsedState?.circularHashes && typeof parsedState.circularHashes === "object") {
        prevHashes = parsedState.circularHashes;
      }
    } catch {
      prevHashes = {};
    }
  }

  let circularRes = { hashes: prevHashes, updated: [], errors: [] };
  if (isAuditMode) {
    circularRes = await auditCircularTargets(links, {
      previousHashes: prevHashes,
      allowlist,
      lookupImpl,
      fetchImpl,
    });
  }

  const brokenLinks = Array.from(brokenByUrl.values());
  const categoryCounts = summarizeFailureCategories(brokenLinks);

  const auditedAt = new Date().toISOString();
  const nextState = {
    lastRunAt: auditedAt,
    circularHashes: circularRes.hashes,
  };

  if (reportOutPath) {
    mkdirSync(dirname(resolve(reportOutPath)), { recursive: true });
    writeFileSync(
      reportOutPath,
      renderRollingIssueBody({
        auditedAt,
        totalSchemes: links.length,
        totalUrls: validCount,
        brokenLinks,
        circularUpdates: circularRes.updated,
        state: nextState,
      }),
      "utf-8"
    );
  }

  const summaryObj = {
    auditedAt,
    totalSchemes: links.length,
    validStaticUrls: validCount,
    invalidStaticUrls: invalidCount,
    uniqueUrls: uniqueUrls.length,
    brokenCount: brokenLinks.length,
    categoryCounts,
    circularUpdatedCount: circularRes.updated.length,
    brokenLinks,
    circularUpdates: circularRes.updated,
    state: nextState,
  };

  if (summaryOutPath) {
    mkdirSync(dirname(resolve(summaryOutPath)), { recursive: true });
    writeFileSync(summaryOutPath, JSON.stringify(summaryObj, null, 2), "utf-8");
  }

  console.log(
    `Link audit summary: ${validCount} HTTPS allowlisted URLs across ${links.length} schemes (${invalidCount} invalid${
      isAuditMode ? `, ${brokenLinks.length} flagged live, ${circularRes.updated.length} circular updates` : ""
    }).`
  );

  if (invalidCount > 0 || links.length === 0 || lycheeToolError || (strictLive && brokenLinks.length > 0)) {
    process.exitCode = 1;
  }

  return summaryObj;
}

const isCliRun =
  typeof process !== "undefined" &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isCliRun) {
  await runFreshnessAudit();
}
