import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import {
  getCitizenProfile,
  saveCitizenProfile,
  clearCitizenProfile,
  useCitizenProfile,
  isFieldKnownInProfile,
} from "@/lib/citizen-profile-store";
import { USER_PROFILE_STORAGE_KEY } from "@/lib/storage";
import { eraseAllLocalUserData } from "@/lib/preferences";

describe("Unified Live-Synced Citizen Profile Store (lib/citizen-profile-store.ts)", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("recovers safely from corrupt JSON or wrong types without throwing", () => {
    localStorage.setItem(USER_PROFILE_STORAGE_KEY, "{corrupt_json!!!");
    expect(getCitizenProfile()).toEqual({});

    localStorage.setItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(["array-not-object"]));
    expect(getCitizenProfile()).toEqual({});
  });

  it("normalizes rich deep civic attributes, coupled flags, and merges schemeSpecificAnswers deeply", () => {
    const first = saveCitizenProfile({
      state: "delhi",
      ncrSubRegion: "delhi_nct",
      age: 64,
      residencyYears: 12,
      rationCardType: "BPL",
      isBankAadhaarSeeded: true,
      documentsOwned: ["आधार कार्ड", "राशन कार्ड"],
      schemeSpecificAnswers: {
        "dl-001": { enrolled_delhi_school: true },
      },
    });

    expect(first.state).toBe("delhi");
    expect(first.residencyYears).toBe(12);
    expect(first.rationCardType).toBe("BPL");
    expect(first.is_bpl).toBe(true);
    expect(first.isBankAadhaarSeeded).toBe(true);
    expect(first.has_bank_account).toBe(true);
    expect(first.schemeSpecificAnswers?.["dl-001"]?.enrolled_delhi_school).toBe(true);

    // Updating another scheme or field MUST preserve existing answers & documents without duplicates
    const second = saveCitizenProfile({
      isIncomeTaxPayer: false,
      hasGovtEmployeeInFamily: false,
      ownsFourWheeler: false,
      maritalStatus: "widow",
      documentsOwned: ["राशन कार्ड", "निवास प्रमाण पत्र"],
      schemeSpecificAnswers: {
        "pm-kisan": { cult_land_verified: true },
      },
    } as Record<string, unknown>);

    expect(second.is_income_tax_payer).toBe(false);
    expect(second.is_government_employee).toBe(false);
    expect(second.ownsFourWheeler).toBe(false);
    expect(second.maritalStatus).toBe("widow");
    expect(second.documentsOwned).toEqual(["आधार कार्ड", "राशन कार्ड", "निवास प्रमाण पत्र"]);
    expect(second.schemeSpecificAnswers?.["dl-001"]?.enrolled_delhi_school).toBe(true);
    expect(second.schemeSpecificAnswers?.["pm-kisan"]?.cult_land_verified).toBe(true);
  });

  it("live-syncs across multiple mounted components/hooks and supports zero-redundant-question checks", () => {
    const hookA = renderHook(() => useCitizenProfile());
    const hookB = renderHook(() => useCitizenProfile());

    expect(hookA.result.current.profile).toEqual({});
    expect(hookB.result.current.profile).toEqual({});

    act(() => {
      hookA.result.current.updateProfile({
        state: "up",
        annual_income_inr: 120000,
        rationCardType: "AAY",
        schemeSpecificAnswers: { "up-022": { girl_child_count: 1 } },
      });
    });

    // Live synced to hookB immediately
    expect(hookB.result.current.profile.state).toBe("up");
    expect(hookB.result.current.profile.annual_income_inr).toBe(120000);
    expect(hookB.result.current.profile.rationCardType).toBe("AAY");
    expect(isFieldKnownInProfile(hookB.result.current.profile, "state")).toBe(true);
    expect(isFieldKnownInProfile(hookB.result.current.profile, "is_bpl")).toBe(true);
    expect(isFieldKnownInProfile(hookB.result.current.profile, "girl_child_count", "up-022")).toBe(true);
    expect(isFieldKnownInProfile(hookB.result.current.profile, "land_owned_acres")).toBe(false);

    act(() => {
      clearCitizenProfile();
    });
    expect(hookA.result.current.profile).toEqual({});
    expect(hookB.result.current.profile).toEqual({});
  });

  it("strips PII if accidentally passed into documentsOwned or schemeSpecificAnswers and wipes cleanly via DPDP erase", async () => {
    saveCitizenProfile({
      state: "haryana",
      documentsOwned: ["Aadhaar 2345 6789 0123", "PPP ID"],
      schemeSpecificAnswers: {
        "hr-015": { note: "Call 9876543210 or PAN ABCDE1234F" },
      },
    });

    const loaded = getCitizenProfile();
    expect(loaded.documentsOwned?.[0]).not.toContain("2345 6789 0123");
    expect(String(loaded.schemeSpecificAnswers?.["hr-015"]?.note)).not.toContain("9876543210");
    expect(String(loaded.schemeSpecificAnswers?.["hr-015"]?.note)).not.toContain("ABCDE1234F");

    await eraseAllLocalUserData();
    expect(getCitizenProfile()).toEqual({});
    expect(localStorage.getItem(USER_PROFILE_STORAGE_KEY)).toBeNull();
  });
});
