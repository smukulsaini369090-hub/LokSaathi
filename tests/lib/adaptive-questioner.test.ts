import { describe, it, expect } from "vitest";
import {
  categorizeSchemesIntoTiers,
  selectAdaptiveNextQuestion,
  getRemainingChecksCountForScheme,
} from "@/lib/adaptive-questioner";
import { loadAllSchemes } from "@/lib/schemes-loader";
import type { CitizenProfile } from "@/lib/citizen-profile-store";

describe("Adaptive Smart Discovery & Information-Gain Narrower (lib/adaptive-questioner.ts)", () => {
  const allSchemes = loadAllSchemes();

  it("categorizes all 519 schemes cleanly into Ready to Verify, Needs Deep Check, and Not Eligible (with blockers)", () => {
    const profile: CitizenProfile = {
      state: "delhi",
      age: 66,
      gender: "female",
      occupation: ["farmer"],
      annual_income_inr: 150000,
      category: "sc",
    };

    const tiered = categorizeSchemesIntoTiers(profile, allSchemes);
    expect(tiered.totals.totalEvaluated).toBe(519);
    expect(tiered.totals.readyToVerifyCount + tiered.totals.needsDeepCheckCount).toBeGreaterThan(0);
    expect(tiered.totals.notEligibleCount).toBeGreaterThan(0);

    // Not-eligible items must explain exact 1-line blocker (e.g. UP-only / Punjab-only / age / occupation)
    const upOnlyBlocker = tiered.notEligibleWithBlockers.find((b) => b.scheme.state === "up");
    expect(upOnlyBlocker).toBeDefined();
    expect(upOnlyBlocker?.blockerReason_hi.length).toBeGreaterThan(5);
    expect(upOnlyBlocker?.blockerReason_en.length).toBeGreaterThan(5);

    // Every Needs Deep Check item exposes concrete remaining checks count
    if (tiered.needsDeepCheck.length > 0) {
      expect(tiered.needsDeepCheck[0].remainingChecksCount).toBeGreaterThan(0);
    }
  });

  it("picks high-information-gain narrowing question dynamically based on remaining candidate pool", () => {
    // When user is already a UP farmer with core fields, remaining pool splits on landholding / tax / DBT
    const farmerProfile: CitizenProfile = {
      state: "up",
      age: 42,
      gender: "male",
      occupation: ["farmer"],
      annual_income_inr: 120000,
      category: "obc",
    };

    const nextAdaptive = selectAdaptiveNextQuestion(farmerProfile, allSchemes, "hi");
    expect(nextAdaptive).not.toBeNull();
    expect(["land_owned_acres", "is_income_tax_payer", "is_government_employee", "rationCardType", "isBankAadhaarSeeded"]).toContain(
      nextAdaptive!.field
    );
    expect(nextAdaptive!.question_hi.length).toBeGreaterThan(10);
    expect(nextAdaptive!.chips_hi.length).toBeGreaterThanOrEqual(2);
    expect(nextAdaptive!.candidateCount).toBeLessThan(519);
  });

  it("reduces remainingChecksCount cleanly when deep civic answers are added to profile", () => {
    const dl001 = allSchemes.find((s) => s.scheme_code === "DL-001")!;
    const minimal: CitizenProfile = { state: "delhi", age: 16, occupation: ["student"] };
    const enriched: CitizenProfile = {
      ...minimal,
      annual_income_inr: 150000,
      is_income_tax_payer: false,
      is_government_employee: false,
      isBankAadhaarSeeded: true,
    };

    const before = getRemainingChecksCountForScheme(dl001, minimal);
    const after = getRemainingChecksCountForScheme(dl001, enriched);
    expect(after).toBeLessThan(before);
  });
});
