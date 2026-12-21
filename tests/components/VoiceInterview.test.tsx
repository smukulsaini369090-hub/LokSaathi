import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";

// Mock global fetch
const mockFetch = vi.fn();
global.fetch = mockFetch;

describe("VoiceInterview Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (typeof localStorage !== "undefined") {
      localStorage.clear();
    }
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders mic button as primary CTA", async () => {
    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

    const micBtn = screen.getByRole("button", {
      name: /माइक|बोलें|mic|speak/i,
    });
    expect(micBtn).toBeInTheDocument();
  });

  it("displays text input alongside mic button for iOS/no-mic fallback (Review Focus 3)", async () => {
    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

    const textInput = screen.getByPlaceholderText(/यहाँ टाइप करें|type here/i);
    expect(textInput).toBeInTheDocument();
  });

  it("displays initial greeting question in Hindi when language is hi", async () => {
    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

    expect(screen.getByText(/नमस्ते!.*लोकसाथी/i)).toBeInTheDocument();
  });

  it("includes audio playback Suno button for users who prefer listening", async () => {
    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

    const listenBtn = screen.getByRole("button", {
      name: /सुनें|listen/i,
    });
    expect(listenBtn).toBeInTheDocument();
  });

  it("aborts stalled 2G requests within ~4.5s and advances seamlessly via local deterministic engine with zero raw error exposure", async () => {
    vi.useFakeTimers();

    // Hang /api/voice-process until AbortSignal fires
    mockFetch.mockImplementation((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        if (init?.signal) {
          init.signal.addEventListener("abort", () => {
            const abortErr = new Error("Aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          });
        }
      });
    });

    const { VoiceInterview, VOICE_REQUEST_TIMEOUT_MS } = await import("@/components/VoiceInterview");
    expect(VOICE_REQUEST_TIMEOUT_MS).toBeLessThanOrEqual(4500);

    render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

    const textInput = screen.getByPlaceholderText(/यहाँ टाइप करें|type here/i);
    fireEvent.change(textInput, { target: { value: "मैं उत्तर प्रदेश का किसान हूँ" } });
    fireEvent.submit(textInput.closest("form")!);

    // Advance just past 4500ms (well below the legacy 14000ms timeout)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4600);
    });

    // Must advance profile progress locally (state + occupation captured -> 2 / 6)
    expect(screen.getByText("2 / 6")).toBeInTheDocument();
    // Must ask next missing question calmly (Age) without showing raw error/API key strings
    expect(screen.getByText(/आपकी आयु.*कितने वर्ष है/i)).toBeInTheDocument();
    const pageText = document.body.textContent || "";
    expect(pageText).not.toMatch(/AbortError|401|500|API Key|technical issue|तकनीकी समस्या/i);
  });

  it("handles HTTP 500 from /api/voice-process gracefully via local deterministic intake without exposing status codes", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: "Internal Server Error" }),
    });

    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

    const textInput = screen.getByPlaceholderText(/यहाँ टाइप करें/i);
    fireEvent.change(textInput, { target: { value: "दिल्ली (NCT)" } });
    await act(async () => {
      fireEvent.submit(textInput.closest("form")!);
    });

    expect(screen.getByText(/राज्य\s*:\s*दिल्ली/i)).toBeInTheDocument();
    const pageText = document.body.textContent || "";
    expect(pageText).not.toMatch(/राज्य\s*:\s*DELHI\b|HTTP_500|Internal Server Error|API Key|🔑/i);
  });

  it("fails fast on network error and preserves quick-tap guided chips with zero API key prompt", async () => {
    mockFetch.mockRejectedValueOnce(new Error("TypeError: Failed to fetch at Object.<anonymous> (stack)"));

    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="en" onProfileComplete={vi.fn()} />);

    const textInput = screen.getByPlaceholderText(/Type here/i);
    fireEvent.change(textInput, { target: { value: "I am 35 years old from Delhi" } });
    await act(async () => {
      fireEvent.submit(textInput.closest("form")!);
    });

    // Deterministic fallback extracted Delhi + Age 35 -> 2 / 6
    expect(screen.getByText("2 / 6")).toBeInTheDocument();
    const pageText = document.body.textContent || "";
    expect(pageText).not.toMatch(/Failed to fetch|TypeError|stack|API Key|🔑/i);
  });

  it("renders >=44px elderly-friendly tap targets on Start Fresh and message speaker buttons", async () => {
    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

    const resetBtn = screen.getByRole("button", { name: /नया शुरू करें|Start Fresh/i });
    expect(resetBtn.className).toContain("min-h-[44px]");

    const listenButtons = screen.getAllByRole("button", { name: /सुनें|Listen to audio/i });
    expect(listenButtons[0].className).toContain("min-h-[44px]");
  });

  it("renders bullet-point Q&A replies cleanly as structured list items with zero raw markdown artifacts", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        intent: "app_qa",
        transcript: "लोकसाथी क्या है और क्या यह फ्री है?",
        extracted_profile_updates: {},
        merged_profile: {},
        pending_fields: ["state", "age", "gender", "occupation", "annual_income_inr", "category"],
        needs_state_disambiguation: false,
        potential_schemes_count: 519,
        next_question:
          "• **100% निःशुल्क (₹0):** LokSaathi पूरी तरह मुफ्त नागरिक ऐप है।\n• **519 सत्यापित योजनाएं:** केंद्र व 4 राज्यों की सही जानकारी।",
        suggested_chips: ["पात्रता जांच शुरू करें"],
        is_profile_complete: false,
      }),
    });

    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

    const textInput = screen.getByPlaceholderText(/यहाँ टाइप करें/i);
    fireEvent.change(textInput, { target: { value: "लोकसाथी क्या है और क्या यह फ्री है?" } });
    await act(async () => {
      fireEvent.submit(textInput.closest("form")!);
    });

    const listItems = await screen.findAllByRole("listitem");
    expect(listItems.length).toBeGreaterThanOrEqual(2);
    expect(document.body.textContent).toContain("100% निःशुल्क (₹0):");
    expect(document.body.textContent).not.toContain("**100%");
  });

  it("renders dedicated Unlisted Scheme Fallback Card offline with myscheme.gov.in CTA and 1-tap Deep-Verify alternatives", async () => {
    const { loadAllSchemes } = await import("@/lib/schemes-loader");
    const schemes = loadAllSchemes();
    const onSwitchVerify = vi.fn();

    mockFetch.mockRejectedValueOnce(new Error("Offline network down"));

    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(
      <VoiceInterview
        language="hi"
        allSchemes={schemes}
        onProfileComplete={vi.fn()}
        onSwitchVerifyScheme={onSwitchVerify}
      />
    );

    const textInput = screen.getByPlaceholderText(/यहाँ टाइप करें/i);
    fireEvent.change(textInput, { target: { value: "Ladki Bahin Yojana महाराष्ट्र" } });
    await act(async () => {
      fireEvent.submit(textInput.closest("form")!);
    });

    const card = await screen.findByTestId("unlisted-scheme-card");
    expect(card).toBeInTheDocument();
    expect(card.textContent).toMatch(/वेरिफाइड डेटाबेस में शामिल नहीं है|not yet in LokSaathi/i);
    expect(card.textContent).toContain("1930");
    expect(card.textContent).toMatch(/CSC|जन सेवा केंद्र/i);

    const portalLink = card.querySelector('a[href="https://www.myscheme.gov.in/"]');
    expect(portalLink).toBeTruthy();
    expect(portalLink?.className).toContain("min-h-[44px]");

    const verifyButtons = screen.getAllByRole("button", {
      name: /100% पात्रता जाँचें|Deep-Verify/i,
    });
    expect(verifyButtons.length).toBeGreaterThanOrEqual(2);
    expect(verifyButtons[0].className).toContain("min-h-[44px]");

    fireEvent.click(verifyButtons[0]);
    expect(onSwitchVerify).toHaveBeenCalledTimes(1);
  });

  it("does not hijack viewport scroll on cold load and strips raw backticks in bullet-point replies", async () => {
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollSpy = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollSpy;

    try {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          intent: "app_qa",
          transcript: "लोकसाथी में कौन-कौन से सेक्शन हैं?",
          extracted_profile_updates: {},
          merged_profile: {},
          pending_fields: ["state"],
          needs_state_disambiguation: false,
          potential_schemes_count: 519,
          next_question:
            "• **ऐप के हिस्से:** योजना खोज (`/schemes`) और केवल `.gov.in` पोर्टल पर जांच करें।",
          suggested_chips: [],
          is_profile_complete: false,
        }),
      });

      const { VoiceInterview } = await import("@/components/VoiceInterview");
      const { container } = render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

      // Initial mount with greeting must NOT call scrollIntoView
      expect(scrollSpy).not.toHaveBeenCalled();

      const textInput = screen.getByPlaceholderText(/यहाँ टाइप करें/i);
      fireEvent.change(textInput, { target: { value: "लोकसाथी में कौन-कौन से सेक्शन हैं?" } });
      await act(async () => {
        fireEvent.submit(textInput.closest("form")!);
      });

      expect(await screen.findByText(/ऐप के हिस्से:/i)).toBeInTheDocument();
      expect(container.textContent).toContain("/schemes");
      expect(container.textContent).toContain(".gov.in");
      expect(container.textContent).not.toContain("`");
      expect(scrollSpy).toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it("hides competing occupation chips on Turn 1 while StatePicker is shown until a state is picked", async () => {
    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

    expect(screen.getByText(/अपना राज्य चुनें|Choose Your State/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "🌾 किसान भाई" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "📚 छात्र / विद्यार्थी" })).not.toBeInTheDocument();
  });
});
