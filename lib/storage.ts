/**
 * Local Profile Storage for LokSaathi.
 * Persists non-sensitive demographic profile in localStorage so citizens
 * can audit multiple schemes without repeatedly typing their information.
 *
 * PRIVACY GUARANTEE:
 * - Only stores non-identifiable demographic attributes (state, age, gender, occupation, income, category).
 * - NEVER requests, accepts, or stores Aadhaar, PAN, phone, or bank numbers.
 * - Entirely client-side on the user's phone/browser.
 */

import type { UserProfile } from "@/lib/scheme-matcher";
import { validateProfilePayload } from "@/lib/security";

export const USER_PROFILE_STORAGE_KEY = "loksaathi_user_profile";
export const PROFILE_UPDATED_EVENT = "loksaathi_profile_updated";

const ALLOWED_FIELDS: Array<keyof UserProfile> = [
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

export function mergeUserProfileData(
  existing: Partial<UserProfile>,
  patch: Partial<UserProfile>
): Partial<UserProfile> {
  const sanitizedPatch = validateProfilePayload(patch);
  const merged: Record<string, unknown> = { ...validateProfilePayload(existing) };

  for (const key of ALLOWED_FIELDS) {
    const val = (sanitizedPatch as Record<string, unknown>)[key];
    if (val === undefined || val === null) continue;

    if (key === "documentsOwned" && Array.isArray(val)) {
      const prevDocs = Array.isArray(merged.documentsOwned) ? (merged.documentsOwned as string[]) : [];
      merged.documentsOwned = Array.from(new Set([...prevDocs, ...(val as string[])])).slice(0, 30);
    } else if (key === "schemeSpecificAnswers" && typeof val === "object" && !Array.isArray(val)) {
      const prevMap =
        merged.schemeSpecificAnswers && typeof merged.schemeSpecificAnswers === "object"
          ? (merged.schemeSpecificAnswers as Record<string, Record<string, string | boolean | number>>)
          : {};
      const nextMap: Record<string, Record<string, string | boolean | number>> = { ...prevMap };
      for (const [schemeId, answers] of Object.entries(
        val as Record<string, Record<string, string | boolean | number>>
      )) {
        nextMap[schemeId] = { ...(nextMap[schemeId] || {}), ...answers };
      }
      merged.schemeSpecificAnswers = nextMap;
    } else {
      merged[key] = val;
    }
  }

  return validateProfilePayload(merged);
}

export function getStoredUserProfile(): Partial<UserProfile> {
  if (typeof window === "undefined") return {};

  try {
    const raw = localStorage.getItem(USER_PROFILE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};

    // Filter and validate to strictly allowed, bounded non-sensitive fields
    return validateProfilePayload(parsed);
  } catch (err) {
    console.error("Failed to read stored user profile:", err);
    return {};
  }
}

export function saveStoredUserProfile(profile: Partial<UserProfile>): void {
  if (typeof window === "undefined") return;

  try {
    const existing = getStoredUserProfile();
    const updated = mergeUserProfileData(existing, profile);

    localStorage.setItem(
      USER_PROFILE_STORAGE_KEY,
      JSON.stringify({ _v: 2, updatedAt: Date.now(), ...updated })
    );

    if (typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent(PROFILE_UPDATED_EVENT, { detail: updated }));
    }
  } catch (err) {
    console.error("Failed to save user profile to localStorage:", err);
  }
}

export function clearStoredUserProfile(): void {
  if (typeof window === "undefined") return;

  try {
    localStorage.removeItem(USER_PROFILE_STORAGE_KEY);
    if (typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent(PROFILE_UPDATED_EVENT, { detail: {} }));
    }
  } catch (err) {
    console.error("Failed to clear user profile:", err);
  }
}
