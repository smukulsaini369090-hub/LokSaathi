/**
 * Adaptive Smart Discovery & Information-Gain Questioner (lib/adaptive-questioner.ts).
 *
 * Upgrades LokSaathi from generic demographic dumping to intelligent scheme narrowing:
 *   1. Categorizes all candidate schemes live against CitizenProfile into 3 tiers:
 *      - readyToVerify (all core + deep rules passed or minimal doc checks)
 *      - needsDeepCheck (potentially eligible; displays exact "X checks remaining")
 *      - notEligibleWithBlockers (collapsed section explaining why disqualified)
 *   2. Computes real information gain over the remaining candidate pool to select the
 *      highest-impact discriminating follow-up question (landholding, income tax, govt job,
 *      ration card / BPL, residency years, marital status, Aadhaar DBT).
 */

import type { Scheme } from "@/lib/scheme-types";
import {
  matchSchemes,
  evaluateSingleRule,
  type SchemeMatch,
} from "@/lib/scheme-matcher";
import {
  extractDeepVerifiableCriteria,
  auditSchemeDeeply,
  type DeepCriterionSpec,
} from "@/lib/scheme-verifier";
import { isFieldKnownInProfile, type CitizenProfile } from "@/lib/citizen-profile-shared";

export interface TieredMatchItem {
  match: SchemeMatch;
  remainingChecksCount: number;
  nextMissingHint_hi?: string;
  nextMissingHint_en?: string;
}

export interface NotEligibleBlockerItem {
  scheme: Scheme;
  blockerReason_hi: string;
  blockerReason_en: string;
  gapType: "hard_disqualifier" | "fixable_gap";
}

export interface TieredSchemeResults {
  readyToVerify: TieredMatchItem[];
  needsDeepCheck: TieredMatchItem[];
  notEligibleWithBlockers: NotEligibleBlockerItem[];
  totals: {
    totalEvaluated: number;
    readyToVerifyCount: number;
    needsDeepCheckCount: number;
    notEligibleCount: number;
  };
}

export interface AdaptiveNextQuestion {
  field: string;
  question_hi: string;
  question_en: string;
  chips_hi: string[];
  chips_en: string[];
  infoGainScore: number;
  candidateCount: number;
  splittingSchemesCount: number;
}

/**
 * Counts how many deep verification conditions remain unverified for a given scheme.
 */
export function getRemainingChecksCountForScheme(
  scheme: Scheme,
  profile: CitizenProfile
): number {
  const criteria = extractDeepVerifiableCriteria(scheme);
  let remaining = 0;
  for (const c of criteria) {
    if (c.field && isFieldKnownInProfile(profile, c.field, scheme.id)) continue;
    if (c.storageKey && isFieldKnownInProfile(profile, c.storageKey, scheme.id)) continue;
    remaining++;
  }
  return remaining;
}

/**
 * Splits a scheme catalog dynamically against CitizenProfile into:
 * Ready-to-Verify, Needs Deep Check (with remaining check count), and Not Eligible (with exact 1-line reason).
 */
export function categorizeSchemesIntoTiers(
  profile: CitizenProfile | null | undefined,
  allSchemes: Scheme[]
): TieredSchemeResults {
  const safeProfile: CitizenProfile = profile && typeof profile === "object" ? profile : {};
  const matches = matchSchemes(safeProfile, allSchemes);
  const matchedIds = new Set(matches.map((m) => m.scheme.id));

  const readyToVerify: TieredMatchItem[] = [];
  const needsDeepCheck: TieredMatchItem[] = [];
  const notEligibleWithBlockers: NotEligibleBlockerItem[] = [];

  for (const match of matches) {
    const criteria = extractDeepVerifiableCriteria(match.scheme);
    const missingDeep: DeepCriterionSpec[] = [];
    for (const c of criteria) {
      if (c.field && isFieldKnownInProfile(safeProfile, c.field, match.scheme.id)) continue;
      if (c.storageKey && isFieldKnownInProfile(safeProfile, c.storageKey, match.scheme.id)) continue;
      missingDeep.push(c);
    }

    // Separate hard eligibility checks vs minor doc/DBT checks for Ready tier
    const nonDocMissing = missingDeep.filter((c) => c.kind !== "document_prereq");
    if (match.missing_fields.length === 0 && nonDocMissing.length === 0) {
      readyToVerify.push({
        match,
        remainingChecksCount: missingDeep.length,
        nextMissingHint_hi: missingDeep[0]?.title_hi,
        nextMissingHint_en: missingDeep[0]?.title_en,
      });
    } else {
      needsDeepCheck.push({
        match,
        remainingChecksCount: Math.max(missingDeep.length, match.missing_fields.length),
        nextMissingHint_hi: missingDeep[0]?.title_hi,
        nextMissingHint_en: missingDeep[0]?.title_en,
      });
    }
  }

  for (const scheme of allSchemes) {
    if (!scheme?.id || matchedIds.has(scheme.id)) continue;

    // Fast blocker diagnosis without full matching cascade overhead
    let blocker_hi = "";
    let blocker_en = "";
    let gapType: "hard_disqualifier" | "fixable_gap" = "hard_disqualifier";

    if (scheme.state && safeProfile.state && safeProfile.state !== scheme.state) {
      const stLabels: Record<string, { hi: string; en: string }> = {
        delhi: { hi: "दिल्ली", en: "Delhi" },
        haryana: { hi: "हरियाणा", en: "Haryana" },
        up: { hi: "उत्तर प्रदेश", en: "Uttar Pradesh" },
        punjab: { hi: "पंजाब", en: "Punjab" },
      };
      const st = stLabels[scheme.state] || { hi: scheme.state, en: scheme.state };
      blocker_hi = `केवल ${st.hi} राज्य के निवासियों के लिए`;
      blocker_en = `Restricted to ${st.en} residents`;
    } else {
      const mustAll = scheme.eligibility?.must_match_all || [];
      const mustNone = scheme.eligibility?.must_match_none || [];
      const failedAll = mustAll.find((r) => evaluateSingleRule(r, safeProfile) === "fail");
      const failedNone = mustNone.find((r) => evaluateSingleRule(r, safeProfile) === "pass");

      if (failedAll || failedNone) {
        const audit = auditSchemeDeeply(scheme, safeProfile, [], "hi");
        const firstFail = audit.failedCriteria[0];
        if (firstFail) {
          blocker_hi = firstFail.title_hi;
          blocker_en = firstFail.title_en;
          gapType = firstFail.gapType || "hard_disqualifier";
        }
      }
      if (!blocker_hi) {
        blocker_hi = "विशिष्ट श्रेणी/आवश्यकता नियम लागू नहीं होता";
        blocker_en = "Specific category or prerequisite requirement not met";
      }
    }

    notEligibleWithBlockers.push({
      scheme,
      blockerReason_hi: blocker_hi,
      blockerReason_en: blocker_en,
      gapType,
    });
  }

  return {
    readyToVerify,
    needsDeepCheck,
    notEligibleWithBlockers,
    totals: {
      totalEvaluated: allSchemes.length,
      readyToVerifyCount: readyToVerify.length,
      needsDeepCheckCount: needsDeepCheck.length,
      notEligibleCount: notEligibleWithBlockers.length,
    },
  };
}

/**
 * Selects the highest information-gain discriminating question across remaining candidate schemes
 * so general discovery narrows intelligently instead of blindly iterating fixed prompts.
 */
export function selectAdaptiveNextQuestion(
  profile: CitizenProfile | null | undefined,
  allSchemes: Scheme[],
  language: "hi" | "en" = "hi",
  excludeFields: string[] = []
): AdaptiveNextQuestion | null {
  const safeProfile: CitizenProfile = profile && typeof profile === "object" ? profile : {};
  const excluded = new Set(excludeFields);

  const candidates = matchSchemes(safeProfile, allSchemes).map((m) => m.scheme);
  if (candidates.length === 0) return null;

  const fieldStats = new Map<
    string,
    { count: number; sampleSpec: DeepCriterionSpec }
  >();

  for (const scheme of candidates) {
    const criteria = extractDeepVerifiableCriteria(scheme);
    const seenInScheme = new Set<string>();

    for (const c of criteria) {
      const targetKey = c.field || c.storageKey;
      if (!targetKey || excluded.has(targetKey) || seenInScheme.has(targetKey)) continue;
      if (isFieldKnownInProfile(safeProfile, targetKey, scheme.id)) continue;

      seenInScheme.add(targetKey);
      const prev = fieldStats.get(targetKey);
      if (prev) {
        prev.count += 1;
      } else {
        fieldStats.set(targetKey, { count: 1, sampleSpec: c });
      }
    }
  }

  if (fieldStats.size === 0) return null;

  // Compute information gain proxy: fields that split closer to 50% of candidates OR unlock hard exclusions score highest
  const total = candidates.length;
  let bestKey: string | null = null;
  let bestScore = -1;
  let bestStat: { count: number; sampleSpec: DeepCriterionSpec } | null = null;

  for (const [key, stat] of fieldStats.entries()) {
    const p = stat.count / total;
    // Shannon-like split utility weighted slightly toward hard-disqualifier / core discriminators
    const splitUtility = 4 * p * (1 - p); // 1.0 when 50/50 split, positive whenever 0 < p < 1
    const prevalenceBoost = p >= 0.15 ? 0.35 : 0.05;
    const domainPriorityBonus =
      key === "land_owned_acres" && safeProfile.occupation?.includes("farmer")
        ? 0.45
        : key === "residencyYears" && safeProfile.state === "delhi"
        ? 0.25
        : stat.sampleSpec.gapType === "hard_disqualifier"
        ? 0.2
        : 0.05;

    const score = splitUtility + prevalenceBoost + domainPriorityBonus;
    if (score > bestScore) {
      bestScore = score;
      bestKey = key;
      bestStat = stat;
    }
  }

  if (!bestKey || !bestStat) return null;

  return {
    field: bestKey,
    question_hi:
      bestStat.sampleSpec.question_hi ||
      (language === "hi" ? "कृपया यह विवरण चुनें:" : "Please select this detail:"),
    question_en: bestStat.sampleSpec.question_en,
    chips_hi: bestStat.sampleSpec.chips_hi,
    chips_en: bestStat.sampleSpec.chips_en,
    infoGainScore: Math.round(bestScore * 100) / 100,
    candidateCount: total,
    splittingSchemesCount: bestStat.count,
  };
}
