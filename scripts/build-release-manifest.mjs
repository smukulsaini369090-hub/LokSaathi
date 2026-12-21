import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

function readJsonSafe(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf-8"));
  } catch {
    return null;
  }
}

function defaultGitExec(rootDir, args) {
  return execFileSync("git", args, {
    cwd: rootDir,
    encoding: "utf-8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

/**
 * Builds public/release-manifest.json deterministically at build time.
 * Uses strictly curated bilingual citizen-friendly release notes in `data/releases.json`
 * (safe across shallow `fetch-depth: 1` CI/Vercel clones, never scraping git commit logs).
 */
export function buildReleaseManifest({
  rootDir = process.cwd(),
  gitExec = defaultGitExec,
  env = process.env,
  quiet = false,
} = {}) {
  const pkg = readJsonSafe(join(rootDir, "package.json")) || { version: "1.0.0" };
  const releasesDoc = readJsonSafe(join(rootDir, "data/releases.json"));
  const packsManifest = readJsonSafe(join(rootDir, "public/packs/manifest.json"));
  const catalogMeta = readJsonSafe(join(rootDir, "data/catalog-meta.json"));

  const latest =
    Array.isArray(releasesDoc?.releases) && releasesDoc.releases.length > 0
      ? releasesDoc.releases[0]
      : null;

  if (!latest || !latest.version || !latest.date) {
    throw new Error("data/releases.json must define a latest release with version and date");
  }

  const highlightsHi = Array.isArray(latest.highlights_hi)
    ? latest.highlights_hi.filter((s) => typeof s === "string" && s.trim().length > 0)
    : [];
  const highlightsEn = Array.isArray(latest.highlights_en)
    ? latest.highlights_en.filter((s) => typeof s === "string" && s.trim().length > 0)
    : [];

  if (highlightsHi.length === 0 || highlightsEn.length === 0) {
    throw new Error("Latest release in data/releases.json must provide curated highlights_hi and highlights_en");
  }

  let commitSha = (env.VERCEL_GIT_COMMIT_SHA || env.GITHUB_SHA || "").slice(0, 7);
  if (!commitSha) {
    try {
      commitSha = gitExec(rootDir, ["rev-parse", "--short", "HEAD"]);
    } catch {
      commitSha = "local";
    }
  }

  const version = String(latest.version || pkg.version || "1.0.0").trim();
  const totalSchemes = catalogMeta?.totalSchemes || packsManifest?.totalSchemes || 519;
  const packHash = packsManifest?.lookupSlugs?.hash || "";

  const digestInput = JSON.stringify({
    version,
    date: String(latest.date).trim(),
    commitSha,
    highlightsHi,
    highlightsEn,
    totalSchemes,
    packHash,
  });
  const shortHash = createHash("sha256").update(digestInput, "utf-8").digest("hex").slice(0, 8);
  const buildId = `${version}-${commitSha}-${shortHash}`;

  const manifest = {
    schemaVersion: 1,
    version,
    buildId,
    commit: commitSha,
    date: String(latest.date).trim(),
    totalSchemes,
    title_hi: latest.title_hi || `नया अपडेट उपलब्ध है — LokSaathi v${version}`,
    title_en: latest.title_en || `New Update Available — LokSaathi v${version}`,
    highlights_hi: highlightsHi,
    highlights_en: highlightsEn,
  };

  const outPath = join(rootDir, "public/release-manifest.json");
  mkdirSync(join(rootDir, "public"), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf-8");

  if (!quiet) {
    console.log(`Built public/release-manifest.json (${manifest.buildId} | ${manifest.highlights_en.length} notes)`);
  }

  return manifest;
}

const isCliRun =
  typeof process !== "undefined" &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isCliRun) {
  buildReleaseManifest();
}
