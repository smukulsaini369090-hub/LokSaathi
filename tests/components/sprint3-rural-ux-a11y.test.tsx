import React from "react";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { LanguageProvider } from "@/components/LanguageContext";
import { OnboardingGuide } from "@/components/OnboardingGuide";
import { VoiceInterview } from "@/components/VoiceInterview";
import { EligibilityChecker } from "@/components/EligibilityChecker";
import { DocumentScanner } from "@/components/DocumentScanner";
import { PermissionsPreferencesPanel } from "@/components/PermissionsPreferencesPanel";
import { useSpeechSynthesis } from "@/hooks/useSpeechSynthesis";
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder";
import * as preferencesLib from "@/lib/preferences";
import type { Scheme } from "@/lib/scheme-types";

const mockScheme: Scheme = {
  id: "pm-kisan",
  name: { hi: "पीएम किसान", en: "PM-KISAN" },
  last_verified: "2026-11-28",
  source_url: "https://pmkisan.gov.in",
  apply_url: "https://pmkisan.gov.in",
  eligibility: {
    must_match_all: [{ field: "occupation", operator: "includes", value: ["farmer"] }],
    must_match_none: [],
  },
  benefit: { summary_hi: "₹6,000 प्रति वर्ष", summary_en: "₹6,000 per year" },
  documents_required: ["आधार कार्ड"],
  confidence: "verified",
};

describe("Sprint 3: Rural UX, TalkBack aria-live, Android popstate, TTS Sync & Double-Tap Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("renders aria-live='polite' regions across VoiceInterview, EligibilityChecker, and DocumentScanner for screen readers", () => {
    const { container: c1 } = render(
      <LanguageProvider>
        <VoiceInterview language="hi" onProfileComplete={vi.fn()} />
        <EligibilityChecker scheme={mockScheme} alternativeSchemes={[]} />
        <DocumentScanner language="hi" onResult={vi.fn()} />
      </LanguageProvider>
    );

    const liveRegions = c1.querySelectorAll('[aria-live="polite"]');
    expect(liveRegions.length).toBeGreaterThanOrEqual(3);
  });

  it("handles Android hardware back button (popstate) cleanly to close OnboardingGuide modal", () => {
    const pushSpy = vi.spyOn(window.history, "pushState");
    render(
      <LanguageProvider>
        <OnboardingGuide forceOpen={true} />
      </LanguageProvider>
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(pushSpy).toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    pushSpy.mockRestore();
  });

  it("requires explicit confirmation before PermissionsPreferencesPanel erases all citizen data (prevents accidental 1-tap wipe)", async () => {
    const eraseSpy = vi.spyOn(preferencesLib, "eraseAllLocalUserData").mockResolvedValue();

    render(
      <LanguageProvider>
        <PermissionsPreferencesPanel showResetControls={true} />
      </LanguageProvider>
    );

    const eraseBtn = screen.getByRole("button", { name: /सारा लोकल डेटा मिटाएं|Erase All Local Data/i });
    fireEvent.click(eraseBtn);

    // First tap MUST NOT wipe immediately — must ask confirmation first
    expect(eraseSpy).not.toHaveBeenCalled();
    const confirmBtn = await screen.findByRole("button", {
      name: /हाँ.*मिटाएं|Confirm Erase/i,
    });
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(eraseSpy).toHaveBeenCalledTimes(1));
    eraseSpy.mockRestore();
  });

  it("synchronizes multi-component TTS isPlaying state and ignores stale onerror after stopSpeech cancel", () => {
    const createdUtterances: any[] = [];
    class MockUtterance {
      lang = "";
      rate = 1;
      pitch = 1;
      voice = null;
      onend: (() => void) | null = null;
      onerror: ((e: any) => void) | null = null;
      constructor(public text: string) {
        createdUtterances.push(this);
      }
    }
    (globalThis as any).SpeechSynthesisUtterance = MockUtterance;

    let firstCancelCalls = 0;
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        paused: false,
        speaking: false,
        getVoices: () => [],
        addEventListener: vi.fn(),
        resume: vi.fn(),
        speak: vi.fn(),
        cancel: vi.fn(() => {
          firstCancelCalls += 1;
        }),
      },
    });

    function DualTTSHarness() {
      const a = useSpeechSynthesis();
      const b = useSpeechSynthesis();
      return (
        <div>
          <span data-testid="state-a">{String(a.isPlaying)}</span>
          <span data-testid="state-b">{String(b.isPlaying)}</span>
          <button type="button" onClick={() => a.speak("प्रथम पाठ", "hi")}>
            PlayA
          </button>
          <button type="button" onClick={() => b.speak("दूसरा पाठ", "hi")}>
            PlayB
          </button>
        </div>
      );
    }

    render(<DualTTSHarness />);
    fireEvent.click(screen.getByText("PlayA"));
    expect(screen.getByTestId("state-a")).toHaveTextContent("true");

    const uttA = createdUtterances[createdUtterances.length - 1];
    fireEvent.click(screen.getByText("PlayB"));

    // Hook B playing MUST sync Hook A back to false AND uttA's handlers must be cleared cleanly before cancel
    expect(firstCancelCalls).toBeGreaterThan(0);
    expect(uttA.onerror).toBeNull();
    expect(screen.getByTestId("state-a")).toHaveTextContent("false");
    expect(screen.getByTestId("state-b")).toHaveTextContent("true");
  });

  it("useVoiceRecorder blocks rapid double-tap startRecording before getUserMedia resolves (zero leaked mic streams)", async () => {
    let resolveMic!: (stream: any) => void;
    const getUserMediaMock = vi.fn(
      () =>
        new Promise((res) => {
          resolveMic = res;
        })
    );
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    });

    function RecorderHarness() {
      const rec = useVoiceRecorder("hi");
      return (
        <button type="button" onClick={() => void rec.startRecording()}>
          StartMic
        </button>
      );
    }

    render(<RecorderHarness />);
    const btn = screen.getByText("StartMic");
    fireEvent.click(btn);
    fireEvent.click(btn);

    expect(getUserMediaMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveMic({ getTracks: () => [{ stop: vi.fn() }] });
    });
  });
});
