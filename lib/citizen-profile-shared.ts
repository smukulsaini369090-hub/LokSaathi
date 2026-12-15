import type { UserProfile } from "@/lib/scheme-matcher";

export type CitizenProfile = Partial<UserProfile>;

/**
 * Checks whether a demographic, civic-exclusion, or scheme-specific criterion is already
 * answered in the live citizen profile so LokSaathi NEVER asks redundant questions.
 *
 * Strictly isomorphic (safe for both Node Server Route Handlers and Client Components).
 */
export function isFieldKnownInProfile(
  profile: CitizenProfile | null | undefined,
  field: string,
  schemeId?: string
): boolean {
  if (!profile || !field) return false;

  if (schemeId && profile.schemeSpecificAnswers?.[schemeId]?.[field] !== undefined) {
    return true;
  }

  const record = profile as Record<string, unknown>;
  const val = record[field];
  if (val !== undefined && val !== null) {
    if (Array.isArray(val)) return val.length > 0;
    if (typeof val === "string") return val.trim().length > 0;
    return true;
  }

  // Coupled field inference checks
  if (field === "is_bpl" && profile.rationCardType !== undefined) return true;
  if (field === "has_bank_account" && profile.isBankAadhaarSeeded !== undefined) return true;
  if (
    (field === "is_government_employee" && profile.hasGovtEmployeeInFamily !== undefined) ||
    (field === "hasGovtEmployeeInFamily" && profile.is_government_employee !== undefined)
  ) {
    return true;
  }
  if (field === "is_disabled" && typeof profile.disabilityPercent === "number") return true;

  return false;
}
