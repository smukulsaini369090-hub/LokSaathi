import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface SchemeLink {
  id: string;
  name: string;
  apply_url: string;
  source_url: string;
}

interface LycheeSummary {
  total: number;
  successful: number;
  errors: number;
  excludes: number;
  timeouts: number;
  fail_map?: Record<string, Array<{ url: string; status?: { text?: string; code?: number } }>>;
}

function loadAllSchemeLinks(): SchemeLink[] {
  const baseDir = join(process.cwd(), "data/schemes");
  const links: SchemeLink[] = [];

  function walk(dir: string) {
    if (!existsSync(dir)) return;
    const entries = readdirSync(dir);
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      if (statSync(fullPath).isDirectory()) {
        walk(fullPath);
      } else if (entry.endsWith(".json")) {
        const scheme = JSON.parse(readFileSync(fullPath, "utf-8"));
        links.push({
          id: scheme.scheme_code || scheme.id || entry,
          name: scheme.name?.en || scheme.name?.hi || entry,
          apply_url: scheme.apply_url || "",
          source_url: scheme.source_url || "",
        });
      }
    }
  }

  walk(baseDir);
  return links;
}

async function checkReachable(urlStr: string): Promise<boolean> {
  try {
    const res = await fetch(urlStr, {
      method: "HEAD",
      signal: AbortSignal.timeout(5000),
      redirect: "follow",
    });
    return res.status < 500;
  } catch {
    return false;
  }
}

function runLycheeAudit(urls: string[], strictLive: boolean): { ran: boolean; failed: boolean } {
  const tempRoot = mkdtempSync(join(tmpdir(), "loksaathi-lychee-"));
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
      "100..=103,200..=299,301..=308,403,429",
      "--format",
      "json",
      "--output",
      reportPath,
      urlListPath,
    ];

    const proc = spawnSync("lychee", args, {
      encoding: "utf-8",
      windowsHide: true,
      timeout: 90_000,
    });

    if (proc.error) {
      if ((proc.error as NodeJS.ErrnoException).code === "ENOENT") {
        console.warn("lychee binary not found on PATH; falling back to built-in HEAD verifier.");
        return { ran: false, failed: false };
      }
      console.error("Failed to execute lychee:", proc.error.message);
      return { ran: true, failed: strictLive };
    }

    if (existsSync(reportPath)) {
      try {
        const report = JSON.parse(readFileSync(reportPath, "utf-8")) as LycheeSummary;
        console.log(
          `lychee audit (${urls.length} unique URLs): ok=${report.successful}, errors=${report.errors}, timeouts=${report.timeouts}, excluded=${report.excludes}`
        );
        const failEntries = report.fail_map ? Object.values(report.fail_map).flat() : [];
        const hard404s = failEntries.filter((f) => {
          const code = f.status?.code;
          return code === 404 || code === 410;
        });
        if (hard404s.length > 0) {
          console.error(`lychee found ${hard404s.length} hard 404/410 URLs:`);
          for (const item of hard404s.slice(0, 15)) {
            console.error(`  - ${item.url} (${item.status?.text || item.status?.code})`);
          }
          return { ran: true, failed: true };
        }
        if (strictLive && (report.errors > 0 || report.timeouts > 0)) {
          return { ran: true, failed: true };
        }
      } catch (err) {
        console.warn("Could not parse lychee JSON output:", err);
        return { ran: true, failed: strictLive && proc.status !== 0 };
      }
    } else if (strictLive && proc.status !== 0) {
      return { ran: true, failed: true };
    }

    return { ran: true, failed: false };
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

async function verifyLinks() {
  const useLychee = process.argv.includes("--lychee");
  const strictLive = process.argv.includes("--strict-live");
  const checkLive = process.argv.includes("--live");
  console.log(
    `Checking all scheme portal links (${
      useLychee ? "syntax + lychee" : checkLive ? "syntax + live HEAD" : "strict HTTPS validation"
    })...`
  );
  const links = loadAllSchemeLinks();
  console.log(`Found ${links.length} scheme entries to verify.\n`);

  let validCount = 0;
  let invalidCount = 0;
  let unreachableCount = 0;
  const uniqueValidUrls = new Set<string>();

  for (const item of links) {
    for (const rawUrl of [item.apply_url, item.source_url]) {
      try {
        const url = new URL(rawUrl);
        if (url.protocol !== "https:" || !url.hostname.includes(".")) {
          invalidCount++;
          console.error(`INVALID [${item.id}] Non-HTTPS or malformed host: ${rawUrl}`);
        } else {
          validCount++;
          uniqueValidUrls.add(rawUrl);
          if (checkLive && !useLychee) {
            const ok = await checkReachable(rawUrl);
            if (!ok) {
              unreachableCount++;
              console.warn(`UNREACHABLE [${item.id}] ${rawUrl}`);
            }
          }
        }
      } catch {
        invalidCount++;
        console.error(`INVALID [${item.id}] Unparseable URL: ${rawUrl}`);
      }
    }
  }

  let lycheeFailed = false;
  if (useLychee && uniqueValidUrls.size > 0) {
    const res = runLycheeAudit(Array.from(uniqueValidUrls), strictLive);
    if (res.ran) {
      lycheeFailed = res.failed;
    } else {
      for (const urlStr of uniqueValidUrls) {
        const ok = await checkReachable(urlStr);
        if (!ok) unreachableCount++;
      }
    }
  }

  console.log(
    `\nLink audit summary: ${validCount}/${links.length * 2} URLs passed strict HTTPS check (${invalidCount} invalid${
      checkLive ? `, ${unreachableCount} unreachable` : ""
    }).`
  );

  if (invalidCount > 0 || links.length === 0 || lycheeFailed) {
    process.exitCode = 1;
  }
}

void verifyLinks();
