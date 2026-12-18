import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

function buildLabelTranslator(labelsJson) {
  const enMap = labelsJson.enMap || {};
  const extraHiMap = labelsJson.extraHiMap || {};
  const hiMap = Object.fromEntries(
    Object.entries(enMap).map(([hi, en]) => [en.toLowerCase(), hi])
  );

  return function translateLabel(docString, language) {
    const clean = (docString || "").trim();
    if (!clean) return "";

    const isAsciiOrRupee = (text) =>
      Array.from(text).every((ch) => ch.charCodeAt(0) <= 0x7f || ch === "\u20b9");

    if (language === "hi") {
      const lower = clean.toLowerCase();
      if (hiMap[lower]) return hiMap[lower];
      if (extraHiMap[lower]) return extraHiMap[lower];
      if (isAsciiOrRupee(clean)) {
        if (lower.includes("aadhaar")) return `आधार कार्ड (${clean})`;
        if (lower.includes("domicile") || lower.includes("residence"))
          return `निवास प्रमाण पत्र (${clean})`;
        if (lower.includes("income")) return `आय प्रमाण पत्र (${clean})`;
        if (lower.includes("caste") || /\bsc\b|\bst\b|\bobc\b/.test(lower))
          return `जाति प्रमाण पत्र (${clean})`;
        if (lower.includes("bank") || lower.includes("passbook"))
          return `बैंक खाता पासबुक (${clean})`;
        if (lower.includes("udid") || lower.includes("disability"))
          return `यूडीआईडी / दिव्यांगता प्रमाण (${clean})`;
        if (lower.includes("dbocwwb")) return `निर्माण श्रमिक बोर्ड कार्ड (${clean})`;
      }
      return clean;
    }

    if (enMap[clean]) return enMap[clean];

    const norm = clean.toLowerCase();
    if (isAsciiOrRupee(clean)) return clean;
    if (norm.includes("आधार")) return "Aadhaar Card";
    if (norm.includes("आय प्रमाण")) return "Income Certificate";
    if (norm.includes("निवास") || norm.includes("अधिवास"))
      return "Residence / Domicile Certificate";
    if (norm.includes("जाति")) return "Caste Certificate";
    if (norm.includes("बैंक") || norm.includes("पासबुक")) return "Bank Account Passbook";
    if (norm.includes("राशन")) return "Ration Card";
    if (norm.includes("खतौनी") || norm.includes("जमाबंदी") || norm.includes("भूमि"))
      return "Land Ownership Record";
    if (norm.includes("दिव्यांग") || norm.includes("विकलांग"))
      return "Disability Certificate (UDID)";
    if (norm.includes("फोटो")) return "Passport-Size Photograph";
    if (norm.includes("मार्कशीट") || norm.includes("अंकतालिका")) return "Educational Marksheet";
    if (norm.includes("जन्म प्रमाण")) return "Birth Certificate";
    if (norm.includes("मृत्यु प्रमाण")) return "Death Certificate";
    if (norm.includes("विवाह") || norm.includes("शादी")) return "Marriage Proof / Certificate";
    if (norm.includes("पैन")) return "PAN Card";
    if (norm.includes("मोबाइल")) return "Mobile Number";
    return clean;
  };
}

function jurisdictionSortKey(scheme) {
  const code = scheme.scheme_code || scheme.id;
  return `${scheme.jurisdiction || scheme.state || "central"}:${code}`;
}

function shortHash(content) {
  return createHash("sha256").update(content, "utf8").digest("hex").slice(0, 8);
}

function trimAntiDalalForClient(antiDalal) {
  if (!antiDalal || typeof antiDalal !== "object") return undefined;
  const out = {};
  if (typeof antiDalal.official_fee_inr === "number") {
    out.official_fee_inr = antiDalal.official_fee_inr;
  }
  if (
    typeof antiDalal.official_fee === "string" &&
    antiDalal.official_fee.trim() &&
    !antiDalal.official_fee.startsWith("₹0 (Official government portal application is free")
  ) {
    out.official_fee = antiDalal.official_fee;
  }
  const keepKeys = [
    "fee_label_hi",
    "fee_label_en",
    "helpline",
    "max_csc_fee_inr",
    "csc_fee_note_hi",
    "csc_fee_note_en",
    "timeline_hi",
    "timeline_en",
    "receipt_rule_hi",
    "receipt_rule_en",
    "center_name_hi",
    "center_name_en",
    "center_search_query",
  ];
  for (const key of keepKeys) {
    if (antiDalal[key] !== undefined && antiDalal[key] !== null && antiDalal[key] !== "") {
      out[key] = antiDalal[key];
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function toClientScheme(scheme, translateLabel) {
  const docs = Array.isArray(scheme.documents_required) ? scheme.documents_required : [];
  const compact = {
    id: scheme.id,
    scheme_code: scheme.scheme_code,
    jurisdiction: scheme.jurisdiction || scheme.state || "central",
    ...(scheme.state ? { state: scheme.state } : {}),
    category: scheme.category,
    ...(scheme.scale ? { scale: scheme.scale } : {}),
    ...(scheme.department ? { department: scheme.department } : {}),
    name: scheme.name,
    benefit: scheme.benefit,
    ...(scheme.eligibility ? { eligibility: scheme.eligibility } : {}),
    ...(scheme.eligibility_criteria ? { eligibility_criteria: scheme.eligibility_criteria } : {}),
    documents_required: docs,
    localized_docs: {
      hi: docs.map((d) => translateLabel(d, "hi")),
      en: docs.map((d) => translateLabel(d, "en")),
    },
    ...(scheme.application_steps?.facilitation_center
      ? {
          application_steps: {
            facilitation_center: scheme.application_steps.facilitation_center,
          },
        }
      : {}),
    ...(scheme.apply_url ? { apply_url: scheme.apply_url } : {}),
    ...(scheme.source_url ? { source_url: scheme.source_url } : {}),
    ...(scheme.deadline ? { deadline: scheme.deadline } : {}),
    last_verified: scheme.last_verified,
    ...(scheme.verification_status ? { verification_status: scheme.verification_status } : {}),
    ...(scheme.confidence ? { confidence: scheme.confidence } : {}),
    ...(scheme.verification_note ? { verification_note: scheme.verification_note } : {}),
  };
  const minimalAntiDalal = trimAntiDalalForClient(scheme.anti_dalal);
  if (minimalAntiDalal) {
    compact.anti_dalal = minimalAntiDalal;
  }
  return compact;
}

export function loadSchemesRawFromDisk(schemesDir) {
  const baseDir = resolve(schemesDir);
  const seenIds = new Set();
  const seenCodes = new Set();
  const schemes = [];

  function walk(dir) {
    if (!existsSync(dir)) return;
    const entries = readdirSync(dir).sort();
    for (const entry of entries) {
      const fullPath = resolve(dir, entry);
      if (!fullPath.startsWith(baseDir + sep)) continue;
      if (statSync(fullPath).isDirectory()) {
        walk(fullPath);
      } else if (entry.endsWith(".json")) {
        const parsed = JSON.parse(readFileSync(fullPath, "utf-8"));
        if (!parsed?.id) continue;
        const normId = parsed.id.toLowerCase();
        const normCode = parsed.scheme_code?.toLowerCase();
        if (seenIds.has(normId)) continue;
        if (normCode && seenCodes.has(normCode)) continue;
        seenIds.add(normId);
        if (normCode) seenCodes.add(normCode);
        schemes.push(parsed);
      }
    }
  }

  walk(baseDir);
  schemes.sort((a, b) => jurisdictionSortKey(a).localeCompare(jurisdictionSortKey(b)));
  return schemes;
}

export function buildSchemePacks({
  rootDir = process.cwd(),
  schemesDir = join(rootDir, "data/schemes"),
  jurisdictionsPath = join(rootDir, "data/jurisdictions.json"),
  labelsPath = join(rootDir, "data/document-labels.json"),
  outServerDir = join(rootDir, "data/packs"),
  outClientDir = join(rootDir, "public/packs"),
  quiet = false,
} = {}) {
  const jurisdictionsData = JSON.parse(readFileSync(jurisdictionsPath, "utf-8"));
  const labelsData = JSON.parse(readFileSync(labelsPath, "utf-8"));
  const translateLabel = buildLabelTranslator(labelsData);

  const schemes = loadSchemesRawFromDisk(schemesDir);
  const byJurisdiction = {};
  for (const j of jurisdictionsData.jurisdictions || []) {
    byJurisdiction[j.id] = [];
  }

  let verifyLatestCount = 0;
  const slugToTarget = {};

  for (const scheme of schemes) {
    const jur = scheme.jurisdiction || scheme.state || "central";
    if (!byJurisdiction[jur]) byJurisdiction[jur] = [];
    byJurisdiction[jur].push(scheme);

    if (
      scheme.verification_status === "verify_latest_notification" ||
      scheme.confidence === "needs-verification"
    ) {
      verifyLatestCount++;
    }

    const target = {
      id: scheme.id,
      scheme_code: scheme.scheme_code || "",
      jurisdiction: jur,
    };
    slugToTarget[scheme.id.toLowerCase()] = target;
    if (scheme.scheme_code) {
      slugToTarget[scheme.scheme_code.toLowerCase()] = target;
    }
  }

  // Ensure output dirs exist & clean old public hashed packs cleanly
  mkdirSync(outServerDir, { recursive: true });
  if (existsSync(outClientDir)) {
    for (const file of readdirSync(outClientDir)) {
      if (file.endsWith(".json")) {
        rmSync(join(outClientDir, file), { force: true });
      }
    }
  }
  mkdirSync(outClientDir, { recursive: true });

  // 1. Write Server Packs (full scheme records + fast index)
  const jurisdictionCounts = {};
  for (const [jur, list] of Object.entries(byJurisdiction)) {
    jurisdictionCounts[jur] = list.length;
    writeFileSync(join(outServerDir, `${jur}.json`), JSON.stringify(list), "utf-8");
  }

  const serverIndex = {
    version: 1,
    total: schemes.length,
    byJurisdiction: jurisdictionCounts,
    verifyLatestCount,
    slugToTarget,
    sitemapEntries: schemes.map((s) => ({
      id: s.id,
      ...(s.last_verified ? { last_verified: s.last_verified } : {}),
    })),
  };
  writeFileSync(join(outServerDir, "server-index.json"), JSON.stringify(serverIndex), "utf-8");

  // 2. Write Ultra-Slim Lookup Slugs Pack
  const lookupSlugs = schemes.map((s) => ({
    id: s.id,
    c: s.scheme_code || "",
    j: s.jurisdiction || s.state || "central",
  }));
  const lookupJson = JSON.stringify(lookupSlugs);
  const lookupHash = shortHash(lookupJson);
  const lookupFile = `lookup-slugs.${lookupHash}.json`;
  writeFileSync(join(outClientDir, lookupFile), lookupJson, "utf-8");
  const lookupRawBytes = Buffer.byteLength(lookupJson, "utf-8");
  const lookupGzipBytes = gzipSync(lookupJson).length;

  // 3. Write Slim Hashed Client Packs
  /** @type {Record<string, { file: string; count: number; hash: string; rawBytes: number; gzipBytes: number }>} */
  const clientPacksMeta = {};
  for (const [jur, list] of Object.entries(byJurisdiction)) {
    const slimList = list.map((s) => toClientScheme(s, translateLabel));
    const json = JSON.stringify(slimList);
    const hash = shortHash(json);
    const file = `${jur}.${hash}.json`;
    writeFileSync(join(outClientDir, file), json, "utf-8");
    clientPacksMeta[jur] = {
      file,
      count: slimList.length,
      hash,
      rawBytes: Buffer.byteLength(json, "utf-8"),
      gzipBytes: gzipSync(json).length,
    };
  }

  const manifest = {
    version: 1,
    totalSchemes: schemes.length,
    lookupSlugs: {
      file: lookupFile,
      hash: lookupHash,
      count: lookupSlugs.length,
      rawBytes: lookupRawBytes,
      gzipBytes: lookupGzipBytes,
    },
    packs: clientPacksMeta,
  };
  writeFileSync(
    join(outClientDir, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    "utf-8"
  );

  // 4. Emit compact build-time catalog metadata (~250 B) for zero-hardcode UI/legal copy
  const stateCount = (jurisdictionsData.jurisdictions || []).filter(
    (j) => j.kind === "state"
  ).length;
  const catalogMeta = {
    version: 1,
    totalSchemes: schemes.length,
    stateCount,
    byJurisdiction: jurisdictionCounts,
  };
  writeFileSync(
    join(rootDir, "data/catalog-meta.json"),
    JSON.stringify(catalogMeta, null, 2) + "\n",
    "utf-8"
  );

  if (!quiet) {
    console.log(`Built scheme packs for ${schemes.length} schemes:`);
    for (const [jur, info] of Object.entries(clientPacksMeta)) {
      console.log(
        `  - ${jur}: ${info.file} (${info.count} schemes | raw=${info.rawBytes} B | gzip=${info.gzipBytes} B)`
      );
    }
    console.log(
      `  - lookup-slugs: ${lookupFile} (${lookupSlugs.length} entries | raw=${lookupRawBytes} B | gzip=${lookupGzipBytes} B)`
    );
  }

  return manifest;
}

const isCliRun =
  typeof process !== "undefined" &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isCliRun) {
  buildSchemePacks();
}
