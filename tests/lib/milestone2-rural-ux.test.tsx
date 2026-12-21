import "fake-indexeddb/auto";
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/LanguageContext";
import { StatePicker } from "@/components/StatePicker";
import { SchemeCard } from "@/components/SchemeCard";
import { OfflineSchemeFallback } from "@/components/OfflineSchemeFallback";
import { EligibilityChecker } from "@/components/EligibilityChecker";
import { VoiceInterview } from "@/components/VoiceInterview";
import SchemesPage from "@/app/schemes/page";
import { GET as schemesApiGet } from "@/app/api/schemes/route";
import { resetClientPacksCache } from "@/lib/client-packs";
import { getSavedSchemes, clearAllSchemes, saveScheme } from "@/lib/offline";
import { USER_PROFILE_STORAGE_KEY } from "@/lib/storage";
import {
  resetSearchIndexCache,
  searchSchemesCatalog,
  warmSearchIndex,
} from "@/lib/scheme-search";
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

vi.mock("@/hooks/useVoiceRecorder", () => ({
  useVoiceRecorder: () => ({
    isRecording: false,
    isSupported: false,
    error: null,
    audioBlob: null,
    mimeType: "audio/webm",
    startRecording: vi.fn(),
    stopRecording: vi.fn(),
    clearAudio: vi.fn(),
  }),
}));

const sampleSlimCentral: Scheme = {
  id: "pm-kisan",
  scheme_code: "IN-041",
  jurisdiction: "central",
  category: "Agriculture & Animal Husbandry",
  name: { hi: "पीएम-किसान योजना", en: "PM-KISAN Scheme" },
  benefit: { summary_hi: "₹6,000 प्रति वर्ष", summary_en: "₹6,000 per year" },
  eligibility: {
    must_match_all: [{ field: "occupation", operator: "includes", value: ["farmer"] }],
    must_match_none: [],
  },
  documents_required: ["आधार कार्ड"],
  localized_docs: { hi: ["आधार कार्ड"], en: ["Aadhaar Card"] },
  last_verified: "2026-12-01",
  source_url: "https://pmkisan.gov.in",
  apply_url: "https://pmkisan.gov.in",
  confidence: "verified",
};

const sampleSlimDelhi: Scheme = {
  id: "delhi-old-age-pension",
  scheme_code: "DL-029",
  jurisdiction: "delhi",
  state: "delhi",
  category: "Pensions & Seniors",
  name: { hi: "दिल्ली वृद्धावस्था पेंशन", en: "Delhi Old Age Pension" },
  benefit: { summary_hi: "₹2,500 प्रति माह", summary_en: "₹2,500 per month" },
  eligibility: {
    must_match_all: [
      { field: "state", operator: "eq", value: "delhi" },
      { field: "age", operator: "gte", value: 60 },
    ],
    must_match_none: [],
  },
  documents_required: ["आधार कार्ड"],
  localized_docs: { hi: ["आधार कार्ड"], en: ["Aadhaar Card"] },
  last_verified: "2026-12-01",
  source_url: "https://edistrict.delhigovt.nic.in",
  apply_url: "https://edistrict.delhigovt.nic.in",
  confidence: "verified",
};

const sampleHaryanaScheme: Scheme = {
  id: "haryana-lado-lakshmi",
  scheme_code: "HR-032",
  jurisdiction: "haryana",
  state: "haryana",
  category: "Women & Girl Child",
  name: { hi: "लाडो लक्ष्मी योजना (हरियाणा)", en: "Lado Lakshmi Yojana Haryana" },
  benefit: { summary_hi: "₹2,100 प्रति माह", summary_en: "₹2,100 per month" },
  eligibility: {
    must_match_all: [{ field: "state", operator: "eq", value: "haryana" }],
    must_match_none: [],
  },
  documents_required: ["आधार कार्ड"],
  last_verified: "2026-12-01",
  source_url: "https://saralharyana.gov.in",
  apply_url: "https://saralharyana.gov.in",
  confidence: "verified",
};

describe("Milestone 2: D3 Rural Catalog, Sync/Async Orama, Offline Summary Mode & D4 State Picker", () => {
  const originalFetch = global.fetch;

  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    resetClientPacksCache();
    resetSearchIndexCache();
    await clearAllSchemes();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete (globalThis as Record<string, unknown>).caches;
  });

  it("supports State+Central, State Only, and Central Only filtering + async warmSearchIndex dedup without DOCUMENT_ALREADY_EXISTS", async () => {
    const pool = [sampleSlimCentral, sampleSlimDelhi, sampleHaryanaScheme];

    // Incremental async warming with overlapping chunks MUST not throw DOCUMENT_ALREADY_EXISTS
    await warmSearchIndex([sampleSlimCentral, sampleSlimDelhi]);
    await warmSearchIndex([sampleSlimDelhi, sampleHaryanaScheme, sampleSlimCentral]);

    const delhiPlusCentral = searchSchemesCatalog(
      pool,
      "",
      "delhi",
      "all",
      "state_plus_central"
    );
    expect(delhiPlusCentral.map((s) => s.id).sort()).toEqual([
      "delhi-old-age-pension",
      "pm-kisan",
    ]);

    const delhiOnly = searchSchemesCatalog(pool, "", "delhi", "all", "state_only");
    expect(delhiOnly.map((s) => s.id)).toEqual(["delhi-old-age-pension"]);

    const centralOnly = searchSchemesCatalog(pool, "", "delhi", "all", "central_only");
    expect(centralOnly.map((s) => s.id)).toEqual(["pm-kisan"]);

    // Synchronous search on already warmed & deduplicated index works immediately
    const syncHits = searchSchemesCatalog(pool, "kishan", "delhi", "all", "state_plus_central");
    expect(syncHits.map((s) => s.id)).toContain("pm-kisan");
  });

  it("caps All-States progressive pack loading to concurrency <= 2 and surfaces per-state retry badges on failure", async () => {
    const manifest = {
      version: 1,
      totalSchemes: 519,
      lookupSlugs: { file: "lookup-slugs.1111aaaa.json", hash: "1111aaaa", count: 2, rawBytes: 40, gzipBytes: 30 },
      packs: {
        central: { file: "central.11111111.json", count: 1, hash: "11111111", rawBytes: 100, gzipBytes: 50 },
        delhi: { file: "delhi.22222222.json", count: 1, hash: "22222222", rawBytes: 100, gzipBytes: 50 },
        haryana: { file: "haryana.33333333.json", count: 1, hash: "33333333", rawBytes: 100, gzipBytes: 50 },
        up: { file: "up.44444444.json", count: 1, hash: "44444444", rawBytes: 100, gzipBytes: 50 },
        punjab: { file: "punjab.55555555.json", count: 1, hash: "55555555", rawBytes: 100, gzipBytes: 50 },
      },
    };

    let activePackRequests = 0;
    let maxConcurrentPacks = 0;
    let punjabFailOnce = true;

    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/packs/manifest.json") {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url.startsWith("/packs/")) {
        activePackRequests += 1;
        maxConcurrentPacks = Math.max(maxConcurrentPacks, activePackRequests);
        await new Promise((r) => setTimeout(r, 15));
        activePackRequests -= 1;

        if (url.includes("punjab.") && punjabFailOnce) {
          punjabFailOnce = false;
          return new Response("Server Error", { status: 500 });
        }
        if (url.includes("central.")) return new Response(JSON.stringify([sampleSlimCentral]), { status: 200 });
        if (url.includes("delhi.")) return new Response(JSON.stringify([sampleSlimDelhi]), { status: 200 });
        if (url.includes("haryana.")) return new Response(JSON.stringify([sampleHaryanaScheme]), { status: 200 });
        if (url.includes("up.")) return new Response(JSON.stringify([]), { status: 200 });
        if (url.includes("punjab.")) return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    render(
      <LanguageProvider>
        <SchemesPage />
      </LanguageProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /सभी योजनाएं|All Schemes/i }));
    await screen.findByText(/पीएम-किसान योजना/i);

    fireEvent.click(screen.getByRole("button", { name: /सभी राज्य \/ केंद्र|All States \/ Central/i }));

    // Retry badge appears for Punjab without blocking remaining packs
    const retryBtn = await screen.findByRole("button", {
      name: /पंजाब लोड नहीं हुआ|Punjab failed/i,
    });
    expect(maxConcurrentPacks).toBeLessThanOrEqual(2);

    // Retry Punjab individually
    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /पंजाब लोड नहीं हुआ|Punjab failed/i })
      ).not.toBeInTheDocument();
    });
  });

  it("hydrates full scheme via /api/schemes?id=<id> when bookmarking a slim card online", async () => {
    const res = await schemesApiGet(new Request("http://localhost:3000/api/schemes?id=DL-001"));
    expect(res.status).toBe(200);
    const apiJson = await res.json();
    expect(apiJson.scheme.scheme_code).toBe("DL-001");
    expect(apiJson.scheme.anti_dalal?.middleman_warning).toBeTruthy();

    global.fetch = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes("/api/schemes?id=pm-kisan")) {
        return new Response(
          JSON.stringify({
            scheme: {
              ...sampleSlimCentral,
              application_steps: {
                online: "https://pmkisan.gov.in full online steps",
                offline: "CSC help",
                facilitation_center: "CSC",
              },
              anti_dalal: {
                official_fee_inr: 0,
                middleman_warning: "Full Anti-Dalal Warning Preserved",
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    render(
      <LanguageProvider>
        <SchemeCard
          language="hi"
          match={{
            scheme: sampleSlimCentral,
            match_confidence: "high",
            match_reason_hi: "पात्र",
            match_reason_en: "Eligible",
            missing_fields: [],
          }}
        />
      </LanguageProvider>
    );

    const saveBtn = screen.getByRole("button", { name: /ऑफ़लाइन सहेजें|Save scheme offline/i });
    fireEvent.click(saveBtn);

    await waitFor(async () => {
      const saved = await getSavedSchemes();
      expect(saved).toHaveLength(1);
      expect(saved[0].scheme.application_steps?.online).toContain("full online steps");
      expect(saved[0].scheme.anti_dalal?.middleman_warning).toBe("Full Anti-Dalal Warning Preserved");
    });
  });

  it("OfflineSchemeFallback resolves slim pack via manifest -> hashed pack -> CacheStorage and displays Offline Summary Mode banner", async () => {
    window.history.replaceState({}, "", "/schemes/dl-029");

    const manifest = {
      version: 1,
      totalSchemes: 519,
      lookupSlugs: { file: "lookup-slugs.1111aaaa.json" },
      packs: {
        delhi: { file: "delhi.c4c9ebd8.json" },
      },
    };
    const lookup = [{ id: "delhi-old-age-pension", c: "DL-029", j: "delhi" }];

    const matchUrl = async (reqOrUrl: RequestInfo | URL) => {
      const u = typeof reqOrUrl === "string" ? reqOrUrl : reqOrUrl instanceof URL ? reqOrUrl.href : reqOrUrl.url;
      if (u.endsWith("/packs/manifest.json")) return new Response(JSON.stringify(manifest), { status: 200 });
      if (u.endsWith("/packs/lookup-slugs.1111aaaa.json")) return new Response(JSON.stringify(lookup), { status: 200 });
      if (u.endsWith("/packs/delhi.c4c9ebd8.json")) return new Response(JSON.stringify([sampleSlimDelhi]), { status: 200 });
      return undefined;
    };

    (globalThis as unknown as { caches: unknown }).caches = {
      match: matchUrl,
      keys: async () => ["scheme-packs-cache"],
      open: async () => ({
        keys: async () => [new Request("https://loksaathi.test/packs/delhi.c4c9ebd8.json")],
        match: matchUrl,
      }),
    };

    render(
      <LanguageProvider>
        <OfflineSchemeFallback />
      </LanguageProvider>
    );

    expect(await screen.findByText(/ऑफ़लाइन सारांश मोड|Offline Summary Mode/i)).toBeInTheDocument();
    expect(screen.getAllByText(/दिल्ली वृद्धावस्था पेंशन|Delhi Old Age Pension/i).length).toBeGreaterThan(0);
  });

  it("shows tap-to-load CTA instead of false 'No schemes found' when a selected state pack failed/is unloaded, and DPDP wipe clears all loksaathi_ keys", async () => {
    const manifest = {
      version: 1,
      totalSchemes: 519,
      lookupSlugs: { file: "lookup-slugs.1111aaaa.json", hash: "1111aaaa", count: 1, rawBytes: 40, gzipBytes: 30 },
      packs: {
        central: { file: "central.11111111.json", count: 1, hash: "11111111", rawBytes: 100, gzipBytes: 50 },
        delhi: { file: "delhi.22222222.json", count: 1, hash: "22222222", rawBytes: 100, gzipBytes: 50 },
      },
    };
    let failDelhi = true;
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u === "/packs/manifest.json") return new Response(JSON.stringify(manifest), { status: 200 });
      if (u.includes("central.")) return new Response(JSON.stringify([sampleSlimCentral]), { status: 200 });
      if (u.includes("delhi.")) {
        if (failDelhi) {
          failDelhi = false;
          return new Response("Offline", { status: 503 });
        }
        return new Response(JSON.stringify([sampleSlimDelhi]), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    render(
      <LanguageProvider>
        <SchemesPage />
      </LanguageProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /सभी योजनाएं|All Schemes/i }));
    await screen.findByText(/पीएम-किसान योजना/i);

    // Select Delhi while pack fails -> switch to State Only -> must NOT show false "No schemes match"
    fireEvent.click(screen.getByRole("button", { name: /दिल्ली \(NCT\)/i }));
    const stateOnlyBtn = await screen.findByRole("button", { name: /केवल दिल्ली/i });
    fireEvent.click(stateOnlyBtn);

    expect(await screen.findByText(/का पैक अभी लोड नहीं है|pack is not loaded yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/चयनित फ़िल्टर के अनुसार कोई योजना नहीं मिली|No schemes match your selected filters/i)).not.toBeInTheDocument();

    const tapToLoad = screen.getByRole("button", { name: /की योजनाएं लोड करें|Tap to Load/i });
    fireEvent.click(tapToLoad);
    expect(await screen.findByText(/दिल्ली वृद्धावस्था पेंशन/i)).toBeInTheDocument();

    // DPDP wipe check
    localStorage.setItem("loksaathi_catalog_custom_test", "abc");
    const { eraseAllLocalUserData, savePreferenceUpdate } = await import("@/lib/preferences");
    savePreferenceUpdate({ preferred_jurisdiction: "delhi" });
    await eraseAllLocalUserData();
    expect(localStorage.getItem("loksaathi_catalog_custom_test")).toBeNull();
    expect(localStorage.getItem("loksaathi_preferences_v1")).toBeNull();
  });

  it("shared StatePicker enforces >=48px targets, dialog accessibility without soft-keyboard autofocus, and popstate dismissal", () => {
    const onSelect = vi.fn();
    render(
      <LanguageProvider>
        <StatePicker
          language="hi"
          selectedState="delhi"
          onSelectState={onSelect}
          includeAllStatesOption={true}
        />
      </LanguageProvider>
    );

    const openBtn = screen.getByRole("button", { name: /राज्य सूची खोलें|Choose State/i });
    expect(openBtn.className).toContain("min-h-[48px]");

    fireEvent.click(openBtn);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(document.activeElement?.tagName).not.toBe("INPUT");

    // Android hardware back (popstate) dismisses modal cleanly
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("VoiceInterview triggers onEnsureSchemes(targetState) cross-state sync without flashing premature zero count", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("Offline")) as unknown as typeof fetch;
    const ensureMock = vi.fn(async (targetState?: string) => {
      if (targetState === "haryana") {
        return [sampleSlimCentral, sampleHaryanaScheme];
      }
      return [sampleSlimCentral];
    });

    render(
      <VoiceInterview
        language="hi"
        onProfileComplete={vi.fn()}
        allSchemes={[sampleSlimCentral]}
        onEnsureSchemes={ensureMock}
      />
    );

    const input = screen.getByPlaceholderText(/यहाँ टाइप करें/i);
    fireEvent.change(input, { target: { value: "मैं हरियाणा से हूँ" } });
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });

    await waitFor(() => expect(ensureMock).toHaveBeenCalledWith("haryana"));
    expect(screen.getByText(/🎯\s*519\s*→\s*2/)).toBeInTheDocument();
    expect(screen.queryByText(/🎯\s*519\s*→\s*0\b/)).not.toBeInTheDocument();
  });

  it("EligibilityChecker shows CSC Active Citizen banner and safely switches citizen via 2-tap confirm", () => {
    localStorage.setItem(
      USER_PROFILE_STORAGE_KEY,
      JSON.stringify({ state: "up", age: 42, occupation: ["farmer"] })
    );

    render(
      <LanguageProvider>
        <EligibilityChecker scheme={sampleSlimCentral} alternativeSchemes={[]} />
      </LanguageProvider>
    );

    const banner = screen.getByTestId("csc-active-citizen-banner");
    expect(banner).toHaveTextContent(/उत्तर प्रदेश|Uttar Pradesh/i);

    fireEvent.click(screen.getByTestId("csc-switch-citizen-btn"));
    fireEvent.click(
      screen.getByRole("button", { name: /हाँ, नया नागरिक शुरू करें|Confirm: Start New Citizen/i })
    );

    expect(screen.queryByTestId("csc-active-citizen-banner")).not.toBeInTheDocument();
    expect(localStorage.getItem(USER_PROFILE_STORAGE_KEY)).toBeNull();
  });

  it("OfflineSchemeFallback resolves cached packs even when Serwist stores ?__WB_REVISION__ query params", async () => {
    window.history.replaceState({}, "", "/schemes/delhi-old-age-pension#eligibility-check");

    const storedEntries = new Map<string, string>([
      [
        "https://loksaathi.test/packs/delhi.c4c9ebd8.json?__WB_REVISION__=deadbeef1234",
        JSON.stringify([sampleSlimDelhi]),
      ],
    ]);

    const matchImpl = async (
      reqOrUrl: RequestInfo | URL,
      opts?: { ignoreSearch?: boolean }
    ) => {
      const rawUrl =
        typeof reqOrUrl === "string"
          ? reqOrUrl
          : reqOrUrl instanceof URL
          ? reqOrUrl.href
          : reqOrUrl.url;
      const reqPath = new URL(rawUrl, "https://loksaathi.test").pathname;
      for (const [storedUrl, body] of storedEntries.entries()) {
        const stored = new URL(storedUrl);
        if (opts?.ignoreSearch ? stored.pathname === reqPath : storedUrl === rawUrl) {
          return new Response(body, { status: 200 });
        }
      }
      return undefined;
    };

    (globalThis as unknown as { caches: unknown }).caches = {
      match: matchImpl,
      keys: async () => ["serwist-precache-v2-https://loksaathi.test/"],
      open: async () => ({
        keys: async () =>
          Array.from(storedEntries.keys()).map((u) => new Request(u)),
        match: (req: Request) => matchImpl(req, { ignoreSearch: false }),
      }),
    };

    render(
      <LanguageProvider>
        <OfflineSchemeFallback />
      </LanguageProvider>
    );

    expect(await screen.findByText(/ऑफ़लाइन सारांश मोड|Offline Summary Mode/i)).toBeInTheDocument();
    expect(await screen.findByText(/दिल्ली वृद्धावस्था पेंशन/i)).toBeInTheDocument();
  });

  it("uses clear State + Central pack wording on SchemesPage without confusing 103/519 fraction copy", async () => {
    const manifest = {
      version: 1,
      totalSchemes: 519,
      lookupSlugs: { file: "lookup-slugs.1111aaaa.json", hash: "1111aaaa", count: 1, rawBytes: 40, gzipBytes: 30 },
      packs: {
        central: { file: "central.11111111.json", count: 103, hash: "11111111", rawBytes: 100, gzipBytes: 50 },
        delhi: { file: "delhi.22222222.json", count: 95, hash: "22222222", rawBytes: 100, gzipBytes: 50 },
      },
    };
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.endsWith("/packs/manifest.json")) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (u.includes("central.")) {
        return new Response(JSON.stringify([sampleSlimCentral]), { status: 200 });
      }
      return new Response("[]", { status: 200 });
    }) as any;

    const { container } = render(
      <LanguageProvider>
        <SchemesPage />
      </LanguageProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /सभी योजनाएं|All Schemes/i }));

    await waitFor(() => {
      expect(screen.getByText(/PM-KISAN Scheme|पीएम-किसान योजना/i)).toBeInTheDocument();
    });

    expect(container.textContent).not.toMatch(/लोड की गई \d+ \(कुल 519\)/);
  });

  it("CSC Switch Citizen confirm resets readyDocs checkboxes and clears saved IndexedDB schemes alongside profile", async () => {
    localStorage.setItem(
      USER_PROFILE_STORAGE_KEY,
      JSON.stringify({ state: "delhi", age: 66, annual_income_inr: 60000 })
    );
    await saveScheme({
      scheme: sampleSlimCentral,
      match_confidence: "high",
      match_reason_hi: "पात्र",
      match_reason_en: "Eligible",
      missing_fields: [],
    });
    expect((await getSavedSchemes()).length).toBe(1);

    render(
      <LanguageProvider>
        <EligibilityChecker scheme={sampleSlimCentral} alternativeSchemes={[]} />
      </LanguageProvider>
    );

    const checkboxes = await screen.findAllByRole("checkbox");
    expect(checkboxes.length).toBeGreaterThan(0);
    fireEvent.click(checkboxes[0]);
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(true);

    const switchBtn = screen.getByTestId("csc-switch-citizen-btn");
    fireEvent.click(switchBtn);
    const confirmBtn = screen.getByRole("button", {
      name: /हाँ, नया नागरिक शुरू करें|Confirm: Start New Citizen/i,
    });
    fireEvent.click(confirmBtn);

    await waitFor(async () => {
      expect((await getSavedSchemes()).length).toBe(0);
    });
    const resetCheckboxes = screen.getAllByRole("checkbox");
    expect((resetCheckboxes[0] as HTMLInputElement).checked).toBe(false);
  });
});
