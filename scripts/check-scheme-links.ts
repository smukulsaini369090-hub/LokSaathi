import { readdirSync, readFileSync, statSync, existsSync } from "fs";
import { join } from "path";

interface SchemeLink {
  id: string;
  name: string;
  apply_url: string;
  source_url: string;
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

async function verifyLinks() {
  const checkLive = process.argv.includes("--live");
  console.log(`Checking all scheme portal links (${checkLive ? "syntax + live HEAD" : "strict HTTPS validation"})...`);
  const links = loadAllSchemeLinks();
  console.log(`Found ${links.length} scheme entries to verify.\n`);

  let validCount = 0;
  let invalidCount = 0;
  let unreachableCount = 0;

  for (const item of links) {
    for (const rawUrl of [item.apply_url, item.source_url]) {
      try {
        const url = new URL(rawUrl);
        if (url.protocol !== "https:" || !url.hostname.includes(".")) {
          invalidCount++;
          console.error(`INVALID [${item.id}] Non-HTTPS or malformed host: ${rawUrl}`);
        } else {
          validCount++;
          if (checkLive) {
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

  console.log(
    `\nLink audit summary: ${validCount}/${links.length * 2} URLs passed strict HTTPS check (${invalidCount} invalid${checkLive ? `, ${unreachableCount} unreachable` : ""}).`
  );

  if (invalidCount > 0 || links.length === 0) {
    process.exitCode = 1;
  }
}

void verifyLinks();
