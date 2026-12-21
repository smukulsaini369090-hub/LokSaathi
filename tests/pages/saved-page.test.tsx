import "fake-indexeddb/auto";
import { readFileSync } from "fs";
import { join } from "path";
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { LanguageProvider } from "@/components/LanguageContext";
import SavedPage from "@/app/saved/page";
import { saveScheme, getSavedSchemes, clearAllSchemes } from "@/lib/offline";
import { USER_PROFILE_STORAGE_KEY } from "@/lib/storage";
import {
  DOC_CHECKLIST_STORAGE_KEY,
  setDocChecklistItem,
  getDocChecklistMap,
} from "@/lib/doc-checklist";
import type { Scheme } from "@/lib/scheme-types";

const mockSpeak = vi.fn();
const mockStop = vi.fn();

vi.mock("@/hooks/useSpeechSynthesis", () => ({
  useSpeechSynthesis: () => ({
    speak: mockSpeak,
    stop: mockStop,
    isPlaying: false,
    prewarmTTS: vi.fn(),
  }),
}));

const schemeOne: Scheme = {
  id: "dl-pension-test",
  scheme_code: "DL-001",
  jurisdiction: "delhi",
  state: "delhi",
  category: "Pensions & Seniors",
  name: { hi: "दिल्ली वृद्धावस्था पेंशन", en: "Delhi Old Age Pension" },
  benefit: { summary_hi: "₹2,500 माह", summary_en: "₹2,500 / month" },
  eligibility: { must_match_all: [], must_match_none: [] },
  documents_required: [
    "Aadhaar",
    "बैंक पासबुक (आधार एनपीसीआई लिंक)",
    "5-Year Delhi Residence Proof",
  ],
  apply_url: "https://edistrict.delhigovt.nic.in",
  source_url: "https://socialwelfare.delhi.gov.in",
  last_verified: "2026-12-01",
  confidence: "verified",
};

const schemeTwo: Scheme = {
  id: "up-girl-test",
  scheme_code: "UP-002",
  jurisdiction: "up",
  state: "up",
  category: "Education",
  name: { hi: "बालिका शिक्षा छात्रवृत्ति", en: "Girl Education Scholarship" },
  benefit: { summary_hi: "₹12,000 वार्षिक", summary_en: "₹12,000 / yr" },
  eligibility: { must_match_all: [], must_match_none: [] },
  documents_required: [
    "आधार कार्ड",
    "माता-पिता / अभिभावक का आधार कार्ड",
    "Bank Account",
  ],
  apply_url: "https://scholarship.up.gov.in",
  source_url: "https://scholarship.up.gov.in",
  last_verified: "2026-12-01",
  confidence: "verified",
};

describe("/saved Consolidated CSC & Family Document Checklist", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    await clearAllSchemes();
  });

  it("hides consolidated checklist on empty state and keeps heavy document-guides out of /saved imports", async () => {
    render(
      <LanguageProvider>
        <SavedPage />
      </LanguageProvider>
    );

    expect(
      await screen.findByText(/अभी कोई योजना सहेजी नहीं गई है|No Saved Schemes Yet/i)
    ).toBeInTheDocument();
    expect(screen.queryByTestId("saved-doc-checklist")).not.toBeInTheDocument();

    const savedPageSrc = readFileSync(join(process.cwd(), "app/saved/page.tsx"), "utf-8");
    const checklistSrc = readFileSync(
      join(process.cwd(), "components/SavedDocumentChecklist.tsx"),
      "utf-8"
    );
    expect(savedPageSrc).not.toContain("document-guides");
    expect(checklistSrc).not.toContain("document-guides");
  });

  it("deduplicates overlapping docs while preserving Parents vs Applicant holders & NPCI/5-Yr legal qualifiers, persists check/uncheck across reload, speaks summary, and wipes on 2-tap CSC reset", async () => {
    localStorage.setItem(
      USER_PROFILE_STORAGE_KEY,
      JSON.stringify({ state: "delhi", documentsOwned: ["आधार कार्ड"] })
    );
    await saveScheme({
      scheme: schemeOne,
      match_confidence: "high",
      match_reason_hi: "पात्र",
      match_reason_en: "Eligible",
      missing_fields: [],
    });
    await saveScheme({
      scheme: schemeTwo,
      match_confidence: "high",
      match_reason_hi: "पात्र",
      match_reason_en: "Eligible",
      missing_fields: [],
    });

    const firstMount = render(
      <LanguageProvider>
        <SavedPage />
      </LanguageProvider>
    );

    const panel = await screen.findByTestId("saved-doc-checklist");
    expect(panel).toHaveTextContent(/साथ ले जाने वाले कुल दस्तावेज़|All Documents to Carry/i);

    // Total deduplicated items = 5 (aadhaar_self merged across S1+S2, bank_npci_dbt, 5-yr delhi residence, aadhaar_parents, bank_self)
    const rows = screen.getAllByTestId("saved-doc-row");
    expect(rows).toHaveLength(5);

    // Holder badge & legal qualifiers preserved visibly
    expect(panel).toHaveTextContent(/माता-पिता \/ अभिभावक|Parents \/ Guardian/i);
    expect(panel).toHaveTextContent(/आधार-NPCI लिंक \(DBT\)|Aadhaar-NPCI \/ DBT/i);
    expect(panel).toHaveTextContent(/5 वर्ष निवास शर्त|5-Yr Residency/i);

    // Checkmarks: Aadhaar initially ready from profile; uncheck it & verify persistence across remount!
    const checkboxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(checkboxes[0].checked).toBe(true);
    expect(panel).toHaveTextContent(/1 \/ 5 तैयार|1 \/ 5 Ready/i);

    // Check 2nd item, then UNCHECK 1st item
    fireEvent.click(checkboxes[1]);
    fireEvent.click(checkboxes[0]);

    await waitFor(() => {
      const stored = getDocChecklistMap();
      expect(stored["aadhaar_self"]).toBe(false);
      expect(stored["bank_npci_dbt"]).toBe(true);
    });

    firstMount.unmount();

    // Re-mount /saved and verify BOTH check AND uncheck state persisted cleanly
    render(
      <LanguageProvider>
        <SavedPage />
      </LanguageProvider>
    );

    await screen.findByTestId("saved-doc-checklist");
    const reloadedCheckboxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(reloadedCheckboxes[0].checked).toBe(false);
    expect(reloadedCheckboxes[1].checked).toBe(true);

    // TTS readout button speaks unchecked documents needed
    const listenBtn = screen.getByRole("button", {
      name: /दस्तावेज़ सूची सुनें|Listen to document checklist/i,
    });
    expect(listenBtn.className).toContain("min-h-[44px]");
    fireEvent.click(listenBtn);
    expect(mockSpeak).toHaveBeenCalledTimes(1);
    expect(mockSpeak.mock.calls[0][0]).toContain("आधार कार्ड");

    // Direct check-uncheck helper also strips from documentsOwned cleanly
    act(() => {
      setDocChecklistItem("aadhaar_self", true);
    });
    expect(getDocChecklistMap()["aadhaar_self"]).toBe(true);
    act(() => {
      setDocChecklistItem("aadhaar_self", false);
    });
    expect(getDocChecklistMap()["aadhaar_self"]).toBe(false);

    // Explicit 2-tap CSC Switch Citizen clears IndexedDB bookmarks, profile, AND checklist
    const resetBtn = screen.getByTestId("saved-csc-reset-btn");
    expect(resetBtn.className).toContain("min-h-[44px]");
    fireEvent.click(resetBtn);

    const confirmBtn = screen.getByTestId("saved-csc-confirm-btn");
    expect(confirmBtn.className).toContain("min-h-[44px]");
    fireEvent.click(confirmBtn);

    await waitFor(async () => {
      expect((await getSavedSchemes()).length).toBe(0);
    });
    expect(localStorage.getItem(USER_PROFILE_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(DOC_CHECKLIST_STORAGE_KEY)).toBeNull();
    expect(
      await screen.findByText(/अभी कोई योजना सहेजी नहीं गई है|No Saved Schemes Yet/i)
    ).toBeInTheDocument();
  });
});
