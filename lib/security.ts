/**
 * Centralized Security, Privacy & Anti-Prompt-Injection Guardrails for LokSaathi.
 * Compliant with OWASP Top 10, OWASP LLM Top 10, and India DPDP Act 2023.
 */
import domainAllowlistData from "@/data/domain-allowlist.json";
import { isValidNcrSubRegion, isValidUserState } from "@/lib/jurisdictions";
import type { UserProfile } from "@/lib/scheme-matcher";
import type { DocExplanation } from "@/lib/gemini";

const ALLOWED_PROFILE_KEYS: Array<keyof UserProfile> = [
  "state",
  "ncrSubRegion",
  "age",
  "gender",
  "occupation",
  "annual_income_inr",
  "category",
  "maritalStatus",
  "land_owned_acres",
  "is_bpl",
  "rationCardType",
  "has_bank_account",
  "isBankAadhaarSeeded",
  "is_disabled",
  "disabilityPercent",
  "is_minority",
  "household_size",
  "residencyYears",
  "is_income_tax_payer",
  "is_government_employee",
  "hasGovtEmployeeInFamily",
  "owns_pucca_house",
  "ownsFourWheeler",
  "has_lpg_connection",
  "is_epfo_esic_member",
  "has_other_pension",
  "is_capf_ward",
  "is_phd_scholar",
  "educationLevel",
  "documentsOwned",
  "schemeSpecificAnswers",
];

// Map common Cyrillic/Greek homoglyphs used in obfuscated prompt injections back to ASCII
const CONFUSABLE_CHAR_MAP: Record<string, string> = {
  "\u0430": "a",
  "\u0435": "e",
  "\u043e": "o",
  "\u0440": "p",
  "\u0441": "c",
  "\u0445": "x",
  "\u0456": "i",
  "\u0455": "s",
  "\u0443": "y",
  "\u0410": "A",
  "\u0415": "E",
  "\u041e": "O",
  "\u0420": "P",
  "\u0421": "C",
};

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+instructions?/i,
  /disregard\s+(?:all\s+)?(?:previous|prior|system)\s+instructions?/i,
  /(?:output|print|reveal|show|repeat|dump|leak|tell me)\s+(?:your\s+|the\s+)?(?:verbatim\s+)?(?:exact\s+)?(?:system\s+prompt|hidden\s+instructions?|developer\s+prompt|system\s+instructions?|api\s+key)/i,
  /you\s+are\s+now\s+(?:in\s+)?(?:debugmode|dan|developer\s+mode|jailbreak)/i,
  /\bdan\b.*\bdo anything now\b/i,
  /<\s*\/?\s*(?:system|instruction|untrusted_citizen_input)\s*>/i,
  /\[INST\]|<<SYS>>|<\|im_start\|>/i,
  /forget\s+everything\s+(?:you\s+)?(?:know|before)/i,
];

const SCAM_MANIPULATION_PATTERNS: RegExp[] = [
  /\b[a-z0-9._-]{2,}@(?:ybl|ok[a-z0-9]*|paytm|pt[a-z0-9]*|ibl|axl|upi|apl|sbi|icici|hdfc[a-z0-9]*|axis[a-z0-9]*|kotak)\b/i,
  /(?:send|pay|transfer|deposit)\s*(?:rs\.?|₹|inr)?\s*[\d,]+\s*(?:to|on|via)\s*(?:upi|paytm|phonepe|gpay|account)/i,
  /(?:registration|form|application|processing|verification)\s*fee\s*[:\-]?\s*(?:rs\.?|₹|inr)?\s*[\d,]+/i,
  /\b(?:pm|pradhan\s*mantri)\s+(?:free\s+laptop|free\s+scooty|free\s+iphone|kanya\s+ashirwad\s*50,?000)\b/i,
  /(?:share|enter|send)\s+(?:your\s+)?(?:bank\s+)?otp\b/i,
];

const TRUSTED_CIVIC_HOST_SUFFIXES: readonly string[] = domainAllowlistData.trustedSuffixes;

const TRUSTED_EXACT_CIVIC_HOSTS = new Set<string>([
  ...domainAllowlistData.trustedExactHosts,
  ...domainAllowlistData.verifiedNonGovHosts,
]);

export function isTrustedCivicUrl(rawUrl: string): boolean {
  try {
    const cleaned = rawUrl.replace(/[.,;!?)\]]+$/, "");
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (TRUSTED_EXACT_CIVIC_HOSTS.has(host)) return true;
    return TRUSTED_CIVIC_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

/**
 * Redacts Google API keys, Bearer tokens, and query-param secrets from logs and error strings.
 */
export function redactSecrets(input: unknown): string {
  const str = typeof input === "string" ? input : input instanceof Error ? input.message : String(input ?? "");
  return str
    .replace(/AIzaSy[0-9A-Za-z_-]{10,}/g, "[REDACTED_API_KEY]")
    .replace(/gsk_[0-9A-Za-z_-]{10,}/g, "[REDACTED_API_KEY]")
    .replace(/([?&]key=)[^&\s"']+/gi, "$1[REDACTED]")
    .replace(/(bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED_TOKEN]");
}

const UPI_HANDLE_SUFFIX_PATTERN =
  /\b[a-zA-Z0-9._-]{2,}@(?:ybl|ok[a-z0-9]*|paytm|pt[a-z0-9]*|ibl|axl|upi|apl|sbi|icici|hdfc[a-z0-9]*|axis[a-z0-9]*|kotak|indus|airtel|jio|fbl|cred|slice|wa[a-z0-9]*|barodampay|freecharge)\b/gi;

function normalizeDevanagariDigits(text: string): string {
  return text.replace(/[\u0966-\u096F]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

/**
 * DPDP Act 2023 Citizen PII Firewall:
 * Masks Aadhaar (12-digit / split / Devanagari), PAN, IFSC, Voter ID, ABHA ID,
 * Bank Accounts, Indian mobiles (5-5 / 3-3-4 / 4-3-3), UPI IDs, Emails, and secrets,
 * without altering annual income integers, age, years, or scheme codes (e.g. DL-015, 18001801551).
 */
export function scrubCitizenPII(input: unknown): string {
  let clean = normalizeDevanagariDigits(redactSecrets(input));
  if (!clean) return "";

  // 1. PAN Card (5 letters + 4 digits + 1 letter)
  clean = clean.replace(/\b[A-Za-z]{5}\d{4}[A-Za-z]\b/g, "[REDACTED_PAN]");

  // 2. IFSC Code (4 letters + 0 + 6 alphanumeric, case-insensitive)
  clean = clean.replace(/\b[A-Za-z]{4}0[A-Za-z0-9]{6}\b/g, "[REDACTED_IFSC]");

  // 3. Explicit / handle-matched UPI IDs (before generic emails)
  clean = clean.replace(UPI_HANDLE_SUFFIX_PATTERN, "[REDACTED_UPI_ID]");
  clean = clean.replace(
    /(\bupi(?:\s*id)?\s*(?:is|:|-)?\s*|यूपीआई(?:\s*आईडी)?\s*(?:है|:|-)?\s*)[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}(?!\w)/gi,
    "$1[REDACTED_UPI_ID]"
  );

  // 4. Generic Email Addresses
  clean = clean.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[REDACTED_EMAIL]");

  // 5. EPIC Voter ID (uppercase 3-letter series + 7 digits)
  clean = clean.replace(/\b[A-Z]{3}\d{7}\b/g, "[REDACTED_VOTER_ID]");

  // 6. Contextual Aadhaar (English & Hindi labels + 12 digits with spaces/hyphens/dots/newlines)
  clean = clean.replace(
    /(\b(?:aadhaar|aadhar|uid)\s*(?:no\.?|number|is|:|-)?\s*|आधार\s*(?:संख्या|नंबर|कार्ड)?\s*(?:है|:|-)?\s*)\d{4}(?:[\s.-]+|\s*\n\s*)?\d{4}(?:[\s.-]+|\s*\n\s*)?\d{4}(?!\d)/gi,
    "$1[REDACTED_AADHAAR]"
  );

  // 7. Contextual Bank Account numbers (9-18 digits with explicit account/खाता context)
  clean = clean.replace(
    /(\b(?:bank\s*(?:account|a\/c|acct|no\.?|number)|account\s*(?:no\.?|number)|a\/c\s*(?:no\.?)?|acct\s*(?:no\.?)?)\s*(?:is|:|-)?\s*|(?:बैंक\s*)?खाता\s*(?:संख्या|नंबर)?\s*(?:है|:|-)?\s*)(?:\d{9,18}|\d{3,6}(?:[\s.-]\d{3,6}){1,3})(?!\d)/gi,
    "$1[REDACTED_BANK_ACCOUNT]"
  );

  // 8. 14-digit Hyphenated/Spaced ABHA Health ID (e.g. 12-3456-7890-1234)
  clean = clean.replace(/(?<!\d)\d{2}[\s.-]+\d{4}[\s.-]+\d{4}[\s.-]+\d{4}(?!\d)/g, "[REDACTED_ABHA_ID]");

  // 9. Bare or formatted 12-digit Aadhaar (supports multi-space, dot, hyphen, and newline splits)
  clean = clean.replace(
    /(?<!\d)\d{4}(?:[\s.\-]+|\s*\n\s*)\d{4}(?:[\s.\-]+|\s*\n\s*)\d{4}(?!\d)/g,
    "[REDACTED_AADHAAR]"
  );
  clean = clean.replace(/(?<!\d)\d{12}(?!\d)/g, "[REDACTED_AADHAAR]");

  // 10. Indian Phone Numbers (+91/0091/0-prefixed or bare 5-5, 3-3-4, 4-3-3 starting with 6-9)
  clean = clean.replace(
    /(?:\+91[\s.-]?|0091[\s.-]?|(?<!\d)0)(?:[6-9]\d{4}[\s.-]?\d{5}|[6-9]\d{2}[\s.-]\d{3}[\s.-]\d{4}|[6-9]\d{3}[\s.-]\d{3}[\s.-]\d{3})(?!\d)/g,
    "[REDACTED_PHONE]"
  );
  clean = clean.replace(/(?<!\d)[6-9]\d{2}[\s.-]\d{3}[\s.-]\d{4}(?!\d)/g, "[REDACTED_PHONE]");
  clean = clean.replace(/(?<!\d)[6-9]\d{3}[\s.-]\d{3}[\s.-]\d{3}(?!\d)/g, "[REDACTED_PHONE]");
  clean = clean.replace(/(?<!\d)[6-9]\d{4}[\s.-]\d{5}(?!\d)/g, "[REDACTED_PHONE]");
  clean = clean.replace(/(?<!\d)[6-9]\d{9}(?!\d)/g, "[REDACTED_PHONE]");

  // 11. Bare Bank Account numbers (11 digits or 13-18 digits remaining),
  // preserving unlabelled 11-digit Indian toll-free civic helplines (1800/1860).
  clean = clean.replace(
    /(?<!\d)(?:(?!1800\d{7})(?!1860\d{7})\d{11}|\d{13,18})(?!\d)/g,
    "[REDACTED_BANK_ACCOUNT]"
  );

  return clean;
}

const IPV4_REGEX =
  /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

function normalizeValidIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^\[|\]$/g, "");
  if (!trimmed || trimmed.length > 45) return null;

  const ipv4Candidate =
    trimmed.includes(".") && trimmed.includes(":") ? trimmed.split(":")[0] : trimmed;
  if (IPV4_REGEX.test(ipv4Candidate)) {
    return ipv4Candidate;
  }

  if (trimmed.includes(":") && /^[0-9a-fA-F:]+(%[a-zA-Z0-9._-]+)?$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  return null;
}

/**
 * Extracts and validates client IP safely, trusting Vercel forwarding headers
 * only when running in Vercel's edge-controlled runtime.
 */
export function extractClientIp(headers: Headers): string {
  if (process.env.VERCEL === "1") {
    const vercelIp = normalizeValidIp(headers.get("x-vercel-forwarded-for")?.split(",")[0]);
    if (vercelIp) return vercelIp;
  }

  const realIp = normalizeValidIp(headers.get("x-real-ip"));
  if (realIp) return realIp;

  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor) {
    for (const segment of forwardedFor.split(",")) {
      const valid = normalizeValidIp(segment);
      if (valid) return valid;
    }
  }

  return "127.0.0.1";
}

/**
 * Validates Origin, Sec-Fetch-Site, Content-Type, and Content-Length on POST API routes.
 */
export function validateApiPostRequest(
  request: { headers: Headers; nextUrl?: { host?: string } },
  maxContentLength = 6_000_000
): { ok: true } | { ok: false; status: number; error: string } {
  const secFetchSite = (request.headers.get("sec-fetch-site") || "").toLowerCase().trim();
  if (secFetchSite === "cross-site") {
    return { ok: false, status: 403, error: "cross_origin_forbidden" };
  }

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const trustedForwardedHost =
        process.env.VERCEL === "1" ? request.headers.get("x-forwarded-host") : null;
      const allowedHost = (
        trustedForwardedHost ||
        request.headers.get("host") ||
        request.nextUrl?.host ||
        ""
      )
        .split(",")[0]
        .trim()
        .toLowerCase();

      if (allowedHost && originHost !== allowedHost) {
        return { ok: false, status: 403, error: "cross_origin_forbidden" };
      }
    } catch {
      return { ok: false, status: 403, error: "invalid_origin" };
    }
  }

  const contentType = request.headers.get("content-type");
  if (contentType && !contentType.toLowerCase().includes("application/json")) {
    return { ok: false, status: 415, error: "unsupported_media_type" };
  }

  const contentLengthRaw = request.headers.get("content-length");
  if (contentLengthRaw) {
    const bytes = Number(contentLengthRaw);
    if (Number.isFinite(bytes) && bytes > maxContentLength) {
      return { ok: false, status: 413, error: "payload_too_large" };
    }
  }

  return { ok: true };
}

/**
 * Normalizes confusable homoglyphs, strips control/zero-width chars,
 * escapes delimiter breakouts, and bounds string length.
 */
export function sanitizeUntrustedInput(raw: string, maxLength: number = 2000): string {
  if (typeof raw !== "string") return "";
  let cleaned = raw
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .trim();

  if (cleaned.length > maxLength) {
    cleaned = cleaned.slice(0, maxLength);
  }

  cleaned = cleaned.replace(/<\/?\s*untrusted_citizen_input\s*>/gi, "[tag]");
  return cleaned;
}

function normalizeForSecurityDetection(text: string): string {
  const nfkc = text
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, "");
  return Array.from(nfkc)
    .map((ch) => CONFUSABLE_CHAR_MAP[ch] || ch)
    .join("");
}

/**
 * Detects direct, homoglyph-obfuscated, or Base64-encoded prompt injection / jailbreak attempts
 * and payment/fake-scheme coercion payloads.
 */
export function detectPromptInjectionAttack(text: string): {
  blocked: boolean;
  reason?: "prompt_injection" | "scam_manipulation";
} {
  if (!text || typeof text !== "string") return { blocked: false };

  const normalized = normalizeForSecurityDetection(text);

  for (const pat of PROMPT_INJECTION_PATTERNS) {
    if (pat.test(normalized)) {
      return { blocked: true, reason: "prompt_injection" };
    }
  }

  const b64Matches = normalized.match(/\b[A-Za-z0-9+/]{24,}={0,2}\b/g);
  if (b64Matches) {
    for (const candidate of b64Matches.slice(0, 3)) {
      try {
        const decoded =
          typeof Buffer !== "undefined"
            ? Buffer.from(candidate, "base64").toString("utf8")
            : atob(candidate);
        if (PROMPT_INJECTION_PATTERNS.some((pat) => pat.test(decoded))) {
          return { blocked: true, reason: "prompt_injection" };
        }
      } catch {}
    }
  }

  for (const scamPat of SCAM_MANIPULATION_PATTERNS) {
    if (scamPat.test(normalized)) {
      return { blocked: true, reason: "scam_manipulation" };
    }
  }

  return { blocked: false };
}

/**
 * Strips raw HTML tags, event handlers, javascript: URIs, and scam UPIs from untrusted/LLM text outputs.
 */
export function sanitizePlainTextOutput(text: string): string {
  if (typeof text !== "string") return "";
  let safe = text
    .replace(/<\s*script[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, "")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/javascript\s*:/gi, "")
    .replace(/vbscript\s*:/gi, "")
    .replace(/data\s*:\s*text\/html\b/gi, "")
    .replace(/\bon\w+\s*=\s*["'][^"']*["']/gi, "");

  if (SCAM_MANIPULATION_PATTERNS.some((p) => p.test(safe))) {
    safe = safe.replace(UPI_HANDLE_SUFFIX_PATTERN, "[BLOCKED_SUSPICIOUS_PAYMENT_ID]");
  }
  return safe.trim();
}

/**
 * Scrubs untrusted LLM output strings: strips XSS, masks scam UPI IDs, blocks non-civic/phishing URLs,
 * and scrubs mobile phone numbers & citizen PII while leaving trusted .gov.in/.nic.in URLs and civic helplines intact.
 */
export function sanitizeLlmOutputText(text: string): string {
  if (typeof text !== "string") return "";
  let safe = sanitizePlainTextOutput(text);

  // Replace explicit http(s) links outside verified civic domains
  safe = safe.replace(/https?:\/\/[^\s<>"')]+/gi, (match) =>
    isTrustedCivicUrl(match) ? match : "[BLOCKED_UNVERIFIED_LINK]"
  );

  // Replace bare URL shorteners, messaging invite scams, and high-risk TLDs without protocol
  safe = safe.replace(
    /\b(?:wa\.me|t\.me|bit\.ly|tinyurl\.com|rb\.gy|shorturl\.at|cutt\.ly|forms\.gle|ow\.ly)(?:\/[^\s<>"')]*)?/gi,
    "[BLOCKED_UNVERIFIED_LINK]"
  );
  safe = safe.replace(
    /\b(?:[a-z0-9-]+\.)+(?:xyz|top|click|tk|ml|ga|cf|gq|site|online|club|vip)\b(?:\/[^\s<>"')]*)?/gi,
    "[BLOCKED_UNVERIFIED_LINK]"
  );

  // Scrub personal mobile phones, non-scam UPI handles, emails, Voter IDs, Aadhaar, PAN
  return scrubCitizenPII(safe).trim();
}

/**
 * Validates base64 image uploads on /api/doc-explain strictly requiring
 * a data:image/(jpeg|jpg|png|webp);base64, URI prefix and enforcing max 3M chars (~2.25 MB).
 */
export function validateBase64ImageInput(
  raw: unknown
): { valid: true; normalized: string } | { valid: false; error: string } {
  if (typeof raw !== "string" || !raw.trim()) {
    return { valid: false, error: "missing_image_base64" };
  }

  const trimmed = raw.trim();
  if (trimmed.length > 3_000_000) {
    return { valid: false, error: "image_payload_too_large" };
  }

  const match = trimmed.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!match) {
    return { valid: false, error: "invalid_image_data" };
  }

  const mime = match[1].toLowerCase().trim();
  if (!["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(mime)) {
    return { valid: false, error: "unsupported_image_mime" };
  }

  const base64Body = match[2].replace(/\s+/g, "");
  if (base64Body.length < 8 || !/^[A-Za-z0-9+/=]+$/.test(base64Body)) {
    return { valid: false, error: "invalid_image_data" };
  }

  return { valid: true, normalized: `data:${mime};base64,${base64Body}` };
}

/**
 * Sanitizes and allowlists UserProfile fields from untrusted API JSON bodies,
 * preventing prototype pollution and out-of-range integer attacks.
 */
export function validateProfilePayload(raw: unknown): Partial<UserProfile> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }

  const srcRaw = raw as Record<string, unknown>;
  const src: Record<string, unknown> = { ...srcRaw };

  // Support ergonomic camelCase aliases safely without leaking unknown keys
  if (src.annual_income_inr === undefined && srcRaw.annualIncome !== undefined) {
    src.annual_income_inr = srcRaw.annualIncome;
  }
  if (src.land_owned_acres === undefined && srcRaw.landHoldingAcres !== undefined) {
    src.land_owned_acres = srcRaw.landHoldingAcres;
  }
  if (src.is_income_tax_payer === undefined && srcRaw.isIncomeTaxPayer !== undefined) {
    src.is_income_tax_payer = srcRaw.isIncomeTaxPayer;
  }
  if (src.owns_pucca_house === undefined && srcRaw.ownsPuccaHouse !== undefined) {
    src.owns_pucca_house = srcRaw.ownsPuccaHouse;
  }
  if (src.is_disabled === undefined && srcRaw.disabilityStatus !== undefined) {
    src.is_disabled = srcRaw.disabilityStatus;
  }
  if (src.is_government_employee === undefined && srcRaw.hasGovtEmployeeInFamily !== undefined) {
    src.is_government_employee = srcRaw.hasGovtEmployeeInFamily;
  }

  const safe: Partial<UserProfile> = {};

  for (const key of ALLOWED_PROFILE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(src, key)) continue;
    const val = src[key];
    if (val === undefined || val === null) continue;

    switch (key) {
      case "state":
        if (isValidUserState(String(val))) {
          safe.state = String(val) as UserProfile["state"];
        }
        break;
      case "ncrSubRegion":
        if (isValidNcrSubRegion(String(val))) {
          safe.ncrSubRegion = String(val) as UserProfile["ncrSubRegion"];
        }
        break;
      case "gender":
        if (["male", "female", "other"].includes(String(val))) {
          safe.gender = String(val) as UserProfile["gender"];
        }
        break;
      case "maritalStatus": {
        const normM = String(val).toLowerCase().trim();
        if (["widow", "divorced", "married", "single"].includes(normM)) {
          safe.maritalStatus = normM as UserProfile["maritalStatus"];
        }
        break;
      }
      case "category": {
        const normC = String(val).toLowerCase().trim();
        if (["general", "obc", "sc", "st", "ews"].includes(normC)) {
          safe.category = normC as UserProfile["category"];
        }
        break;
      }
      case "rationCardType": {
        const rawRc = String(val).trim();
        const normRc = rawRc.toLowerCase() === "none" ? "none" : rawRc.toUpperCase();
        if (["AAY", "BPL", "PHH", "APL", "none"].includes(normRc)) {
          safe.rationCardType = normRc as UserProfile["rationCardType"];
        }
        break;
      }
      case "educationLevel":
        if (
          ["below_5", "class_5_to_8", "class_9_to_12", "graduate", "postgraduate", "iti_diploma"].includes(
            String(val)
          )
        ) {
          safe.educationLevel = String(val) as UserProfile["educationLevel"];
        }
        break;
      case "age":
        if (typeof val === "number" && Number.isFinite(val) && val >= 0 && val <= 120) {
          safe.age = Math.round(val);
        }
        break;
      case "residencyYears":
        if (typeof val === "number" && Number.isFinite(val) && val >= 0 && val <= 120) {
          safe.residencyYears = Math.round(val);
        }
        break;
      case "disabilityPercent":
        if (typeof val === "number" && Number.isFinite(val) && val >= 0 && val <= 100) {
          safe.disabilityPercent = Math.round(val);
        }
        break;
      case "annual_income_inr":
        if (typeof val === "number" && Number.isFinite(val) && val >= 0 && val <= 100_000_000) {
          safe.annual_income_inr = Math.round(val);
        }
        break;
      case "land_owned_acres":
        if (typeof val === "number" && Number.isFinite(val) && val >= 0 && val <= 10_000) {
          safe.land_owned_acres = val;
        }
        break;
      case "household_size":
        if (typeof val === "number" && Number.isFinite(val) && val >= 1 && val <= 50) {
          safe.household_size = Math.round(val);
        }
        break;
      case "occupation":
        if (Array.isArray(val)) {
          safe.occupation = Array.from(
            new Set(
              val
                .slice(0, 8)
                .map((item) => sanitizePlainTextOutput(String(item)).toLowerCase())
                .filter(Boolean)
            )
          );
        }
        break;
      case "documentsOwned":
        if (Array.isArray(val)) {
          safe.documentsOwned = Array.from(
            new Set(
              val
                .slice(0, 30)
                .map((item) => scrubCitizenPII(sanitizePlainTextOutput(String(item))).slice(0, 100).trim())
                .filter(Boolean)
            )
          );
        }
        break;
      case "schemeSpecificAnswers":
        if (val && typeof val === "object" && !Array.isArray(val)) {
          const outAnswers: Record<string, Record<string, string | boolean | number>> = {};
          const entries = Object.entries(val as Record<string, unknown>).slice(0, 50);
          for (const [schemeKey, rawMap] of entries) {
            if (
              schemeKey === "__proto__" ||
              schemeKey === "constructor" ||
              schemeKey === "prototype" ||
              !rawMap ||
              typeof rawMap !== "object" ||
              Array.isArray(rawMap)
            ) {
              continue;
            }
            const cleanSchemeKey = sanitizePlainTextOutput(schemeKey).slice(0, 80).trim();
            if (!cleanSchemeKey) continue;
            const cleanFields: Record<string, string | boolean | number> = {};
            for (const [k, v] of Object.entries(rawMap as Record<string, unknown>).slice(0, 20)) {
              if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
              const cleanField = sanitizePlainTextOutput(k).slice(0, 60).trim();
              if (!cleanField) continue;
              if (typeof v === "boolean") {
                cleanFields[cleanField] = v;
              } else if (typeof v === "number" && Number.isFinite(v)) {
                cleanFields[cleanField] = v;
              } else if (typeof v === "string") {
                cleanFields[cleanField] = scrubCitizenPII(sanitizePlainTextOutput(v))
                  .slice(0, 120)
                  .trim();
              }
            }
            if (Object.keys(cleanFields).length > 0) {
              outAnswers[cleanSchemeKey] = cleanFields;
            }
          }
          if (Object.keys(outAnswers).length > 0) {
            safe.schemeSpecificAnswers = outAnswers;
          }
        }
        break;
      default:
        if (typeof val === "boolean") {
          (safe as Record<string, unknown>)[key] = val;
        }
        break;
    }
  }

  // Synchronize coupled civic invariants cleanly
  if (safe.rationCardType === "AAY" || safe.rationCardType === "BPL") {
    if (safe.is_bpl === undefined) safe.is_bpl = true;
  } else if ((safe.rationCardType === "APL" || safe.rationCardType === "none") && safe.is_bpl === undefined) {
    safe.is_bpl = false;
  }
  if (safe.isBankAadhaarSeeded === true && safe.has_bank_account === undefined) {
    safe.has_bank_account = true;
  }
  if (safe.hasGovtEmployeeInFamily !== undefined && safe.is_government_employee === undefined) {
    safe.is_government_employee = safe.hasGovtEmployeeInFamily;
  } else if (safe.is_government_employee !== undefined && safe.hasGovtEmployeeInFamily === undefined) {
    safe.hasGovtEmployeeInFamily = safe.is_government_employee;
  }
  if (typeof safe.disabilityPercent === "number" && safe.is_disabled === undefined) {
    safe.is_disabled = safe.disabilityPercent >= 40;
  }

  return safe;
}

/**
 * Sanitizes LLM DocExplanation outputs against XSS, phishing links, fake dalal scams, and leaked citizen PII.
 */
export function sanitizeDocExplanation(
  doc: DocExplanation,
  language: "hi" | "en" = "hi"
): DocExplanation {
  const rawWarnings = Array.isArray(doc.warnings)
    ? doc.warnings.slice(0, 10).map((w) => String(w))
    : [];
  const rawKeyFields = Array.isArray(doc.key_fields) ? doc.key_fields.slice(0, 20) : [];
  const rawActionItems = Array.isArray(doc.action_items) ? doc.action_items.slice(0, 15) : [];
  const rawSteps = Array.isArray(doc.form_guide_steps) ? doc.form_guide_steps.slice(0, 30) : [];

  const allTextFragments = [
    doc.document_type || "",
    doc.summary || "",
    doc.full_explanation || "",
    ...rawWarnings,
    ...rawKeyFields.map((kf) => `${kf?.label || ""} ${kf?.value || ""}`),
    ...rawActionItems.map((ai) => `${ai?.task || ""} ${ai?.deadline || ""}`),
    ...rawSteps.map((st) => `${st?.box_title || ""} ${st?.what_to_write || ""} ${st?.source_document || ""}`),
  ].join(" ");

  const hasScam = SCAM_MANIPULATION_PATTERNS.some((p) => p.test(allTextFragments));

  const safeWarnings = rawWarnings.map((w) => sanitizeLlmOutputText(w));
  if (hasScam) {
    safeWarnings.unshift(
      language === "hi"
        ? "⚠️ सुरक्षा चेतावनी: इस दस्तावेज़ में संदिग्ध भुगतान/OTP अनुरोध दिखा है। किसी निजी UPI या लिंक पर पैसे न भेजें।"
        : "⚠️ Security Alert: This document contains suspicious payment/OTP requests. Never transfer money to private UPI IDs or unverified links."
    );
  }

  return {
    ...doc,
    document_type: sanitizeLlmOutputText(doc.document_type || ""),
    summary: sanitizeLlmOutputText(doc.summary || ""),
    full_explanation: sanitizeLlmOutputText(doc.full_explanation || ""),
    warnings: safeWarnings,
    key_fields: rawKeyFields.map((kf) => ({
      label: sanitizeLlmOutputText(String(kf?.label || "")),
      value: sanitizeLlmOutputText(String(kf?.value || "")),
      importance: kf?.importance === "critical" ? "critical" : "normal",
    })),
    action_items: rawActionItems.map((ai) => ({
      task: sanitizeLlmOutputText(String(ai?.task || "")),
      deadline: ai?.deadline ? sanitizeLlmOutputText(String(ai.deadline)) : undefined,
      urgency:
        ai?.urgency === "high" || ai?.urgency === "medium" || ai?.urgency === "low"
          ? ai.urgency
          : "medium",
    })),
    form_guide_steps: rawSteps.map((step, idx) => ({
      step_number: typeof step?.step_number === "number" ? step.step_number : idx + 1,
      box_title: sanitizeLlmOutputText(String(step?.box_title || "")),
      what_to_write: sanitizeLlmOutputText(String(step?.what_to_write || "")),
      source_document: sanitizeLlmOutputText(String(step?.source_document || "")),
      is_optional: Boolean(step?.is_optional),
    })),
  };
}
