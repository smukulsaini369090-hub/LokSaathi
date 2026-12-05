import "fake-indexeddb/auto";
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { metadata as layoutMetadata } from "@/app/layout";
import { generateMetadata } from "@/app/schemes/[id]/page";
import { SchemeCard } from "@/components/SchemeCard";
import { SchemeDetailClient } from "@/components/SchemeDetailClient";
import { LanguageProvider } from "@/components/LanguageContext";
import type { Scheme } from "@/lib/scheme-types";

vi.mock("@/hooks/useSpeechSynthesis", () => ({
  useSpeechSynthesis: () => ({
    speak: vi.fn(),
    stop: vi.fn(),
    isPlaying: false,
    isSupported: true,
    prewarmTTS: vi.fn(),
  }),
}));

const sampleScheme: Scheme = {
  id: "pm-kisan",
  scheme_code: "IN-001",
  name: { hi: "पीएम-किसान", en: "PM-KISAN" },
  last_verified: "2026-11-28",
  source_url: "https://pmkisan.gov.in",
  apply_url: "https://pmkisan.gov.in",
  eligibility: {
    must_match_all: [{ field: "occupation", operator: "includes", value: ["farmer"] }],
    must_match_none: [],
  },
  benefit: { summary_hi: "₹6,000 प्रति वर्ष", summary_en: "₹6,000 per year" },
  documents_required: ["आधार कार्ड", "बैंक खाता पासबुक"],
  deadline: "31 March 2027",
  confidence: "verified",
};

describe("Sprint 3: WhatsApp Sharing, OpenGraph Metadata, Canonicals & Touch Targets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("does not leak root canonical '/' from RootLayout and generates scheme-specific canonical + WhatsApp OG tags", async () => {
    expect((layoutMetadata as any).alternates?.canonical).toBeUndefined();

    const dlMeta = await generateMetadata({ params: Promise.resolve({ id: "DL-001" }) });
    expect((dlMeta.alternates as any)?.canonical).toMatch(/^\/schemes\//);
    expect((dlMeta.openGraph as any)?.siteName).toBe("LokSaathi (लोकसाथी)");
    expect((dlMeta.openGraph as any)?.locale).toBe("hi_IN");

    const redirectMeta = await generateMetadata({
      params: Promise.resolve({ id: "delhi-ladli-scheme" }),
    });
    expect(redirectMeta.openGraph).toBeDefined();
    expect(redirectMeta.twitter).toBeDefined();
    expect((redirectMeta.openGraph as any)?.title).toContain("Ladli");
  });

  it("translates documents_required cleanly in English WhatsApp share and keeps >=44px icon/action targets on SchemeCard", () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    localStorage.setItem("loksaathi_lang", "en");

    render(
      <LanguageProvider>
        <SchemeCard
          language="en"
          match={{
            scheme: sampleScheme,
            match_confidence: "high",
            match_reason_hi: "पात्र",
            match_reason_en: "Eligible",
            missing_fields: [],
          }}
        />
      </LanguageProvider>
    );

    const listenBtn = screen.getByRole("button", { name: /Listen to scheme/i });
    const saveBtn = screen.getByRole("button", { name: /Save scheme offline/i });
    const shareBtn = screen.getByRole("button", { name: /Share on WhatsApp/i });

    expect(listenBtn.className).toContain("min-h-[44px]");
    expect(listenBtn.className).toContain("min-w-[44px]");
    expect(saveBtn.className).toContain("min-h-[44px]");
    expect(saveBtn.className).toContain("min-w-[44px]");
    expect(shareBtn.className).toContain("min-h-[44px]");

    fireEvent.click(shareBtn);
    expect(openSpy).toHaveBeenCalledTimes(1);
    const sharedUrl = decodeURIComponent(String(openSpy.mock.calls[0][0]));
    expect(sharedUrl).toContain("Aadhaar Card");
    expect(sharedUrl).not.toContain("आधार कार्ड");
    openSpy.mockRestore();
  });

  it("renders scheme.deadline cleanly in SchemeDetailClient when present", () => {
    render(
      <LanguageProvider>
        <SchemeDetailClient scheme={sampleScheme} alternativeSchemes={[]} />
      </LanguageProvider>
    );

    expect(screen.getByText(/31 March 2027/)).toBeInTheDocument();
  });
});
