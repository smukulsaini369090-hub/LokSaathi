import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

function isAllowedCivicUrl(rawUrl, allowlist) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if ((allowlist.trustedExactHosts || []).includes(host)) return true;
    if ((allowlist.verifiedNonGovHosts || []).includes(host)) return true;
    return (allowlist.trustedSuffixes || []).some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

function collectJsonFiles(baseDir) {
  const root = resolve(baseDir);
  const files = [];
  function walk(dir) {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir).sort()) {
      const fullPath = resolve(dir, entry);
      if (!fullPath.startsWith(root + sep)) continue;
      if (statSync(fullPath).isDirectory()) {
        walk(fullPath);
      } else if (entry.endsWith(".json")) {
        files.push(fullPath);
      }
    }
  }
  walk(root);
  return files;
}

function extractReplacementCodesFromRedirects(redirectsSource) {
  const codes = new Set();
  for (const m of redirectsSource.matchAll(/replacement_codes\s*:\s*\[([^\]]*)\]/g)) {
    for (const strMatch of m[1].matchAll(/["']([^"']+)["']/g)) {
      codes.add(strMatch[1].trim().toUpperCase());
    }
  }
  return Array.from(codes);
}

export function validateSchemesDataset({
  rootDir = process.cwd(),
  schemesDir = join(rootDir, "data/schemes"),
  jurisdictionsPath = join(rootDir, "data/jurisdictions.json"),
  allowlistPath = join(rootDir, "data/domain-allowlist.json"),
  redirectsPath = join(rootDir, "lib/scheme-redirects.ts"),
  enforceRedirectTargets = true,
} = {}) {
  const jurisdictionsData = JSON.parse(readFileSync(jurisdictionsPath, "utf-8"));
  const allowlist = JSON.parse(readFileSync(allowlistPath, "utf-8"));
  const jurMap = new Map((jurisdictionsData.jurisdictions || []).map((j) => [j.id, j]));

  const baseDir = resolve(schemesDir);
  const files = collectJsonFiles(baseDir);
  const errors = [];
  const warnings = [];

  if (files.length === 0) {
    errors.push(`No scheme JSON files found under ${schemesDir}`);
  }

  const seenIds = new Map();
  const seenCodes = new Map();
  const seenNamesEn = new Map();
  const byJurisdiction = {};

  for (const fullPath of files) {
    const rel = relative(baseDir, fullPath).replace(/\\/g, "/");
    let scheme;
    try {
      scheme = JSON.parse(readFileSync(fullPath, "utf-8"));
    } catch (err) {
      errors.push(`${rel}: Invalid JSON (${err instanceof Error ? err.message : String(err)})`);
      continue;
    }

    if (!scheme || typeof scheme !== "object" || Array.isArray(scheme)) {
      errors.push(`${rel}: Scheme root must be a JSON object`);
      continue;
    }

    // 1. Required fields
    const requiredTextChecks = [
      ["id", scheme.id],
      ["scheme_code", scheme.scheme_code],
      ["jurisdiction", scheme.jurisdiction],
      ["category", scheme.category],
      ["name.hi", scheme.name?.hi],
      ["name.en", scheme.name?.en],
      ["benefit.summary_hi", scheme.benefit?.summary_hi],
      ["benefit.summary_en", scheme.benefit?.summary_en],
      ["last_verified", scheme.last_verified],
    ];
    for (const [label, val] of requiredTextChecks) {
      if (typeof val !== "string" || !val.trim()) {
        errors.push(`${rel}: Missing required non-empty field "${label}"`);
      }
    }

    if (!Array.isArray(scheme.documents_required) || scheme.documents_required.length === 0) {
      errors.push(`${rel}: documents_required must be a non-empty array`);
    }

    // 2. Uniqueness (id & scheme_code)
    if (typeof scheme.id === "string" && scheme.id.trim()) {
      const normId = scheme.id.trim().toLowerCase();
      if (seenIds.has(normId)) {
        errors.push(`${rel}: Duplicate id "${scheme.id}" (already defined in ${seenIds.get(normId)})`);
      } else {
        seenIds.set(normId, rel);
      }
    }
    if (typeof scheme.scheme_code === "string" && scheme.scheme_code.trim()) {
      const normCode = scheme.scheme_code.trim().toUpperCase();
      if (seenCodes.has(normCode)) {
        errors.push(
          `${rel}: Duplicate scheme_code "${scheme.scheme_code}" (already defined in ${seenCodes.get(normCode)})`
        );
      } else {
        seenCodes.set(normCode, rel);
      }
    }

    // 3. Jurisdiction & folder/state parity against data/jurisdictions.json
    const jur = scheme.jurisdiction;
    const jurEntry = jurMap.get(jur);
    if (!jurEntry) {
      errors.push(`${rel}: Unknown jurisdiction "${jur}" (not in data/jurisdictions.json)`);
    } else {
      const expectedPrefix =
        jurEntry.kind === "central"
          ? `${jurEntry.folderName}/`
          : `state/${jurEntry.folderName}/`;
      if (!rel.startsWith(expectedPrefix)) {
        errors.push(
          `${rel}: Folder mismatch for jurisdiction "${jur}" (expected under "${expectedPrefix}")`
        );
      }
      if (jurEntry.kind === "central" && scheme.state) {
        errors.push(`${rel}: Central scheme must not set state="${scheme.state}"`);
      }
      if (jurEntry.kind === "state" && scheme.state !== jurEntry.id) {
        errors.push(
          `${rel}: State scheme state="${scheme.state}" does not match jurisdiction="${jurEntry.id}"`
        );
      }
      byJurisdiction[jur] = (byJurisdiction[jur] || 0) + 1;
    }

    // 4. Concrete statutory rule check (>= 1 rule in must_match_all / any / none)
    const rulesCount =
      (Array.isArray(scheme.eligibility?.must_match_all)
        ? scheme.eligibility.must_match_all.length
        : 0) +
      (Array.isArray(scheme.eligibility?.must_match_any)
        ? scheme.eligibility.must_match_any.length
        : 0) +
      (Array.isArray(scheme.eligibility?.must_match_none)
        ? scheme.eligibility.must_match_none.length
        : 0);
    if (rulesCount < 1) {
      errors.push(
        `${rel}: Scheme must declare at least 1 concrete statutory eligibility rule (found 0)`
      );
    }

    // 5. Strict HTTPS + domain-allowlist check
    for (const urlField of ["apply_url", "source_url"]) {
      const rawUrl = scheme[urlField];
      if (!isAllowedCivicUrl(rawUrl, allowlist)) {
        errors.push(
          `${rel}: Disallowed or insecure ${urlField} "${rawUrl}" (must use HTTPS + domain-allowlist.json)`
        );
      }
    }

    // 6. Advisory same-jurisdiction overlap check (warning only)
    const enTitle = typeof scheme.name?.en === "string" ? scheme.name.en.trim().toLowerCase() : "";
    if (enTitle && jur) {
      const titleKey = `${jur}::${enTitle}`;
      if (seenNamesEn.has(titleKey)) {
        warnings.push(
          `${rel}: Duplicate English title "${scheme.name.en}" in "${jur}" (also in ${seenNamesEn.get(titleKey)})`
        );
      } else {
        seenNamesEn.set(titleKey, rel);
      }
    }
  }

  // 7. Redirect replacement code integrity check
  if (enforceRedirectTargets && existsSync(redirectsPath)) {
    const redirectSrc = readFileSync(redirectsPath, "utf-8");
    const replacementCodes = extractReplacementCodesFromRedirects(redirectSrc);
    for (const code of replacementCodes) {
      if (!seenCodes.has(code)) {
        errors.push(
          `lib/scheme-redirects.ts: replacement_code "${code}" does not match any active scheme_code`
        );
      }
    }
  }

  // 8. Canonical document label & holder/qualifier separation audit
  const labelsPath = join(rootDir, "data/document-labels.json");
  if (existsSync(labelsPath)) {
    const labelsData = JSON.parse(readFileSync(labelsPath, "utf-8"));
    const canonical = labelsData.canonical;
    if (
      !canonical ||
      typeof canonical.holders !== "object" ||
      typeof canonical.qualifiers !== "object" ||
      typeof canonical.labels !== "object" ||
      Array.isArray(canonical.labels)
    ) {
      errors.push("data/document-labels.json: missing canonical document grouping metadata");
    } else {
      for (const [k, v] of Object.entries(canonical.labels)) {
        if (typeof v !== "string" || !v.trim()) {
          errors.push(`data/document-labels.json: empty canonical label for "${k}"`);
        }
      }
      if (Object.keys(canonical.labels).length < 20) {
        errors.push(`data/document-labels.json: expected >= 20 canonical labels, got ${Object.keys(canonical.labels).length}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    totalSchemes: files.length,
    byJurisdiction,
    errors,
    warnings,
  };
}

const isCliRun =
  typeof process !== "undefined" &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isCliRun) {
  const result = validateSchemesDataset();
  if (result.warnings.length > 0) {
    console.warn(`Scheme Governance Warnings (${result.warnings.length}):`);
    for (const w of result.warnings) console.warn(`  [WARN] ${w}`);
  }
  if (!result.ok) {
    console.error(`Scheme Governance FAILED with ${result.errors.length} error(s):`);
    for (const e of result.errors) console.error(`  [ERROR] ${e}`);
    process.exit(1);
  }
  console.log(
    `Scheme Governance PASSED: ${result.totalSchemes} schemes valid (${JSON.stringify(result.byJurisdiction)}) | warnings=${result.warnings.length}`
  );
}
