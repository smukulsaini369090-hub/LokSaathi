import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const CONVENTIONAL_PREFIX_RE = /^(?:feat|fix|perf|security|refactor|a11y|docs)(?:\([^)]+\))?:\s*/i;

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

function humanizeCommitSubject(subject) {
  const clean = String(subject || "")
    .replace(CONVENTIONAL_PREFIX_RE, "")
    .replace(/[<>\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/**
 * Builds public/release-manifest.json deterministically at build time.
 * Uses curated bilingual entries in `data/releases.json`, and automatically appends
 * sanitized commit summaries if newer commits ship without editing `data/releases.json`.
 */
export function buildReleaseManifest({
  rootDir = process.cwd(),
  gitExec = defaultGitExec,
  env = process.env,
  quiet = false,
} = {}) {
  const pkg = readJsonSafe(join(rootDir, "package.json")) || { version: "1.0.0" };
  const releasesDoc = readJsonSafe(join(rootDir, "data/releases.json")) || { releases: [] };
  const packsManifest = readJsonSafe(join(rootDir, "public/packs/manifest.json"));
  const catalogMeta = readJsonSafe(join(rootDir, "data/catalog-meta.json"));

  const latest = Array.isArray(releasesDoc.releases) && releasesDoc.releases.length > 0
    ? releasesDoc.releases[0]
    : {
        version: pkg.version || "1.0.0",
        date: new Date().toISOString().slice(0, 10),
        title_hi: "नया अपडेट उपलब्ध है",
        title_en: "New Update Available",
        highlights_hi: [],
        highlights_en: [],
      };

  let commitSha = (env.VERCEL_GIT_COMMIT_SHA || env.GITHUB_SHA || "").slice(0, 7);
  if (!commitSha) {
    try {
      commitSha = gitExec(rootDir, ["rev-parse", "--short", "HEAD"]);
    } catch {
      commitSha = "local";
    }
  }

  let autoCommitsEn = [];
  if (latest.baseCommit && commitSha && commitSha !== "local" && commitSha !== latest.baseCommit) {
    try {
      const logOut = gitExec(rootDir, [
        "log",
        `${latest.baseCommit}..HEAD`,
        "--no-merges",
        "--max-count=6",
        "--format=%s",
      ]);
      if (logOut) {
        autoCommitsEn = logOut
          .split(/\r?\n/)
          .map(humanizeCommitSubject)
          .filter((s) => s.length >= 6);
      }
    } catch {
      autoCommitsEn = [];
    }
  }

  const baseHi = Array.isArray(latest.highlights_hi) ? latest.highlights_hi : [];
  const baseEn = Array.isArray(latest.highlights_en) ? latest.highlights_en : [];

  const mergedHi =
    autoCommitsEn.length > 0
      ? [
          `नए कोड सुधार (${autoCommitsEn.length} अपडेट): ${autoCommitsEn.slice(0, 3).join(" • ")}`,
          ...baseHi,
        ].slice(0, 6)
      : baseHi;

  const mergedEn =
    autoCommitsEn.length > 0 ? [...autoCommitsEn, ...baseEn].slice(0, 6) : baseEn;

  const version = String(latest.version || pkg.version || "1.0.0");
  const digestInput = JSON.stringify({
    version,
    date: latest.date,
    commitSha,
    mergedHi,
    mergedEn,
    totalSchemes: catalogMeta?.totalSchemes || packsManifest?.totalSchemes || 0,
    packHash: packsManifest?.lookupSlugs?.hash || "",
  });
  const shortHash = createHash("sha256").update(digestInput, "utf-8").digest("hex").slice(0, 8);
  const buildId = `${version}-${commitSha}-${shortHash}`;

  const manifest = {
    schemaVersion: 1,
    version,
    buildId,
    commit: commitSha,
    date: latest.date || new Date().toISOString().slice(0, 10),
    totalSchemes: catalogMeta?.totalSchemes || packsManifest?.totalSchemes || 519,
    title_hi: latest.title_hi || `नया अपडेट उपलब्ध है — LokSaathi v${version}`,
    title_en: latest.title_en || `New Update Available — LokSaathi v${version}`,
    highlights_hi: mergedHi,
    highlights_en: mergedEn,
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
