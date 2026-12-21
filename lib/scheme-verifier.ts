/**
 * Institutional-Grade Deep Scheme Verification Engine (lib/scheme-verifier.ts).
 *
 * Audits any curated LokSaathi scheme (all 519 Delhi/Haryana/UP/Punjab/Central schemes
 * + 31 discontinued/fake redirect rules) criterion-by-criterion against the citizen's
 * live profile:
 *   - Extracts structured + verified prose rules (exclusions, domicile/residency, ration card,
 *     taxpayer, govt employee in family, 4-wheeler, marital status, Aadhaar DBT, school/marks,
 *     non-overlapping benefit, mandatory docs) with ZERO hallucinated cutoffs.
 *   - Diagnoses exact "Gadbad" hard disqualifiers with immediate short-circuit & eligible
 *     alternative recovery across the 519-scheme catalog.
 *   - Distinguishes Hard Disqualifiers vs Fixable Document/DBT Gaps.
 */

import type { Scheme, EligibilityRule } from "@/lib/scheme-types";
import {
  evaluateSingleRule,
  matchSchemes,
  type UserProfile,
  type SchemeMatch,
  type RationCardType,
} from "@/lib/scheme-matcher";
import { detectSchemeRedirect, type SchemeRedirectEntry } from "@/lib/scheme-redirects";
import { stripVerificationTags } from "@/lib/eligibility-core";
import { inferDocumentMeta } from "@/lib/doc-meta";
import { getDocChecklistMap, isDocumentSatisfied } from "@/lib/doc-checklist";
import type { CitizenProfile } from "@/lib/citizen-profile-shared";

function translateDocLabelLightweight(doc: string, language: "hi" | "en"): string {
  const clean = (doc || "").trim();
  if (!clean) return "";
  if (language === "en") return clean;
  const lower = clean.toLowerCase();
  const hasNonAscii = Array.from(clean).some((ch) => ch.charCodeAt(0) > 0x7f);
  if (hasNonAscii && !lower.includes("aadhaar")) return clean;
  if (lower.includes("aadhaar") || lower.includes("aadhar")) return "आधार कार्ड";
  if (lower.includes("domicile") || lower.includes("residence")) return "निवास प्रमाण पत्र";
  if (lower.includes("income")) return "आय प्रमाण पत्र";
  if (lower.includes("caste") || /\bsc\b|\bst\b|\bobc\b/.test(lower)) return "जाति प्रमाण पत्र";
  if (lower.includes("bank") || lower.includes("passbook")) return "बैंक पासबुक (आधार लिंक / DBT)";
  if (lower.includes("ration")) return "राशन कार्ड";
  if (lower.includes("udid") || lower.includes("disability")) return "यूडीआईडी / दिव्यांगता प्रमाण पत्र";
  if (lower.includes("pan card") || lower === "pan") return "पैन कार्ड";
  if (lower.includes("photo")) return "पासपोर्ट साइज फोटो";
  if (lower.includes("birth")) return "जन्म प्रमाण पत्र";
  if (lower.includes("death")) return "मृत्यु प्रमाण पत्र";
  return clean;
}

export type DeepAuditStatus =
  | "VERIFIED_ELIGIBLE"
  | "BLOCKED_DISQUALIFIED"
  | "FIXABLE_GAP"
  | "NEEDS_VERIFICATION"
  | "REDIRECT_WARNING";

export type CriterionGapType = "hard_disqualifier" | "fixable_gap";

export interface DeepCriterionSpec {
  id: string;
  kind: "rule" | "exclusion" | "residency" | "document_prereq" | "scheme_condition";
  field?: string;
  storageKey?: string;
  rule?: EligibilityRule;
  gapType: CriterionGapType;
  priority: number;
  positiveAnswerMeansEligible?: boolean;
  explicitThresholdNumber?: number;
  title_hi: string;
  title_en: string;
  question_hi: string;
  question_en: string;
  chips_hi: string[];
  chips_en: string[];
  remediation_hi: string;
  remediation_en: string;
}

export interface EvaluatedDeepCriterion {
  id: string;
  field?: string;
  storageKey?: string;
  title_hi: string;
  title_en: string;
  passed: boolean;
  gapType?: CriterionGapType;
  userValue_hi: string;
  userValue_en: string;
  remediation_hi?: string;
  remediation_en?: string;
}

export interface DocumentGapGuidePreview {
  id?: string;
  steps?: {
    hi: string[];
    en: string[];
  };
}

export interface DocumentGapItem {
  documentName: string;
  displayName_hi: string;
  displayName_en: string;
  reason_hi: string;
  reason_en: string;
  guide?: DocumentGapGuidePreview;
}

export interface DeepAuditResult {
  schemeId: string;
  schemeCode?: string;
  schemeName: { hi: string; en: string };
  status: DeepAuditStatus;
  shouldShortCircuit: boolean;
  totalChecks: number;
  completedChecks: number;
  passedCriteria: EvaluatedDeepCriterion[];
  failedCriteria: EvaluatedDeepCriterion[];
  missingCriteria: DeepCriterionSpec[];
  documentGaps: DocumentGapItem[];
  nextCriterion: DeepCriterionSpec | null;
  verifiedKnownSummary_hi: string;
  verifiedKnownSummary_en: string;
  headline_hi: string;
  headline_en: string;
  gadbadSummary_hi: string;
  gadbadSummary_en: string;
  unverifiedNotice?: { hi: string; en: string };
  redirectEntry?: SchemeRedirectEntry | null;
  alternativeSchemes: SchemeMatch[];
  officialApplyUrl: string;
  sourceUrl: string;
}

const STATE_DISPLAY: Record<string, { hi: string; en: string }> = {
  delhi: { hi: "दिल्ली (NCT)", en: "Delhi (NCT)" },
  haryana: { hi: "हरियाणा", en: "Haryana" },
  up: { hi: "उत्तर प्रदेश", en: "Uttar Pradesh" },
  punjab: { hi: "पंजाब", en: "Punjab" },
  other: { hi: "अन्य राज्य / केंद्र", en: "Other State / Central" },
};

const OCC_DISPLAY: Record<string, { hi: string; en: string }> = {
  farmer: { hi: "किसान", en: "Farmer" },
  student: { hi: "छात्र / विद्यार्थी", en: "Student" },
  laborer: { hi: "श्रमिक / मज़दूर", en: "Worker / Labourer" },
  worker: { hi: "कामगार", en: "Worker" },
  construction_worker: { hi: "निर्माण श्रमिक", en: "Construction Worker" },
  street_vendor: { hi: "रेहड़ी-पटरी विक्रेता", en: "Street Vendor" },
  vendor: { hi: "रेहड़ी-पटरी विक्रेता", en: "Street Vendor" },
  business: { hi: "छोटा व्यापारी", en: "Small Business Owner" },
  self_employed: { hi: "स्वरोज़गार", en: "Self-Employed" },
  homemaker: { hi: "गृहिणी", en: "Homemaker" },
  senior_citizen: { hi: "वरिष्ठ नागरिक", en: "Senior Citizen" },
  unemployed: { hi: "बेरोज़गार / रोजगार तलाश", en: "Job Seeker" },
  artisan: { hi: "कारीगर / हस्तशिल्प", en: "Artisan" },
  researcher: { hi: "शोधार्थी", en: "Research Scholar" },
};

const FIELD_METADATA: Record<
  string,
  {
    q_hi: string;
    q_en: string;
    chips_hi: string[];
    chips_en: string[];
    gapType: CriterionGapType;
    priority: number;
  }
> = {
  state: {
    q_hi: "आप किस राज्य में स्थायी रूप से निवास करते हैं?",
    q_en: "Which state do you permanently reside in?",
    chips_hi: ["🏛️ दिल्ली (NCT)", "🏛️ उत्तर प्रदेश (UP)", "🌾 हरियाणा (HR)", "🌾 पंजाब (PB)", "🇮🇳 अन्य राज्य"],
    chips_en: ["🏛️ Delhi (NCT)", "🏛️ Uttar Pradesh (UP)", "🌾 Haryana (HR)", "🌾 Punjab (PB)", "🇮🇳 Other State"],
    gapType: "hard_disqualifier",
    priority: 100,
  },
  is_income_tax_payer: {
    q_hi: "क्या आप या आपके परिवार में कोई आयकर (Income Tax) भरता है?",
    q_en: "Do you or any eligible family member pay Income Tax?",
    chips_hi: ["नहीं, आयकर नहीं भरते", "हाँ, आयकर दाता हैं"],
    chips_en: ["No, do not pay Income Tax", "Yes, pay Income Tax"],
    gapType: "hard_disqualifier",
    priority: 92,
  },
  is_government_employee: {
    q_hi: "क्या आप या आपके परिवार में कोई स्थायी सरकारी नौकरी में है?",
    q_en: "Are you or an immediate family member a permanent government employee?",
    chips_hi: ["नहीं, कोई सरकारी नौकरी नहीं", "हाँ, सरकारी कर्मचारी हैं"],
    chips_en: ["No government employee in family", "Yes, government employee"],
    gapType: "hard_disqualifier",
    priority: 91,
  },
  hasGovtEmployeeInFamily: {
    q_hi: "क्या परिवार में कोई सरकारी कर्मचारी या सरकारी पेंशनभोगी है?",
    q_en: "Is anyone in your family a permanent government employee?",
    chips_hi: ["नहीं, कोई सरकारी नौकरी नहीं", "हाँ, परिवार में सरकारी नौकरी है"],
    chips_en: ["No govt employee in family", "Yes, family member in govt job"],
    gapType: "hard_disqualifier",
    priority: 91,
  },
  ownsFourWheeler: {
    q_hi: "क्या आपके परिवार के पास कोई चार-पहिया वाहन (कार/जीप, कृषि ट्रैक्टर छोड़कर) है?",
    q_en: "Does your household own a four-wheeler vehicle (car/jeep, excluding tractor)?",
    chips_hi: ["नहीं, चार-पहिया वाहन नहीं है", "हाँ, कार / चार-पहिया वाहन है"],
    chips_en: ["No four-wheeler owned", "Yes, own a four-wheeler"],
    gapType: "hard_disqualifier",
    priority: 89,
  },
  owns_pucca_house: {
    q_hi: "क्या परिवार के नाम पहले से कोई पक्का मकान (अपना पक्का घर) है?",
    q_en: "Does your family already own a pucca house?",
    chips_hi: ["नहीं, पक्का मकान नहीं है", "हाँ, पक्का मकान है"],
    chips_en: ["No pucca house owned", "Yes, already own pucca house"],
    gapType: "hard_disqualifier",
    priority: 88,
  },
  is_epfo_esic_member: {
    q_hi: "क्या आप नियमित PF (EPFO) या ESIC कटौती वाले संगठित कर्मचारी हैं?",
    q_en: "Are you an active EPFO / ESIC formal-sector contributor?",
    chips_hi: ["नहीं (असंगठित क्षेत्र)", "हाँ, EPFO / ESIC सदस्य हैं"],
    chips_en: ["No (unorganized sector)", "Yes, EPFO / ESIC member"],
    gapType: "hard_disqualifier",
    priority: 87,
  },
  has_other_pension: {
    q_hi: "क्या आपको वर्तमान में कोई अन्य सरकारी सामाजिक पेंशन मिल रही है?",
    q_en: "Are you already receiving any other government social pension?",
    chips_hi: ["नहीं, कोई दूसरी पेंशन नहीं", "हाँ, अन्य पेंशन मिल रही है"],
    chips_en: ["No other government pension", "Yes, already receiving pension"],
    gapType: "hard_disqualifier",
    priority: 86,
  },
  has_lpg_connection: {
    q_hi: "क्या आपके घर में पहले से कोई घरेलू LPG गैस कनेक्शन है?",
    q_en: "Does your household already have an active domestic LPG connection?",
    chips_hi: ["नहीं, गैस कनेक्शन नहीं है", "हाँ, पहले से LPG कनेक्शन है"],
    chips_en: ["No existing LPG connection", "Yes, already have LPG"],
    gapType: "hard_disqualifier",
    priority: 86,
  },
  age: {
    q_hi: "आवेदक की वर्तमान आयु (उम्र) कितने वर्ष है?",
    q_en: "What is the applicant's current age in years?",
    chips_hi: ["18–25 साल", "26–40 साल", "41–59 साल", "60+ वरिष्ठ नागरिक"],
    chips_en: ["18–25 yrs", "26–40 yrs", "41–59 yrs", "60+ Senior Citizen"],
    gapType: "hard_disqualifier",
    priority: 85,
  },
  gender: {
    q_hi: "आवेदक का लिंग (Gender) क्या है?",
    q_en: "What is the applicant's gender?",
    chips_hi: ["👩 महिला (Female)", "👨 पुरुष (Male)", "अन्य (Other)"],
    chips_en: ["👩 Female", "👨 Male", "Other"],
    gapType: "hard_disqualifier",
    priority: 84,
  },
  maritalStatus: {
    q_hi: "आवेदक की वैवाहिक स्थिति क्या है?",
    q_en: "What is the applicant's marital status?",
    chips_hi: ["विधवा (Widow)", "तलाकशुदा / परित्यक्ता", "विवाहित (Married)", "अविवाहित (Single)"],
    chips_en: ["Widow", "Divorced", "Married", "Single"],
    gapType: "hard_disqualifier",
    priority: 84,
  },
  annual_income_inr: {
    q_hi: "आपके परिवार की कुल सालाना आय लगभग कितनी है?",
    q_en: "What is your approximate total annual family income?",
    chips_hi: ["₹1 लाख से कम", "₹1 से 2.5 लाख", "₹2.5 से 5 लाख", "₹5 लाख से अधिक"],
    chips_en: ["Below ₹1 Lakh", "₹1 – ₹2.5 Lakhs", "₹2.5 – ₹5 Lakhs", "Above ₹5 Lakhs"],
    gapType: "hard_disqualifier",
    priority: 83,
  },
  category: {
    q_hi: "आप किस सामाजिक वर्ग (Category) से हैं?",
    q_en: "Which social category applies to you?",
    chips_hi: ["सामान्य (General)", "OBC", "SC", "ST", "EWS"],
    chips_en: ["General", "OBC", "SC", "ST", "EWS"],
    gapType: "hard_disqualifier",
    priority: 82,
  },
  occupation: {
    q_hi: "आवेदक का मुख्य व्यवसाय या वर्तमान कार्य/पढ़ाई क्या है?",
    q_en: "What is the applicant's primary occupation or current study/work?",
    chips_hi: ["🌾 किसान", "📚 छात्र / विद्यार्थी", "👷 श्रमिक / कामगार", "🛒 छोटा व्यापार / रेहड़ी", "👩 गृहिणी"],
    chips_en: ["🌾 Farmer", "📚 Student", "👷 Worker / Labour", "🛒 Vendor / Business", "👩 Homemaker"],
    gapType: "fixable_gap",
    priority: 81,
  },
  land_owned_acres: {
    q_hi: "आपके नाम कुल कितनी कृषि भूमि (एकड़ में) दर्ज है?",
    q_en: "How much cultivable agricultural land (in acres) is registered in your name?",
    chips_hi: ["1 एकड़", "2 एकड़", "5 एकड़ से कम", "5 एकड़ से अधिक"],
    chips_en: ["1 acre", "2 acres", "Under 5 acres", "Over 5 acres"],
    gapType: "hard_disqualifier",
    priority: 80,
  },
  is_disabled: {
    q_hi: "क्या आवेदक के पास 40% या उससे अधिक दिव्यांगता का प्रमाण पत्र (UDID) है?",
    q_en: "Does the applicant hold a valid Disability / UDID certificate (≥40%)?",
    chips_hi: ["हाँ, 40%+ दिव्यांगता प्रमाण पत्र है", "नहीं है"],
    chips_en: ["Yes, hold ≥40% UDID certificate", "No"],
    gapType: "hard_disqualifier",
    priority: 80,
  },
  is_bpl: {
    q_hi: "क्या आपका परिवार BPL / अंत्योदय श्रेणी में आता है?",
    q_en: "Does your household belong to the BPL / Antyodaya category?",
    chips_hi: ["हाँ, BPL / अंत्योदय है", "नहीं है"],
    chips_en: ["Yes, BPL / Antyodaya", "No"],
    gapType: "fixable_gap",
    priority: 65,
  },
  rationCardType: {
    q_hi: "आपके पास किस प्रकार का राशन कार्ड उपलब्ध है?",
    q_en: "Which type of Ration Card does your family hold?",
    chips_hi: ["अंत्योदय (AAY)", "BPL राशन कार्ड", "PHH / सामान्य राशन", "राशन कार्ड नहीं है"],
    chips_en: ["Antyodaya (AAY)", "BPL Card", "PHH / Priority", "No Ration Card"],
    gapType: "fixable_gap",
    priority: 64,
  },
  has_bank_account: {
    q_hi: "क्या आवेदक के नाम एक सक्रिय बैंक खाता है?",
    q_en: "Does the applicant have an active bank account?",
    chips_hi: ["हाँ, सक्रिय बैंक खाता है", "नहीं, खाता खुलवाना है"],
    chips_en: ["Yes, active bank account", "No account yet"],
    gapType: "fixable_gap",
    priority: 45,
  },
  isBankAadhaarSeeded: {
    q_hi: "क्या आपका बैंक खाता आधार से लिंक (NPCI / DBT सक्रिय) है?",
    q_en: "Is your bank account Aadhaar-seeded (NPCI / DBT active) for direct benefit transfer?",
    chips_hi: ["हाँ, आधार से बैंक लिंक है", "नहीं / जांचना बाकी है"],
    chips_en: ["Yes, bank Aadhaar-seeded", "No / Need to link"],
    gapType: "fixable_gap",
    priority: 42,
  },
};

function describeRuleBilingual(rule: EligibilityRule): { hi: string; en: string } {
  const f = rule.field;
  if (f === "state") {
    const st = STATE_DISPLAY[String(rule.value)] || { hi: String(rule.value), en: String(rule.value) };
    return { hi: `${st.hi} का निवासी होना अनिवार्य`, en: `Must reside in ${st.en}` };
  }
  if (f === "annual_income_inr" && rule.operator === "lte") {
    const cap = Number(rule.value).toLocaleString("en-IN");
    return {
      hi: `वार्षिक पारिवारिक आय ₹${cap} या उससे कम होनी चाहिए`,
      en: `Annual family income must be ₹${cap} or below`,
    };
  }
  if (f === "age") {
    return rule.operator === "gte"
      ? { hi: `न्यूनतम आयु ${rule.value} वर्ष होनी चाहिए`, en: `Minimum age ${rule.value} years` }
      : { hi: `अधिकतम आयु ${rule.value} वर्ष होनी चाहिए`, en: `Maximum age ${rule.value} years` };
  }
  if (f === "land_owned_acres") {
    return {
      hi: `कृषि भूमि अधिकतम ${rule.value} एकड़ होनी चाहिए`,
      en: `Cultivable land must be ${rule.value} acres or less`,
    };
  }
  if (f === "gender") {
    const gMap: Record<string, { hi: string; en: string }> = {
      female: { hi: "महिला", en: "Female" },
      male: { hi: "पुरुष", en: "Male" },
      other: { hi: "अन्य", en: "Other" },
    };
    const g = gMap[String(rule.value)] || { hi: String(rule.value), en: String(rule.value) };
    return { hi: `आवेदक श्रेणी: ${g.hi}`, en: `Applicant gender: ${g.en}` };
  }
  if (f === "category") {
    const arr = Array.isArray(rule.value) ? rule.value : [rule.value];
    const lbl = arr.map((x) => String(x).toUpperCase()).join(" / ");
    return { hi: `पात्र सामाजिक वर्ग: ${lbl}`, en: `Eligible social category: ${lbl}` };
  }
  if (f === "occupation") {
    const arr = Array.isArray(rule.value) ? rule.value : [rule.value];
    const hi = arr.map((o) => OCC_DISPLAY[String(o)]?.hi || String(o)).join(" / ");
    const en = arr.map((o) => OCC_DISPLAY[String(o)]?.en || String(o)).join(" / ");
    return { hi: `व्यवसाय / श्रेणी: ${hi}`, en: `Occupation / Role: ${en}` };
  }
  if (f === "is_income_tax_payer") {
    return { hi: "आयकर दाता (Income Tax Payer) नहीं होना चाहिए", en: "Must not be an Income Tax payer" };
  }
  if (f === "is_government_employee") {
    return { hi: "सरकारी कर्मचारी नहीं होना चाहिए", en: "Must not be a government employee" };
  }
  if (f === "is_bpl") {
    return { hi: "BPL / अंत्योदय परिवार होना चाहिए", en: "Must be a BPL / Antyodaya household" };
  }
  if (f === "is_disabled") {
    return { hi: "वैध दिव्यांगता प्रमाण पत्र (≥40%) अनिवार्य", en: "Valid Disability / UDID certificate (≥40%) required" };
  }
  if (f === "has_bank_account") {
    return { hi: "सक्रिय बैंक खाता अनिवार्य", en: "Active bank account required" };
  }
  if (f === "owns_pucca_house") {
    return { hi: "पहले से पक्का मकान नहीं होना चाहिए", en: "Family must not already own a pucca house" };
  }
  if (f === "has_lpg_connection") {
    return { hi: "पहले से LPG गैस कनेक्शन नहीं होना चाहिए", en: "Must not already hold an LPG connection" };
  }
  if (f === "is_epfo_esic_member") {
    return { hi: "EPFO / ESIC संगठित सदस्य नहीं होना चाहिए", en: "Must not be an active EPFO / ESIC member" };
  }
  if (f === "has_other_pension") {
    return { hi: "अन्य सरकारी पेंशन नहीं ले रहा हो", en: "Must not already draw another government pension" };
  }
  if (f === "is_capf_ward") {
    return { hi: "CAPF / असम राइफल्स कार्मिक आश्रित होना अनिवार्य", en: "Must be a CAPF / Assam Rifles ward" };
  }
  if (f === "is_phd_scholar") {
    return { hi: "पूर्णकालिक PhD शोध छात्र होना अनिवार्य", en: "Must be a full-time PhD scholar" };
  }
  return { hi: `${f} नियम`, en: `${f} condition` };
}

function buildCombinedProse(scheme: Scheme): string {
  const ec = scheme.eligibility_criteria;
  return [
    scheme.name?.en || "",
    scheme.name?.hi || "",
    ec?.domicile_ncr_rule || "",
    ec?.age_range || "",
    ec?.income_cap || "",
    ec?.category_rules || "",
    ec?.academic_or_work_rules || "",
    ec?.exclusions || "",
    ...(scheme.documents_required || []),
    scheme.application_steps?.facilitation_center || "",
  ]
    .join(" | ")
    .toLowerCase();
}

/**
 * Extracts all deterministic structured rules plus prose exclusions & prerequisites
 * for ANY of the 519 curated schemes without hallucinating unstated limits.
 */
export function extractDeepVerifiableCriteria(scheme: Scheme): DeepCriterionSpec[] {
  const specs: DeepCriterionSpec[] = [];
  const coveredFields = new Set<string>();
  const addedIds = new Set<string>();

  const pushSpec = (spec: DeepCriterionSpec) => {
    if (addedIds.has(spec.id)) return;
    addedIds.add(spec.id);
    if (spec.field) coveredFields.add(spec.field);
    specs.push(spec);
  };

  // 1. Primary state rule
  if (scheme.state) {
    const st = STATE_DISPLAY[scheme.state] || { hi: scheme.state, en: scheme.state };
    const meta = FIELD_METADATA.state;
    pushSpec({
      id: "rule:state",
      kind: "rule",
      field: "state",
      rule: { field: "state", operator: "eq", value: scheme.state },
      gapType: "hard_disqualifier",
      priority: 100,
      title_hi: `${st.hi} निवासी होना अनिवार्य`,
      title_en: `Resident of ${st.en}`,
      question_hi: meta.q_hi,
      question_en: meta.q_en,
      chips_hi: meta.chips_hi,
      chips_en: meta.chips_en,
      remediation_hi: `यह योजना केवल ${st.hi} के निवासियों के लिए है। आप अपने राज्य की अन्य योजनाओं के लिए जांच कर सकते हैं।`,
      remediation_en: `This scheme is restricted to residents of ${st.en}. You can explore matching schemes for your state.`,
    });
  }

  // 2. Structured must_match_all & must_match_none rules
  const allRules = Array.isArray(scheme.eligibility?.must_match_all)
    ? scheme.eligibility.must_match_all
    : [];
  const noneRules = Array.isArray(scheme.eligibility?.must_match_none)
    ? scheme.eligibility.must_match_none
    : [];

  for (const rule of allRules) {
    if (rule.field === "state" && scheme.state) continue;
    const desc = describeRuleBilingual(rule);
    const meta = FIELD_METADATA[rule.field];
    pushSpec({
      id: `rule:all:${rule.field}:${rule.operator}`,
      kind: "rule",
      field: rule.field,
      rule,
      gapType: meta?.gapType || "hard_disqualifier",
      priority: meta?.priority || 78,
      title_hi: desc.hi,
      title_en: desc.en,
      question_hi: meta?.q_hi || `कृपया इस शर्त की पुष्टि करें: ${desc.hi}`,
      question_en: meta?.q_en || `Please confirm: ${desc.en}`,
      chips_hi: meta?.chips_hi || ["हाँ (शर्त पूरी है)", "नहीं"],
      chips_en: meta?.chips_en || ["Yes (Condition met)", "No"],
      remediation_hi: `नियम के अनुसार: ${desc.hi}।`,
      remediation_en: `Official guideline requires: ${desc.en}.`,
    });
  }

  for (const rule of noneRules) {
    const desc = describeRuleBilingual(rule);
    const meta = FIELD_METADATA[rule.field];
    pushSpec({
      id: `rule:none:${rule.field}:${rule.operator}`,
      kind: "exclusion",
      field: rule.field,
      rule,
      gapType: "hard_disqualifier",
      priority: meta?.priority || 90,
      title_hi: desc.hi,
      title_en: desc.en,
      question_hi: meta?.q_hi || `क्या यह अपवाद नियम लागू होता है: ${desc.hi}?`,
      question_en: meta?.q_en || `Does this exclusion apply: ${desc.en}?`,
      chips_hi: meta?.chips_hi || ["नहीं, लागू नहीं है", "हाँ, लागू है"],
      chips_en: meta?.chips_en || ["No, does not apply", "Yes, applies"],
      remediation_hi: `सरकारी अयोग्यता शर्त: ${desc.hi}।`,
      remediation_en: `Statutory disqualification rule: ${desc.en}.`,
    });
  }

  // 3. Verified Prose Conditions & Exclusion Traps (Zero Hallucination)
  const ec = scheme.eligibility_criteria;
  const prose = buildCombinedProse(scheme);
  const docsJoined = (scheme.documents_required || []).join(" ").toLowerCase();

  if (
    !coveredFields.has("is_income_tax_payer") &&
    /income[- ]?tax|taxpayer|tax payer|आयकर/.test(prose)
  ) {
    const m = FIELD_METADATA.is_income_tax_payer;
    pushSpec({
      id: "excl:is_income_tax_payer",
      kind: "exclusion",
      field: "is_income_tax_payer",
      rule: { field: "is_income_tax_payer", operator: "eq", value: true },
      gapType: "hard_disqualifier",
      priority: 92,
      title_hi: "आयकर दाता (Income Tax Payer) नहीं होना चाहिए",
      title_en: "Must not be an Income Tax payer",
      question_hi: m.q_hi,
      question_en: m.q_en,
      chips_hi: m.chips_hi,
      chips_en: m.chips_en,
      remediation_hi: "सरकारी नियम के अनुसार आयकर दाता इस योजना के पात्र नहीं हैं।",
      remediation_en: "Income tax payers are excluded under official scheme rules.",
    });
  }

  if (
    !coveredFields.has("is_government_employee") &&
    /govt employee|government employee|government job|सरकारी कर्मचारी|सरकारी नौकरी/.test(prose)
  ) {
    const m = FIELD_METADATA.hasGovtEmployeeInFamily;
    pushSpec({
      id: "excl:govt_employee",
      kind: "exclusion",
      field: "is_government_employee",
      rule: { field: "is_government_employee", operator: "eq", value: true },
      gapType: "hard_disqualifier",
      priority: 91,
      title_hi: "सरकारी कर्मचारी परिवार से नहीं होना चाहिए",
      title_en: "Must not have a permanent government employee",
      question_hi: m.q_hi,
      question_en: m.q_en,
      chips_hi: m.chips_hi,
      chips_en: m.chips_en,
      remediation_hi: "सरकारी नौकरी या नियमित सरकारी पेंशन वाले परिवार इस योजना के पात्र नहीं हैं।",
      remediation_en: "Permanent government employees / families are excluded by scheme terms.",
    });
  }

  if (/four[- ]?wheeler|4[- ]?wheeler|\bmotor\s+car\b|चौपहिया/.test(prose)) {
    const m = FIELD_METADATA.ownsFourWheeler;
    pushSpec({
      id: "excl:four_wheeler",
      kind: "exclusion",
      field: "ownsFourWheeler",
      gapType: "hard_disqualifier",
      priority: 89,
      title_hi: "परिवार के पास चार-पहिया वाहन (कार) नहीं होना चाहिए",
      title_en: "Household must not own a four-wheeler vehicle",
      question_hi: m.q_hi,
      question_en: m.q_en,
      chips_hi: m.chips_hi,
      chips_en: m.chips_en,
      remediation_hi: "चार-पहिया निजी वाहन मालिक परिवार इस योजना के अपवाद में आते हैं।",
      remediation_en: "Households owning a personal four-wheeler are excluded by scheme guidelines.",
    });
  }

  if (/\bwidow\b|विधवा/.test(prose)) {
    const m = FIELD_METADATA.maritalStatus;
    pushSpec({
      id: "cond:widow_status",
      kind: "rule",
      field: "maritalStatus",
      gapType: "hard_disqualifier",
      priority: 84,
      title_hi: "विधवा / निराश्रित महिला श्रेणी होना अनिवार्य",
      title_en: "Must belong to Widow / Destitute category",
      question_hi: m.q_hi,
      question_en: m.q_en,
      chips_hi: m.chips_hi,
      chips_en: m.chips_en,
      remediation_hi: "यह सहायता विशेष रूप से विधवा महिलाओं के लिए है।",
      remediation_en: "This assistance is earmarked specifically for widowed women.",
    });
  }

  // Domicile / NCR Residence Proof & Years check
  const domRule = (ec?.domicile_ncr_rule || "").toLowerCase();
  const yrMatch = domRule.match(/\b(\d{1,2})\s*(?:year|yr|years|वर्ष|साल)\b/i);
  if (yrMatch) {
    const minYears = parseInt(yrMatch[1], 10);
    pushSpec({
      id: "residency:years",
      kind: "residency",
      field: "residencyYears",
      explicitThresholdNumber: minYears,
      gapType: "hard_disqualifier",
      priority: 76,
      title_hi: `न्यूनतम ${minYears} वर्षों का स्थानीय निवास प्रमाण अनिवार्य`,
      title_en: `Minimum ${minYears} years of state residency required`,
      question_hi: `आप संबंधित राज्य में कितने वर्षों से स्थायी रूप से रह रहे हैं? (नियम: ${minYears}+ वर्ष)`,
      question_en: `How many years have you been residing in this state? (Rule: ${minYears}+ years)`,
      chips_hi: [`${minYears}+ वर्ष से निवासी`, "3 वर्ष से कम", "निवास प्रमाण नहीं है"],
      chips_en: [`${minYears}+ years resident`, "Under 3 years", "No residence proof"],
      remediation_hi: `आधिकारिक नियम के अनुसार कम से कम ${minYears} वर्षों का निवास आवश्यक है।`,
      remediation_en: `Official domicile rules require at least ${minYears} years of residence.`,
    });
  } else if (scheme.state === "delhi" && /delhi.*nct|excluded|residence proof|domicile/.test(domRule)) {
    pushSpec({
      id: "residency:delhi_domicile",
      kind: "residency",
      storageKey: "delhi_domicile_confirmed",
      positiveAnswerMeansEligible: true,
      gapType: "hard_disqualifier",
      priority: 75,
      title_hi: "दिल्ली (NCT) स्थायी निवास प्रमाण (गुरुग्राम/नोएडा NCR अमान्य)",
      title_en: "Valid Delhi (NCT) domicile proof (Haryana/UP NCR excluded)",
      question_hi:
        "यह योजना केवल दिल्ली (NCT) के निवासियों के लिए है (नोएडा/गाजियाबाद/गुरुग्राम/फरीदाबाद शामिल नहीं)। क्या आपके पास दिल्ली NCT का स्थायी निवास प्रमाण है?",
      question_en:
        "This scheme strictly requires Delhi (NCT) residency (Noida/Ghaziabad/Gurugram/Faridabad excluded). Do you have valid Delhi NCT residence proof?",
      chips_hi: ["हाँ, दिल्ली NCT निवासी व प्रमाण है", "मैं दिल्ली से बाहर / NCR (नोएडा-गुरुग्राम) में हूँ"],
      chips_en: ["Yes, have Delhi NCT residence proof", "Outside Delhi / NCR (Noida-Gurugram)"],
      remediation_hi:
        "यदि आप नोएडा/गाजियाबाद (UP) या गुरुग्राम/फरीदाबाद (हरियाणा) में रहते हैं, तो अपने गृह राज्य की योजनाएं देखें। यदि दिल्ली NCT निवासी हैं तो e-District से Domicile बनवाएं।",
      remediation_en:
        "Residents of Noida/Ghaziabad (UP) or Gurugram/Faridabad (Haryana) must apply under their respective state schemes.",
    });
  }

  // Academic / School / Marks / Overlapping conditions
  if (/recognised delhi school|delhi govt.*school|mcd.*school|government\/mcd/i.test(prose)) {
    pushSpec({
      id: "cond:delhi_school_enrolled",
      kind: "scheme_condition",
      storageKey: "delhi_school_enrolled",
      positiveAnswerMeansEligible: true,
      gapType: "hard_disqualifier",
      priority: 72,
      title_hi: "दिल्ली के मान्यता प्राप्त / सरकारी विद्यालय में नियमित नामांकन",
      title_en: "Active regular enrolment in eligible Delhi school",
      question_hi:
        "क्या छात्र/छात्रा दिल्ली (NCT) के पात्र सरकारी / मान्यता प्राप्त विद्यालय में नियमित पढ़ाई कर रहे हैं?",
      question_en:
        "Is the student actively enrolled as a regular student in an eligible Delhi school?",
      chips_hi: ["हाँ, दिल्ली के पात्र स्कूल में पढ़ रहे हैं", "नहीं, दिल्ली के बाहर / अपात्र स्कूल"],
      chips_en: ["Yes, enrolled in eligible Delhi school", "No / Outside Delhi school"],
      remediation_hi: "विद्यालय पात्रता और सक्रिय नामांकन इस योजना की अनिवार्य शर्त है।",
      remediation_en: "Active enrolment in a notified Delhi institution is mandatory.",
    });
  }

  if (/repeater|repeat class|no repeat/i.test(prose)) {
    pushSpec({
      id: "cond:no_repeat_class",
      kind: "scheme_condition",
      storageKey: "no_repeat_class",
      positiveAnswerMeansEligible: true,
      gapType: "hard_disqualifier",
      priority: 71,
      title_hi: "उत्तीर्ण छात्र (रिपीटर / दोबारा कक्षा में नहीं)",
      title_en: "Passed / promoted student (non-repeater)",
      question_hi: "क्या छात्र पिछली कक्षा में उत्तीर्ण हुए हैं और उसी कक्षा को दोहरा (Repeat) नहीं रहे?",
      question_en: "Has the student passed/promoted without repeating the same class?",
      chips_hi: ["हाँ, उत्तीर्ण हैं (रिपीटर नहीं)", "नहीं, कक्षा दोहरा रहे हैं"],
      chips_en: ["Yes, passed (not repeating)", "No, repeating class"],
      remediation_hi: "कक्षा दोहराने (Repeaters) वाले छात्र इस छात्रवृत्ति के पात्र नहीं होते।",
      remediation_en: "Students repeating a class are excluded under scheme guidelines.",
    });
  }

  const marksMatch = prose.match(/<\s*(\d{2})\s*%\s*marks/i);
  if (marksMatch) {
    const pct = parseInt(marksMatch[1], 10);
    pushSpec({
      id: `cond:min_marks_${pct}`,
      kind: "scheme_condition",
      storageKey: "min_marks_met",
      explicitThresholdNumber: pct,
      positiveAnswerMeansEligible: true,
      gapType: "hard_disqualifier",
      priority: 71,
      title_hi: `न्यूनतम ${pct}% अंक अनिवार्य`,
      title_en: `Minimum ${pct}% marks required`,
      question_hi: `क्या आवेदक ने पिछली पात्र परीक्षा में कम से कम ${pct}% या अधिक अंक प्राप्त किए हैं?`,
      question_en: `Did the applicant score at least ${pct}% marks in the qualifying examination?`,
      chips_hi: [`हाँ, ${pct}% से अधिक अंक हैं`, `नहीं, ${pct}% से कम हैं`],
      chips_en: [`Yes, scored ${pct}% or above`, `No, below ${pct}%`],
      remediation_hi: `अधिसूचना के अनुसार न्यूनतम ${pct}% अंक आवश्यक हैं।`,
      remediation_en: `Notification requires at least ${pct}% qualifying marks.`,
    });
  }

  if (/overlapping\s+scholarship/i.test(prose)) {
    pushSpec({
      id: "cond:no_overlapping_benefit",
      kind: "scheme_condition",
      storageKey: "no_overlapping_benefit",
      positiveAnswerMeansEligible: true,
      gapType: "hard_disqualifier",
      priority: 70,
      title_hi: "कोई दोहरी समान सरकारी छात्रवृत्ति नहीं",
      title_en: "No overlapping duplicate scholarship",
      question_hi: "क्या आप वर्तमान में किसी अन्य समान सरकारी छात्रवृत्ति योजना का लाभ नहीं ले रहे हैं?",
      question_en: "Confirm you are NOT simultaneously receiving an overlapping scholarship?",
      chips_hi: ["हाँ, कोई दूसरी समान छात्रवृत्ति नहीं मिल रही", "नहीं, पहले से दूसरी मिल रही है"],
      chips_en: ["Confirmed — no overlapping scholarship", "Already receiving another scholarship"],
      remediation_hi: "सरकारी नियम के अनुसार एक ही उद्देश्य के लिए दोहरी छात्रवृत्ति वर्जित है।",
      remediation_en: "Simultaneous overlapping scholarships for the same purpose are not permitted.",
    });
  } else if (/overlapping\s+(?:welfare\s+)?(?:benefit|pension|scheme)/i.test(prose)) {
    pushSpec({
      id: "cond:no_overlapping_benefit",
      kind: "scheme_condition",
      storageKey: "no_overlapping_benefit",
      positiveAnswerMeansEligible: true,
      gapType: "hard_disqualifier",
      priority: 70,
      title_hi: "कोई दोहरी समान सरकारी योजना/लाभ नहीं",
      title_en: "No overlapping duplicate welfare benefit",
      question_hi: "क्या आप वर्तमान में किसी अन्य समान सरकारी लाभ या योजना की दोहरी सुविधा नहीं ले रहे हैं?",
      question_en: "Confirm you are NOT simultaneously receiving an overlapping government benefit?",
      chips_hi: ["हाँ, कोई दूसरी समान योजना नहीं मिल रही", "नहीं, पहले से दूसरी मिल रही है"],
      chips_en: ["Confirmed — no overlapping benefit", "Already receiving another scheme"],
      remediation_hi: "सरकारी नियम के अनुसार एक ही उद्देश्य के लिए दोहरी सरकारी सहायता वर्जित है।",
      remediation_en: "Simultaneous overlapping government benefits for the same purpose are not permitted.",
    });
  }

  // Ration card / BPL mention in prose or docs
  const isStrictBpl = !coveredFields.has("is_bpl") && /\b(?:bpl|aay|antyodaya|अंत्योदय)\b/.test(prose);
  const mentionsRation = /ration|राशन/.test(prose);
  if (isStrictBpl) {
    const m = FIELD_METADATA.rationCardType;
    pushSpec({
      id: "cond:ration_card_bpl",
      kind: "rule",
      field: "rationCardType",
      gapType: "hard_disqualifier",
      priority: 66,
      title_hi: "BPL / अंत्योदय (AAY) पात्रता श्रेणी अनिवार्य",
      title_en: "BPL / Antyodaya (AAY) ration card required",
      question_hi: m.q_hi,
      question_en: m.q_en,
      chips_hi: m.chips_hi,
      chips_en: m.chips_en,
      remediation_hi: "यह लाभ केवल बीपीएल/अंत्योदय (AAY) परिवारों के लिए सीमित है। खाद्य पोर्टल पर अपनी पात्रता जांचें।",
      remediation_en: "This benefit targets BPL/AAY households. Check eligibility on your state Food/NFSA portal.",
    });
  } else if (mentionsRation && !coveredFields.has("is_bpl")) {
    const m = FIELD_METADATA.rationCardType;
    pushSpec({
      id: "doc:ration_card",
      kind: "document_prereq",
      field: "rationCardType",
      gapType: "fixable_gap",
      priority: 52,
      title_hi: "राशन कार्ड (या परिवार पहचान दस्तावेज़)",
      title_en: "Ration Card / Family ID readiness",
      question_hi: m.q_hi,
      question_en: m.q_en,
      chips_hi: m.chips_hi,
      chips_en: m.chips_en,
      remediation_hi: "खाद्य आपूर्ति पोर्टल या नजदीकी जन सेवा केंद्र (CSC) से राशन कार्ड / पारिवारिक प्रमाण बनवाएं।",
      remediation_en: "Apply for or update your Ration Card / Family ID at your state portal or nearest CSC.",
    });
  }

  // Aadhaar-Bank DBT Seeding check (~347 schemes)
  const needsBankDbt =
    coveredFields.has("has_bank_account") ||
    /बैंक|पासबुक|bank|passbook|dbt|npci/.test(docsJoined) ||
    /aadhaar\s*e-kyc|dbt/.test(prose);
  if (needsBankDbt && !coveredFields.has("isBankAadhaarSeeded")) {
    const m = FIELD_METADATA.isBankAadhaarSeeded;
    pushSpec({
      id: "prereq:bank_aadhaar_seeded",
      kind: "document_prereq",
      field: "isBankAadhaarSeeded",
      gapType: "fixable_gap",
      priority: 42,
      title_hi: "बैंक खाता आधार से लिंक (NPCI / DBT चालू)",
      title_en: "Bank account Aadhaar-seeded (NPCI / DBT active)",
      question_hi: m.q_hi,
      question_en: m.q_en,
      chips_hi: m.chips_hi,
      chips_en: m.chips_en,
      remediation_hi:
        "अपनी बैंक शाखा या डाकघर (IPPB) में आधार कार्ड लेकर 'NPCI/DBT मैपिंग' फॉर्म भरवाएं (लगभग 10 मिनट लगते हैं)।",
      remediation_en:
        "Visit your bank branch or Post Office (IPPB) with Aadhaar to enable NPCI / DBT seeding.",
    });
  }

  // Guarantee every scheme has at least 1 verifiable check
  if (specs.length === 0) {
    const m = FIELD_METADATA.isBankAadhaarSeeded;
    pushSpec({
      id: "prereq:bank_aadhaar_seeded",
      kind: "document_prereq",
      field: "isBankAadhaarSeeded",
      gapType: "fixable_gap",
      priority: 42,
      title_hi: "आधार एवं बैंक खाता तैयार होना",
      title_en: "Aadhaar and active bank account ready",
      question_hi: m.q_hi,
      question_en: m.q_en,
      chips_hi: m.chips_hi,
      chips_en: m.chips_en,
      remediation_hi: "आधिकारिक पोर्टल पर आवेदन के लिए आधार व बैंक खाता लिंक रखें।",
      remediation_en: "Keep Aadhaar and bank account linked before submitting application.",
    });
  }

  return specs.sort((a, b) => b.priority - a.priority);
}

function formatProfileFact(field: string | undefined, profile: CitizenProfile): { hi: string; en: string } {
  const rec = profile as Record<string, unknown>;
  const val = field ? rec[field] : undefined;
  if (field === "state") {
    const st = STATE_DISPLAY[String(val)] || { hi: String(val), en: String(val) };
    return st;
  }
  if (field === "annual_income_inr" && typeof val === "number") {
    const fmt = val.toLocaleString("en-IN");
    return { hi: `₹${fmt}/वर्ष`, en: `₹${fmt}/yr` };
  }
  if (field === "age" && typeof val === "number") {
    return { hi: `${val} वर्ष`, en: `${val} yrs` };
  }
  if (field === "land_owned_acres" && typeof val === "number") {
    return { hi: `${val} एकड़`, en: `${val} acres` };
  }
  if (field === "residencyYears" && typeof val === "number") {
    return { hi: `${val} वर्ष से निवास`, en: `${val} yrs resident` };
  }
  if (field === "occupation" && Array.isArray(val)) {
    return {
      hi: val.map((o) => OCC_DISPLAY[String(o)]?.hi || String(o)).join(", "),
      en: val.map((o) => OCC_DISPLAY[String(o)]?.en || String(o)).join(", "),
    };
  }
  if (field === "rationCardType") {
    return val === "none" ? { hi: "राशन कार्ड नहीं", en: "No Ration Card" } : { hi: `${val} कार्ड`, en: `${val} Card` };
  }
  if (typeof val === "boolean") {
    return val ? { hi: "हाँ", en: "Yes" } : { hi: "नहीं", en: "No" };
  }
  return { hi: String(val ?? "दर्ज"), en: String(val ?? "Provided") };
}

function summarizeKnownProfileFacts(profile: CitizenProfile, lang: "hi" | "en"): string {
  const parts: string[] = [];
  if (profile.state) {
    parts.push(
      lang === "hi"
        ? `राज्य: ${STATE_DISPLAY[profile.state]?.hi || profile.state}`
        : `State: ${STATE_DISPLAY[profile.state]?.en || profile.state}`
    );
  }
  if (typeof profile.age === "number") {
    parts.push(lang === "hi" ? `आयु: ${profile.age} वर्ष` : `Age: ${profile.age} yrs`);
  }
  if (typeof profile.annual_income_inr === "number") {
    parts.push(
      lang === "hi"
        ? `आय: ₹${profile.annual_income_inr.toLocaleString("en-IN")}`
        : `Income: ₹${profile.annual_income_inr.toLocaleString("en-IN")}`
    );
  }
  if (Array.isArray(profile.occupation) && profile.occupation.length > 0) {
    const occText = profile.occupation
      .map((o) => (lang === "hi" ? OCC_DISPLAY[o]?.hi : OCC_DISPLAY[o]?.en) || o)
      .join("/");
    parts.push(lang === "hi" ? `पेशा: ${occText}` : `Work: ${occText}`);
  }
  return parts.join(" • ");
}

function evaluateSingleDeepSpec(
  spec: DeepCriterionSpec,
  scheme: Scheme,
  profile: CitizenProfile
): "pass" | "fail" | "unknown" {
  // Scheme-specific boolean answer check
  if (spec.storageKey) {
    const ans = profile.schemeSpecificAnswers?.[scheme.id]?.[spec.storageKey];
    if (ans === undefined) {
      // Fallback: if delhi_domicile_confirmed is unset, allow confirmed residencyYears >= 1 or Domicile doc to pass
      if (spec.storageKey === "delhi_domicile_confirmed") {
        if (profile.state && profile.state !== "delhi") return "fail";
        const checklist = getDocChecklistMap();
        const ownedCanons = (profile.documentsOwned || [])
          .map((d) => inferDocumentMeta(d))
          .filter((c) => checklist[c.key] !== false);
        const hasDelhiDomicileDoc = ownedCanons.some(
          (c) =>
            c.holder === "self" &&
            (c.qualifiers.includes("delhi_domicile") || c.baseFamily === "domicile") &&
            !c.qualifiers.includes("punjab_domicile") &&
            !c.qualifiers.includes("up_domicile")
        );
        if (hasDelhiDomicileDoc) return "pass";
      }
      return "unknown";
    }
    if (typeof ans === "boolean") {
      return spec.positiveAnswerMeansEligible ? (ans ? "pass" : "fail") : ans ? "fail" : "pass";
    }
  }

  // Structured eligibility rules evaluated via matcher
  if (spec.rule) {
    const rawResult = evaluateSingleRule(spec.rule, profile);
    if (spec.kind === "exclusion") {
      // must_match_none rule: rule passing means disqualifier met -> FAIL
      if (rawResult === "pass") return "fail";
      if (rawResult === "fail") return "pass";
      return "unknown";
    }
    return rawResult;
  }

  if (spec.field === "ownsFourWheeler") {
    if (profile.ownsFourWheeler === undefined) return "unknown";
    return profile.ownsFourWheeler ? "fail" : "pass";
  }

  if (spec.field === "maritalStatus") {
    if (!profile.maritalStatus) return "unknown";
    return profile.maritalStatus === "widow" || profile.maritalStatus === "divorced" ? "pass" : "fail";
  }

  if (spec.field === "residencyYears") {
    if (profile.residencyYears === undefined) return "unknown";
    const minYrs = spec.explicitThresholdNumber ?? 3;
    return profile.residencyYears >= minYrs ? "pass" : "fail";
  }

  if (spec.field === "rationCardType") {
    if (profile.rationCardType === undefined) {
      if (profile.is_bpl === true) return "pass";
      if (spec.id === "cond:ration_card_bpl" && profile.is_bpl === false) return "fail";
      return "unknown";
    }
    if (spec.id === "cond:ration_card_bpl") {
      return profile.rationCardType === "AAY" || profile.rationCardType === "BPL" ? "pass" : "fail";
    }
    return profile.rationCardType !== "none" ? "pass" : "fail";
  }

  if (spec.field === "isBankAadhaarSeeded") {
    const ans = profile.schemeSpecificAnswers?.[scheme.id]?.bank_aadhaar_seeded;
    const effective = profile.isBankAadhaarSeeded ?? (typeof ans === "boolean" ? ans : undefined);
    if (effective === undefined) return "unknown";
    return effective ? "pass" : "fail";
  }

  return "unknown";
}

function checkDocumentReady(doc: string, profile: CitizenProfile): boolean {
  const checklist = getDocChecklistMap();
  const target = inferDocumentMeta(doc);

  if (checklist[target.key] === false || checklist[(doc || "").trim()] === false) {
    return false;
  }

  if (isDocumentSatisfied(doc, profile, checklist)) {
    return true;
  }

  if (target.baseFamily === "bank" && target.holder === "self") {
    if (target.qualifiers.includes("npci_dbt")) {
      return profile.isBankAadhaarSeeded === true;
    }
    if (
      !target.qualifiers.includes("personal_account") &&
      !target.qualifiers.includes("six_months") &&
      !target.qualifiers.includes("cbdc") &&
      (profile.isBankAadhaarSeeded || profile.has_bank_account)
    ) {
      return true;
    }
  }

  if (target.baseFamily === "ration" && (target.holder === "self" || target.holder === "family")) {
    const rc = profile.rationCardType;
    if (target.qualifiers.includes("bpl_nfsa")) {
      return Boolean(profile.is_bpl || rc === "BPL" || rc === "AAY" || rc === "PHH");
    }
    if (!target.qualifiers.includes("ppp_verified") && rc && rc !== "none") {
      return true;
    }
  }

  if (target.baseFamily === "domicile" && target.holder === "self") {
    const yrs = typeof profile.residencyYears === "number" ? profile.residencyYears : 0;
    const minYrs = target.qualifiers.includes("residency_10yr")
      ? 10
      : target.qualifiers.includes("residency_5yr")
      ? 5
      : target.qualifiers.includes("residency_3yr")
      ? 3
      : 1;
    const stateOk =
      target.qualifiers.includes("delhi_domicile")
        ? !profile.state || profile.state === "delhi"
        : target.qualifiers.includes("punjab_domicile")
        ? !profile.state || profile.state === "punjab"
        : target.qualifiers.includes("up_domicile")
        ? !profile.state || profile.state === "up"
        : true;
    if (stateOk && yrs >= minYrs) {
      return true;
    }
  }

  return false;
}

/**
 * Performs an end-to-end institutional audit of a single scheme (or redirect slug)
 * against the citizen's live profile and all 519 curated schemes.
 */
export function auditSchemeDeeply(
  schemeOrId: Scheme | string,
  profile: CitizenProfile | null | undefined,
  allSchemes: Scheme[],
  language: "hi" | "en" = "hi"
): DeepAuditResult {
  const safeProfile: CitizenProfile = profile && typeof profile === "object" ? profile : {};

  // 0. Intercept viral fake / discontinued / merged schemes cleanly
  if (typeof schemeOrId === "string") {
    const redirect = detectSchemeRedirect(schemeOrId);
    const resolvedDirect = allSchemes.find(
      (s) =>
        s.id.toLowerCase() === schemeOrId.toLowerCase() ||
        s.scheme_code?.toLowerCase() === schemeOrId.toLowerCase()
    );
    if (!resolvedDirect && redirect) {
      const replacementSchemes: SchemeMatch[] = redirect.replacement_codes
        .map((code) =>
          allSchemes.find(
            (s) => s.scheme_code?.toLowerCase() === code.toLowerCase() || s.id.toLowerCase() === code.toLowerCase()
          )
        )
        .filter((s): s is Scheme => Boolean(s))
        .map((s) => ({
          scheme: s,
          match_confidence: "high",
          match_reason_hi: `सक्रिय सरकारी विकल्प (${s.scheme_code || s.id})`,
          match_reason_en: `Active official replacement (${s.scheme_code || s.id})`,
          missing_fields: [],
        }));

      return {
        schemeId: redirect.id,
        schemeName: { hi: redirect.old_name_hi, en: redirect.old_name_en },
        status: "REDIRECT_WARNING",
        shouldShortCircuit: true,
        totalChecks: 1,
        completedChecks: 1,
        passedCriteria: [],
        failedCriteria: [],
        missingCriteria: [],
        documentGaps: [],
        nextCriterion: null,
        verifiedKnownSummary_hi: "",
        verifiedKnownSummary_en: "",
        headline_hi: redirect.alert_title_hi,
        headline_en: redirect.alert_title_en,
        gadbadSummary_hi: redirect.alert_message_hi,
        gadbadSummary_en: redirect.alert_message_en,
        redirectEntry: redirect,
        alternativeSchemes: replacementSchemes,
        officialApplyUrl: replacementSchemes[0]?.scheme.apply_url || "",
        sourceUrl: replacementSchemes[0]?.scheme.source_url || "",
      };
    }
    if (!resolvedDirect) {
      throw new Error(`Unknown scheme identifier: ${schemeOrId}`);
    }
    return auditSchemeDeeply(resolvedDirect, safeProfile, allSchemes, language);
  }

  const scheme = schemeOrId;
  const redirectMatch = detectSchemeRedirect(scheme.id) || detectSchemeRedirect(scheme.scheme_code || "");
  const criteria = extractDeepVerifiableCriteria(scheme);

  const passedCriteria: EvaluatedDeepCriterion[] = [];
  const failedCriteria: EvaluatedDeepCriterion[] = [];
  const missingCriteria: DeepCriterionSpec[] = [];

  for (const spec of criteria) {
    const res = evaluateSingleDeepSpec(spec, scheme, safeProfile);
    if (res === "pass") {
      const fact = formatProfileFact(spec.field, safeProfile);
      passedCriteria.push({
        id: spec.id,
        field: spec.field,
        storageKey: spec.storageKey,
        title_hi: spec.title_hi,
        title_en: spec.title_en,
        passed: true,
        userValue_hi: `${fact.hi} ✅`,
        userValue_en: `${fact.en} ✅`,
      });
    } else if (res === "fail") {
      const fact = formatProfileFact(spec.field, safeProfile);
      failedCriteria.push({
        id: spec.id,
        field: spec.field,
        storageKey: spec.storageKey,
        title_hi: spec.title_hi,
        title_en: spec.title_en,
        passed: false,
        gapType: spec.gapType,
        userValue_hi: `${fact.hi} ❌`,
        userValue_en: `${fact.en} ❌`,
        remediation_hi: spec.remediation_hi,
        remediation_en: spec.remediation_en,
      });
    } else {
      missingCriteria.push(spec);
    }
  }

  // Document gaps check
  const docsVerifiedManually = Boolean(
    safeProfile.schemeSpecificAnswers?.[scheme.id]?.documents_confirmed
  );
  const documentGaps: DocumentGapItem[] = [];
  if (!docsVerifiedManually && Array.isArray(scheme.documents_required)) {
    scheme.documents_required.forEach((doc, idx) => {
      if (!checkDocumentReady(doc, safeProfile)) {
        const displayNameHi =
          scheme.localized_docs?.hi?.[idx] || translateDocLabelLightweight(doc, "hi");
        const displayNameEn =
          scheme.localized_docs?.en?.[idx] || translateDocLabelLightweight(doc, "en");
        documentGaps.push({
          documentName: doc,
          displayName_hi: displayNameHi,
          displayName_en: displayNameEn,
          reason_hi: `आवेदन के लिए ${displayNameHi} तैयार रखना आवश्यक है`,
          reason_en: `${displayNameEn} is required to complete application`,
        });
      }
    });
  }

  const hardFailures = failedCriteria.filter((c) => c.gapType === "hard_disqualifier");
  const fixableFailures = failedCriteria.filter((c) => c.gapType === "fixable_gap");

  const cleanSchemeNameHi = stripVerificationTags(scheme.name.hi) || scheme.name.hi;
  const cleanSchemeNameEn = stripVerificationTags(scheme.name.en) || scheme.name.en;

  const unverifiedNotice =
    scheme.verification_status === "verify_latest_notification" ||
    scheme.confidence === "needs-verification"
      ? {
          hi:
            stripVerificationTags(scheme.verification_note?.hi) ||
            "ध्यान दें: इस योजना की वर्तमान सक्रिय तिथि, राशि या कट-ऑफ आधिकारिक .gov.in पोर्टल की नवीनतम अधिसूचना पर अवश्य सत्यापित करें।",
          en:
            stripVerificationTags(scheme.verification_note?.en) ||
            "Note: Please verify the active application window and exact slab on the official .gov.in portal notification.",
        }
      : undefined;

  let status: DeepAuditStatus;
  let shouldShortCircuit = false;
  let headline_hi = "";
  let headline_en = "";
  let gadbadSummary_hi = "";
  let gadbadSummary_en = "";
  let alternativeSchemes: SchemeMatch[] = [];

  if (hardFailures.length > 0) {
    status = "BLOCKED_DISQUALIFIED";
    shouldShortCircuit = true;
    const topBlocker = hardFailures[0];
    headline_hi = "❌ शर्त पूरी नहीं — आप इस योजना की अनिवार्य पात्रता पूरी नहीं करते";
    headline_en = "❌ Blocker Found — Core Eligibility Criteria Not Met";
    gadbadSummary_hi = `यहाँ शर्त पूरी नहीं हुई: ${topBlocker.title_hi} (${topBlocker.userValue_hi.replace(" ❌", "")})। ${topBlocker.remediation_hi || ""}`;
    gadbadSummary_en = `Exact Blocker: ${topBlocker.title_en} (${topBlocker.userValue_en.replace(" ❌", "")}). ${topBlocker.remediation_en || ""}`;

    // Find genuine eligible alternatives using live profile across remaining schemes
    const others = allSchemes.filter((s) => s.id !== scheme.id);
    const matched = matchSchemes(safeProfile, others);
    alternativeSchemes = matched
      .filter((m) => (safeProfile.state ? !m.scheme.state || m.scheme.state === safeProfile.state : true))
      .slice(0, 3);
  } else if (missingCriteria.length > 0) {
    status = "NEEDS_VERIFICATION";
    headline_hi = `🔍 जाँच जारी — ${missingCriteria.length} शर्तें जाँचना बाकी`;
    headline_en = `🔍 Auditing Criteria — ${missingCriteria.length} check(s) remaining`;
  } else if (fixableFailures.length > 0 || documentGaps.length > 0) {
    status = "FIXABLE_GAP";
    const totalGaps = fixableFailures.length + documentGaps.length;
    headline_hi = `⚠️ आप पात्र हैं, लेकिन ${totalGaps} ज़रूरी कागज़ात/कदम बाकी हैं`;
    headline_en = `⚠️ Eligible, but ${totalGaps} prerequisite/document gap(s) remain`;
    gadbadSummary_hi = [
      ...fixableFailures.map((f) => `${f.title_hi}: ${f.remediation_hi}`),
      ...documentGaps.map((d) => `${d.displayName_hi} तैयार करें`),
    ].join(" • ");
    gadbadSummary_en = [
      ...fixableFailures.map((f) => `${f.title_en}: ${f.remediation_en}`),
      ...documentGaps.map((d) => `Arrange ${d.displayName_en}`),
    ].join(" • ");
  } else {
    status = "VERIFIED_ELIGIBLE";
    headline_hi = "✅ हाँ, आप इस योजना की सभी शर्तों के अनुसार 100% पात्र (Pre-Verified) हैं";
    headline_en = "✅ Yes — All Eligibility Criteria Verified (100% Match)";
  }

  const nextCriterion = missingCriteria[0] || null;
  const knownHi = summarizeKnownProfileFacts(safeProfile, "hi");
  const knownEn = summarizeKnownProfileFacts(safeProfile, "en");

  const verifiedKnownSummary_hi = knownHi
    ? `पहले से सत्यापित (${knownHi}) — ${
        nextCriterion
          ? `अब ${cleanSchemeNameHi} की ${missingCriteria.length} शेष शर्तें जाँचते हैं`
          : `सभी नियम जाँचे गए`
      }`
    : "";
  const verifiedKnownSummary_en = knownEn
    ? `Already verified (${knownEn}) — ${
        nextCriterion
          ? `checking ${missingCriteria.length} remaining condition(s) for ${cleanSchemeNameEn}`
          : `all rules checked`
      }`
    : "";

  const totalChecks = criteria.length + (scheme.documents_required?.length ? 1 : 0);
  const completedChecks =
    passedCriteria.length +
    failedCriteria.length +
    (documentGaps.length === 0 && (scheme.documents_required?.length || 0) > 0 ? 1 : 0);

  return {
    schemeId: scheme.id,
    schemeCode: scheme.scheme_code,
    schemeName: {
      hi: cleanSchemeNameHi,
      en: cleanSchemeNameEn,
    },
    status,
    shouldShortCircuit,
    totalChecks: Math.max(1, totalChecks),
    completedChecks: Math.min(Math.max(1, totalChecks), completedChecks),
    passedCriteria,
    failedCriteria,
    missingCriteria,
    documentGaps,
    nextCriterion,
    verifiedKnownSummary_hi,
    verifiedKnownSummary_en,
    headline_hi,
    headline_en,
    gadbadSummary_hi,
    gadbadSummary_en,
    unverifiedNotice,
    redirectEntry: redirectMatch,
    alternativeSchemes,
    officialApplyUrl: scheme.apply_url,
    sourceUrl: scheme.source_url,
  };
}

/**
 * Deterministic multilingual parser for Deep-Verification & nuanced Indian citizen replies:
 * extracts tax status, family govt job, landholding acres, residency years, ration card type,
 * Aadhaar DBT seeding, 4-wheeler ownership, marital status, and scheme-specific answers.
 */
export function parseSchemeVerifyReply(
  text: string,
  schemeId?: string,
  expectedKey?: string
): {
  profilePatch: CitizenProfile;
  schemeAnswerPatch?: Record<string, boolean | string | number>;
} {
  const raw = (text || "").trim();
  const lower = raw.toLowerCase();
  const profilePatch: CitizenProfile = {};
  const schemeAnswerPatch: Record<string, boolean | string | number> = {};

  if (!raw) return { profilePatch };

  // 1. Income Tax Payer extraction
  if (/income[- ]?tax|taxpayer|tax payer|आयकर|इनकम टैक्स/.test(lower)) {
    if (/नहीं|nahi|not|no\b|do not|don't/.test(lower)) {
      profilePatch.is_income_tax_payer = false;
    } else if (/हाँ|han|haan|yes|भरता|pay|dt|i pay/.test(lower)) {
      profilePatch.is_income_tax_payer = true;
    }
  } else if (expectedKey === "is_income_tax_payer") {
    if (/नहीं|nahi|no\b/.test(lower)) profilePatch.is_income_tax_payer = false;
    else if (/हाँ|han|haan|yes\b/.test(lower)) profilePatch.is_income_tax_payer = true;
  }

  // 2. Govt employee (self or family)
  if (/सरकारी नौकरी|सरकारी कर्मचारी|govt\s*(?:job|employee)|government\s*(?:job|employee)|sarkari naukri/.test(lower)) {
    if (/नहीं|nahi|no\b|none/.test(lower)) {
      profilePatch.is_government_employee = false;
      profilePatch.hasGovtEmployeeInFamily = false;
    } else {
      profilePatch.is_government_employee = true;
      profilePatch.hasGovtEmployeeInFamily = true;
    }
  } else if (expectedKey === "hasGovtEmployeeInFamily" || expectedKey === "is_government_employee") {
    if (/नहीं|nahi|no\b/.test(lower)) {
      profilePatch.is_government_employee = false;
      profilePatch.hasGovtEmployeeInFamily = false;
    } else if (/हाँ|han|haan|yes\b/.test(lower)) {
      profilePatch.is_government_employee = true;
      profilePatch.hasGovtEmployeeInFamily = true;
    }
  }

  // 3. Landholding (acres)
  const acreMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:एकड़|acres?|acre)/i);
  if (acreMatch) {
    profilePatch.land_owned_acres = parseFloat(acreMatch[1]);
  } else if (expectedKey === "land_owned_acres") {
    if (/5 एकड़ से कम|under 5/.test(lower)) profilePatch.land_owned_acres = 2;
    else if (/5 एकड़ से अधिक|over 5/.test(lower)) profilePatch.land_owned_acres = 7;
  }

  // 4. Residency years + Delhi/State hints (distinguish "8 saal se reh raha" from age "65 saal ka")
  const explicitResidencyMatch =
    lower.match(/(\d{1,2})\+?\s*(?:साल|वर्ष|yrs?|years?)\s*(?:से|se\b)/i) ||
    lower.match(/(?:निवास|residen\w*|domicile|living|stay\w*)\s*(?:for|since|:|-)?\s*(\d{1,2})\+?\s*(?:साल|वर्ष|yrs?|years?)/i) ||
    (expectedKey === "residencyYears" ? lower.match(/(\d{1,2})\+?\s*(?:साल|वर्ष|yrs?|years?)/i) : null);
  const resYearsStr = explicitResidencyMatch ? (explicitResidencyMatch[1] || explicitResidencyMatch[2]) : undefined;
  if (
    resYearsStr &&
    !/\d{1,3}\s*(?:साल|वर्ष|saal|yr|years?)\s*(?:का|की|के|ka|ki|ke|old)\b/i.test(lower) &&
    (/रह|निवास|rah|residen|domicile|living|stay|से|se\b/.test(lower) || expectedKey === "residencyYears")
  ) {
    profilePatch.residencyYears = parseInt(resYearsStr, 10);
    if (/दिल्ली|delhi/.test(lower)) profilePatch.state = "delhi";
  } else if (expectedKey === "residencyYears") {
    if (/3 वर्ष से कम|under 3/.test(lower)) profilePatch.residencyYears = 1;
    else if (/नहीं|no residence/.test(lower)) profilePatch.residencyYears = 0;
  }

  // 5. Ration card type
  if (/राशन|ration|bpl|aay|अंत्योदय|phh|\bapl\b/.test(lower) || expectedKey === "rationCardType") {
    if (/राशन कार्ड नहीं|no ration|card nahi|नहीं है/.test(lower)) {
      profilePatch.rationCardType = "none";
      profilePatch.is_bpl = false;
    } else if (/aay|अंत्योदय/.test(lower)) {
      profilePatch.rationCardType = "AAY";
      profilePatch.is_bpl = true;
    } else if (/bpl|बीपीएल/.test(lower)) {
      profilePatch.rationCardType = "BPL";
      profilePatch.is_bpl = true;
    } else if (/phh|priority/.test(lower)) {
      profilePatch.rationCardType = "PHH";
      profilePatch.is_bpl = false;
    } else if (/\bapl\b/.test(lower)) {
      profilePatch.rationCardType = "APL";
      profilePatch.is_bpl = false;
    }
  }

  // 6. Bank Aadhaar DBT seeding (guard against cross-topic income-tax / govt-job replies triggering /नहीं/)
  const explicitlyTaxOrGovt =
    /income[- ]?tax|taxpayer|tax payer|आयकर|इनकम टैक्स|सरकारी नौकरी|सरकारी कर्मचारी|govt\s*(?:job|employee)|government\s*(?:job|employee)/.test(lower) &&
    !/आधार|aadhaar|aadhar|बैंक|bank|npci|dbt/.test(lower);

  if (/aadhaar.*link|aadhar.*link|npci|dbt|आधार.*लिंक|सीड|seeded|bank.*aadhaar/.test(lower) || (expectedKey === "isBankAadhaarSeeded" && !explicitlyTaxOrGovt)) {
    if (/नहीं|nahi|not linked|need to link|pending|चाहिए/.test(lower)) {
      profilePatch.isBankAadhaarSeeded = false;
    } else if (/हाँ|han|haan|yes|linked|लिंक है|चालू है|active/.test(lower)) {
      profilePatch.isBankAadhaarSeeded = true;
      profilePatch.has_bank_account = true;
    }
  }

  // 7. Four-wheeler ownership
  if (/चार[- ]?पहिया|four[- ]?wheeler|\bकार\b|\bcar\b|गाड़ी/.test(lower) || expectedKey === "ownsFourWheeler") {
    if (/नहीं|nahi|no\b/.test(lower)) profilePatch.ownsFourWheeler = false;
    else if (/हाँ|han|haan|yes\b|है/.test(lower)) profilePatch.ownsFourWheeler = true;
  }

  // 8. Pucca house
  if (/पक्का मकान|pucca house/.test(lower) || expectedKey === "owns_pucca_house") {
    if (/नहीं|nahi|no\b/.test(lower)) profilePatch.owns_pucca_house = false;
    else if (/हाँ|han|haan|yes\b/.test(lower)) profilePatch.owns_pucca_house = true;
  }

  // 9. EPFO / Pension / LPG / Disability / Marital status
  if (expectedKey === "is_epfo_esic_member" || /epfo|esic/.test(lower)) {
    if (/नहीं|no\b/.test(lower)) profilePatch.is_epfo_esic_member = false;
    else if (/हाँ|yes\b/.test(lower)) profilePatch.is_epfo_esic_member = true;
  }
  if (expectedKey === "has_other_pension" || /दूसरी पेंशन|other.*pension/.test(lower)) {
    if (/नहीं|no\b/.test(lower)) profilePatch.has_other_pension = false;
    else if (/हाँ|yes\b/.test(lower)) profilePatch.has_other_pension = true;
  }
  if (expectedKey === "has_lpg_connection" || /lpg|गैस कनेक्शन/.test(lower)) {
    if (/नहीं|no\b/.test(lower)) profilePatch.has_lpg_connection = false;
    else if (/हाँ|yes\b/.test(lower)) profilePatch.has_lpg_connection = true;
  }
  if (expectedKey === "is_disabled" || /udid|दिव्यांग|40%/.test(lower)) {
    if (/नहीं|no\b/.test(lower)) {
      profilePatch.is_disabled = false;
      profilePatch.disabilityPercent = 0;
    } else if (/हाँ|yes\b|40%\+|प्रमाण पत्र है/.test(lower)) {
      profilePatch.is_disabled = true;
      profilePatch.disabilityPercent = 40;
    }
  }
  if (/विधवा|widow/.test(lower)) profilePatch.maritalStatus = "widow";
  else if (/तलाकशुदा|divorce/.test(lower)) profilePatch.maritalStatus = "divorced";
  else if (/विवाहित|married/.test(lower)) profilePatch.maritalStatus = "married";
  else if (/अविवाहित|single/.test(lower)) profilePatch.maritalStatus = "single";

  // 10. Scheme-scoped yes/no verification answers
  const schemeScopedKeys = new Set([
    "delhi_domicile_confirmed",
    "delhi_school_enrolled",
    "no_repeat_class",
    "min_marks_met",
    "no_overlapping_benefit",
    "documents_confirmed",
  ]);
  if (expectedKey && schemeScopedKeys.has(expectedKey)) {
    const isNegative = /नहीं|nahi|no\b|बाहर|outside|repeating|already receiving|कम हैं|below/i.test(lower);
    const isPositive = /हाँ|han|haan|yes\b|confirmed|पढ़ रहे|उत्तीर्ण|passed|अधिक|above|तैयार|ready/i.test(lower);
    if (isNegative && !/कोई दूसरी.*नहीं|रिपीटर नहीं/.test(lower)) {
      schemeAnswerPatch[expectedKey] = false;
    } else if (isPositive || /कोई दूसरी.*नहीं|रिपीटर नहीं/.test(lower)) {
      schemeAnswerPatch[expectedKey] = true;
    }
  }

  // Allow explicit citizen confirmation of required documents in free text
  if (
    /कागज़ात|दस्तावेज़|documents|docs/i.test(lower) &&
    /हाँ|हैं|तैयार|मौजूद|yes|ready|have/i.test(lower) &&
    !/नहीं|missing|अधूर|बाकी/.test(lower)
  ) {
    schemeAnswerPatch.documents_confirmed = true;
  }

  if (schemeId && Object.keys(schemeAnswerPatch).length > 0) {
    profilePatch.schemeSpecificAnswers = {
      [schemeId]: schemeAnswerPatch,
    };
  }

  return {
    profilePatch,
    ...(Object.keys(schemeAnswerPatch).length > 0 ? { schemeAnswerPatch } : {}),
  };
}
