import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import HelpCenterPage from "@/app/help/page";
import { LanguageProvider } from "@/components/LanguageContext";

const mockSpeak = vi.fn();
const mockStop = vi.fn();

vi.mock("@/hooks/useSpeechSynthesis", () => ({
  useSpeechSynthesis: () => ({
    speak: mockSpeak,
    stop: mockStop,
    isPlaying: false,
    isSupported: true,
    prewarmTTS: vi.fn(),
  }),
}));

describe("Help & Device Diagnostics Page (/help)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const renderWithLanguage = (ui: React.ReactElement) => {
    return render(<LanguageProvider>{ui}</LanguageProvider>);
  };

  it("renders page header and live device readiness test panel", () => {
    renderWithLanguage(<HelpCenterPage />);

    expect(screen.getByText(/मदद और डिवाइस सेटअप केंद्र|Help & Device Setup Center/i)).toBeInTheDocument();
    expect(screen.getByText(/1-टैप डिवाइस तत्परता जांच|1-Tap Device Readiness Test/i)).toBeInTheDocument();
    expect(screen.getByText(/कैमरा और माइक्रोफ़ोन|Microphone & Camera/i)).toBeInTheDocument();
    expect(screen.getByText(/ऑफ़लाइन भंडारण|Offline Storage/i)).toBeInTheDocument();
  });

  it("tests audio sound playback when Audio test button is tapped", () => {
    renderWithLanguage(<HelpCenterPage />);

    const audioTestBtn = screen.getByRole("button", { name: /आवाज चलाकर देखें|Play Test Sound/i });
    fireEvent.click(audioTestBtn);

    expect(mockSpeak).toHaveBeenCalled();
  });

  it("switches OS tabs and updates setup instructions accordingly", () => {
    renderWithLanguage(<HelpCenterPage />);

    // Click iOS tab
    const iosTab = screen.getByRole("button", { name: /ios/i });
    fireEvent.click(iosTab);
    expect(screen.getAllByText(/iPhone|Safari/i).length).toBeGreaterThan(0);

    // Click Windows tab
    const windowsTab = screen.getByRole("button", { name: /windows/i });
    fireEvent.click(windowsTab);
    expect(screen.getAllByText(/Windows|Edge/i).length).toBeGreaterThan(0);
  });

  it("expands FAQ answer when an FAQ item is clicked", () => {
    renderWithLanguage(<HelpCenterPage />);

    const faqButton = screen.getByText(/माइक काम नहीं कर रहा है|Microphone is not responding/i);
    fireEvent.click(faqButton);

    expect(screen.getAllByText(/Settings|Safari|Permissions|Microphone/i).length).toBeGreaterThan(0);
  });

  it("opens OnboardingGuide when Replay Tour button is clicked", () => {
    renderWithLanguage(<HelpCenterPage />);

    const replayBtn = screen.getByRole("button", { name: /टूर दोबारा देखें|Replay App Guide/i });
    fireEvent.click(replayBtn);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps optional BYOK developer panel collapsed inside <details> out of citizens' immediate view", () => {
    const { container } = renderWithLanguage(<HelpCenterPage />);
    const detailsEl = container.querySelector("details");
    expect(detailsEl).toBeInTheDocument();
    expect(detailsEl?.hasAttribute("open")).toBe(false);
  });

  it("renders strictly ONE onboarding dialog even when RootLayout OnboardingGuide + HelpCenterPage mount with unacknowledged storage", async () => {
    vi.useFakeTimers();
    localStorage.clear();
    const { OnboardingGuide } = await import("@/components/OnboardingGuide");

    renderWithLanguage(
      <>
        <HelpCenterPage />
        <OnboardingGuide />
      </>
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    vi.useRealTimers();
  });

  it("renders >=44px elderly-friendly tap targets on device readiness test buttons and inline legal links", () => {
    renderWithLanguage(<HelpCenterPage />);

    const accessBtn = screen.getByRole("button", { name: /अनुमति जांचें|Test Access/i });
    const soundBtn = screen.getByRole("button", { name: /आवाज चलाकर देखें|Play Test Sound/i });
    expect(accessBtn.className).toContain("min-h-[44px]");
    expect(soundBtn.className).toContain("min-h-[44px]");

    const termsLinks = screen.getAllByRole("link", { name: /नियम|Terms/i });
    const hasAccessibleWidth = termsLinks.every(
      (link) => link.className.includes("min-h-[44px]") && link.className.includes("min-w-[44px]")
    );
    expect(hasAccessibleWidth).toBe(true);
  });
});
