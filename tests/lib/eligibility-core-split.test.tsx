import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DeepVerdictCard } from "@/components/DeepVerdictCard";
import { evaluateSchemeEligibilityCore } from "@/lib/eligibility-core";
import { evaluateSchemeEligibility } from "@/lib/eligibility-evaluator";
import { findSchemeByIdOrCode, loadAllSchemes } from "@/lib/schemes-loader";
import { auditSchemeDeeply, extractDeepVerifiableCriteria } from "@/lib/scheme-verifier";

describe("Milestone 1: eligibility-core Split & /schemes Bundle Diet", () => {
  it("decouples voice/intake eligibility core from heavy document-guides and labels dictionaries", () => {
    const root = process.cwd();
    const filesToKeepLight = [
      "lib/eligibility-core.ts",
      "lib/intake-state-machine.ts",
      "lib/scheme-verifier.ts",
      "components/VoiceInterview.tsx",
    ];

    for (const rel of filesToKeepLight) {
      const src = readFileSync(join(root, rel), "utf-8");
      expect(src).not.toContain("@/lib/document-guides");
      expect(src).not.toContain("@/lib/document-labels");
    }

    // Full guides must stay wired for /schemes/[id] via eligibility-evaluator.ts
    const evaluatorSrc = readFileSync(join(root, "lib/eligibility-evaluator.ts"), "utf-8");
    expect(evaluatorSrc).toContain("@/lib/document-guides");
    expect(evaluatorSrc).toContain("@/lib/eligibility-core");
  });

  it("matches eligibility verdicts identically between eligibility-core and eligibility-evaluator", () => {
    const all = loadAllSchemes();
    const dl001 = findSchemeByIdOrCode("DL-001", all)!;
    const profile = {
      state: "delhi",
      age: 35,
      gender: "female" as const,
      occupation: ["homemaker"],
      annual_income_inr: 120000,
    };

    const coreAudit = evaluateSchemeEligibilityCore(profile, dl001, all);
    const fullAudit = evaluateSchemeEligibility(profile, dl001, all);

    expect(coreAudit.verdict).toBe(fullAudit.verdict);
    expect(coreAudit.passedCriteria.length).toBe(fullAudit.passedCriteria.length);
    expect(coreAudit.failedCriteria.length).toBe(fullAudit.failedCriteria.length);
    expect(fullAudit.documentReadiness.length).toBe(dl001.documents_required.length);
  });

  it("renders DeepVerdictCard document gaps cleanly with detail-page guide link when guide is omitted", () => {
    const all = loadAllSchemes();
    const upScheme = findSchemeByIdOrCode("UP-001", all)!;
    const criteria = extractDeepVerifiableCriteria(upScheme);
    const schemeAnswers: Record<string, boolean> = {};
    for (const c of criteria) {
      if (c.storageKey && !c.field) {
        schemeAnswers[c.storageKey] = true;
      }
    }

    const audit = auditSchemeDeeply(
      upScheme,
      {
        state: "up",
        age: 17,
        gender: "female",
        occupation: ["student"],
        annual_income_inr: 120000,
        category: "obc",
        is_income_tax_payer: false,
        is_government_employee: false,
        hasGovtEmployeeInFamily: false,
        has_bank_account: true,
        isBankAadhaarSeeded: false,
        residencyYears: 10,
        documentsOwned: [],
        schemeSpecificAnswers: {
          [upScheme.id]: {
            ...schemeAnswers,
            bank_aadhaar_seeded: false,
          },
        },
      },
      all,
      "hi"
    );

    expect(audit.status).toBe("FIXABLE_GAP");
    expect(audit.documentGaps.length).toBeGreaterThan(0);
    render(<DeepVerdictCard audit={audit} language="hi" />);
    expect(screen.getAllByText(/कैसे बनवाएं\?/).length).toBeGreaterThan(0);
  });
});
