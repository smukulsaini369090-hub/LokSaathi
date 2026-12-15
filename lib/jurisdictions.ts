import rawRegistry from "@/data/jurisdictions.json";

export interface LocalizedText {
  hi: string;
  en: string;
}

export interface AntiDalalDefaultsEntry {
  centerName: LocalizedText;
  mapsQuery: string;
  helpline: string;
  timeline: LocalizedText;
  cscFeeNote: LocalizedText;
}

export interface TtsAbbreviationEntry {
  token: string;
  expansion: string;
}

export interface JurisdictionEntry {
  id: string;
  kind: "state" | "central";
  codePrefix: string;
  folderName: string;
  intakeMatchOrder?: number;
  intakeChipOrder?: number;
  display: LocalizedText;
  chip?: LocalizedText;
  promptChipSample?: LocalizedText;
  keywords?: string[];
  wholeWordTokens?: string[];
  ttsAbbreviationHi?: TtsAbbreviationEntry | null;
  antiDalal: AntiDalalDefaultsEntry;
}

export interface NcrSubRegionEntry {
  id: string;
  state: string;
  chip: LocalizedText;
  concreteTokens: string[];
  concreteWholeWords: string[];
}

interface JurisdictionRegistryData {
  version: number;
  jurisdictions: JurisdictionEntry[];
  promptSampleChipOrderHi: string[];
  promptSampleChipOrderEn: string[];
  otherFallback: {
    id: string;
    display: LocalizedText;
    chip: LocalizedText;
    keywords: string[];
    wholeWordTokens: string[];
  };
  ncrAmbiguousTriggers: string[];
  ncrSubRegions: NcrSubRegionEntry[];
  extraTtsAbbreviationsHi: TtsAbbreviationEntry[];
}

const REGISTRY = rawRegistry as JurisdictionRegistryData;

export const JURISDICTIONS: readonly JurisdictionEntry[] = REGISTRY.jurisdictions;
export const STATE_JURISDICTIONS: readonly JurisdictionEntry[] = REGISTRY.jurisdictions.filter(
  (j) => j.kind === "state"
);
export const ALL_JURISDICTION_IDS: readonly string[] = JURISDICTIONS.map((j) => j.id);
export const STATE_JURISDICTION_IDS: readonly string[] = STATE_JURISDICTIONS.map((j) => j.id);
export const USER_STATE_IDS: readonly string[] = [
  ...STATE_JURISDICTION_IDS,
  REGISTRY.otherFallback.id,
];
export const NCR_SUB_REGIONS: readonly NcrSubRegionEntry[] = REGISTRY.ncrSubRegions;
export const NCR_SUB_REGION_IDS: readonly string[] = NCR_SUB_REGIONS.map((r) => r.id);

const JURISDICTION_MAP = new Map<string, JurisdictionEntry>(
  JURISDICTIONS.map((j) => [j.id, j])
);
const USER_STATE_SET = new Set<string>(USER_STATE_IDS);
const NCR_SUB_REGION_SET = new Set<string>(NCR_SUB_REGION_IDS);

export function isValidSchemeJurisdiction(value: unknown): boolean {
  return typeof value === "string" && JURISDICTION_MAP.has(value);
}

export function isValidUserState(value: unknown): boolean {
  return typeof value === "string" && USER_STATE_SET.has(value);
}

export function isValidNcrSubRegion(value: unknown): boolean {
  return typeof value === "string" && NCR_SUB_REGION_SET.has(value);
}

export function getJurisdictionById(id?: string | null): JurisdictionEntry | undefined {
  if (!id) return undefined;
  return JURISDICTION_MAP.get(id.toLowerCase());
}

export function getJurisdictionDisplayName(
  id: string | undefined | null,
  lang: "hi" | "en" = "hi"
): string {
  if (!id) return "";
  const lower = id.toLowerCase();
  if (lower === REGISTRY.otherFallback.id) {
    return REGISTRY.otherFallback.display[lang];
  }
  const entry = JURISDICTION_MAP.get(lower);
  if (entry) return entry.display[lang];
  return id.toUpperCase();
}

export function getAntiDalalDefaults(state?: string | null): AntiDalalDefaultsEntry {
  const key = state ? state.toLowerCase() : "central";
  return JURISDICTION_MAP.get(key)?.antiDalal ?? JURISDICTION_MAP.get("central")!.antiDalal;
}

export function getStateChips(lang: "hi" | "en" = "hi"): string[] {
  const orderedStates = [...STATE_JURISDICTIONS].sort(
    (a, b) => (a.intakeChipOrder ?? 999) - (b.intakeChipOrder ?? 999)
  );
  return [
    ...orderedStates.map((s) => s.chip?.[lang] ?? s.display[lang]),
    REGISTRY.otherFallback.chip[lang],
  ];
}

export function getNcrChips(lang: "hi" | "en" = "hi"): string[] {
  return NCR_SUB_REGIONS.map((region) => region.chip[lang]);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesTokenList(
  lowerText: string,
  keywords: readonly string[] = [],
  wholeWordTokens: readonly string[] = []
): boolean {
  for (const kw of keywords) {
    if (kw && lowerText.includes(kw.toLowerCase())) {
      return true;
    }
  }
  for (const token of wholeWordTokens) {
    if (token) {
      const re = new RegExp(`\\b${escapeRegExp(token.toLowerCase())}\\b`, "i");
      if (re.test(lowerText)) return true;
    }
  }
  return false;
}

export function isDelhiNCRAmbiguousFromRegistry(text: string): boolean {
  const lower = (text || "").toLowerCase();
  const mentionsNcr = REGISTRY.ncrAmbiguousTriggers.some((trigger) => {
    if (/^[a-z0-9]+$/i.test(trigger)) {
      return new RegExp(`\\b${escapeRegExp(trigger)}\\b`, "i").test(lower);
    }
    return lower.includes(trigger.toLowerCase());
  });
  if (!mentionsNcr) return false;

  const hasConcreteState = NCR_SUB_REGIONS.some((region) =>
    matchesTokenList(lower, region.concreteTokens, region.concreteWholeWords)
  );
  return !hasConcreteState;
}

export function detectStateFromText(rawText: string): string | undefined {
  const raw = (rawText || "").trim();
  if (!raw || isDelhiNCRAmbiguousFromRegistry(raw)) {
    return undefined;
  }
  const lower = raw.toLowerCase();
  const orderedForMatch = [...STATE_JURISDICTIONS].sort(
    (a, b) => (a.intakeMatchOrder ?? 999) - (b.intakeMatchOrder ?? 999)
  );
  for (const entry of orderedForMatch) {
    if (matchesTokenList(lower, entry.keywords, entry.wholeWordTokens)) {
      return entry.id;
    }
  }
  if (
    matchesTokenList(
      lower,
      REGISTRY.otherFallback.keywords,
      REGISTRY.otherFallback.wholeWordTokens
    )
  ) {
    return REGISTRY.otherFallback.id;
  }
  return undefined;
}

export function expandTtsAbbreviationsHi(text: string): string {
  let out = text;
  const rules: TtsAbbreviationEntry[] = [];
  for (const entry of JURISDICTIONS) {
    if (entry.ttsAbbreviationHi?.token && entry.ttsAbbreviationHi?.expansion) {
      rules.push(entry.ttsAbbreviationHi);
    }
  }
  for (const extra of REGISTRY.extraTtsAbbreviationsHi) {
    rules.push(extra);
  }
  for (const rule of rules) {
    const re = new RegExp(`\\b${escapeRegExp(rule.token)}\\b`, "g");
    out = out.replace(re, rule.expansion);
  }
  return out;
}

export function interpolateSchemeSystemPrompt(template: string): string {
  const allowedStatesText = USER_STATE_IDS.map((s) => `"${s}"`).join(" | ");
  const sampleChipsHi = JSON.stringify(
    REGISTRY.promptSampleChipOrderHi.map(
      (id) => JURISDICTION_MAP.get(id)?.promptChipSample?.hi ?? id
    )
  );
  const sampleChipsEn = JSON.stringify(
    REGISTRY.promptSampleChipOrderEn.map(
      (id) => JURISDICTION_MAP.get(id)?.promptChipSample?.en ?? id
    )
  );
  const ncrDisambigChipsHi = JSON.stringify(getNcrChips("hi"));

  return template
    .replaceAll("{{ALLOWED_USER_STATES}}", allowedStatesText)
    .replaceAll("{{SAMPLE_STATE_CHIPS_HI}}", sampleChipsHi)
    .replaceAll("{{SAMPLE_STATE_CHIPS_EN}}", sampleChipsEn)
    .replaceAll("{{NCR_DISAMBIG_CHIPS_HI}}", ncrDisambigChipsHi);
}
