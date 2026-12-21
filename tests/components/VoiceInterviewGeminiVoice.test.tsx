import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";

const mockStartRecording = vi.fn();
const mockStopRecording = vi.fn();
const mockCancelRecording = vi.fn();
const mockSetTranscript = vi.fn();

let recorderState = {
  isRecording: false,
  isSupported: true,
  transcript: "",
  interimTranscript: "",
  audioLevel: 0,
  durationSec: 0,
  setTranscript: mockSetTranscript,
  error: null as string | null,
  startRecording: mockStartRecording,
  stopRecording: mockStopRecording,
  cancelRecording: mockCancelRecording,
};

vi.mock("@/hooks/useVoiceRecorder", () => ({
  useVoiceRecorder: () => recorderState,
}));

describe("Gemini-Style Voice-to-Text UX in VoiceInterview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    recorderState = {
      isRecording: false,
      isSupported: true,
      transcript: "",
      interimTranscript: "",
      audioLevel: 0,
      durationSec: 0,
      setTranscript: mockSetTranscript,
      error: null,
      startRecording: mockStartRecording,
      stopRecording: mockStopRecording,
      cancelRecording: mockCancelRecording,
    };
    if (typeof localStorage !== "undefined") {
      localStorage.clear();
    }
  });

  it("renders Gemini-style live listening waveform & streaming text preview while recording, and populates accurate STT into input box on stop", async () => {
    const fakeWav = new Blob(["RIFFMOCKWAVDATA".repeat(120)], { type: "audio/wav" });
    mockStopRecording.mockResolvedValueOnce({
      transcript: "पीएम के शाम योजना",
      audioBlob: fakeWav,
      mimeType: "audio/wav",
    });

    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        transcript: "पीएम किसान योजना में कितने पैसे मिलते हैं?",
        provider: "gemini",
        used_fallback: false,
      }),
    });
    global.fetch = mockFetch as unknown as typeof fetch;

    recorderState.isRecording = true;
    recorderState.audioLevel = 0.65;
    recorderState.durationSec = 4;
    recorderState.interimTranscript = "पीएम के शाम...";

    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

    // Live Gemini listening sheet visible with live preview and Cancel + Stop buttons
    const sheet = screen.getByTestId("gemini-voice-sheet");
    expect(sheet).toBeInTheDocument();
    expect(sheet).toHaveTextContent("0:04");
    expect(sheet).toHaveTextContent("पीएम के शाम...");

    const stopBtn = screen.getByRole("button", { name: /रोकें|Stop & Convert/i });
    await act(async () => {
      fireEvent.click(stopBtn);
    });

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/voice-transcribe",
        expect.objectContaining({ method: "POST" })
      );
    });

    // Accurate converted text populates directly into the input box like the Gemini app
    const inputEl = screen.getByPlaceholderText(/यहाँ टाइप करें|सुन रहा हूँ/i) as HTMLInputElement;
    await waitFor(() => {
      expect(inputEl.value).toBe("पीएम किसान योजना में कितने पैसे मिलते हैं?");
    });
  });

  it("auto-submits transcribed voice text immediately when Auto-send toggle is enabled", async () => {
    const fakeWav = new Blob(["RIFFMOCKWAVDATA".repeat(120)], { type: "audio/wav" });
    mockStopRecording.mockResolvedValueOnce({
      transcript: "LokSaathi offline mode",
      audioBlob: fakeWav,
      mimeType: "audio/wav",
    });

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          transcript: "LokSaathi offline mode",
          provider: "whisper",
          used_fallback: false,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          intent: "app_qa",
          transcript: "LokSaathi offline mode",
          extracted_profile_updates: {},
          merged_profile: {},
          pending_fields: ["state"],
          needs_state_disambiguation: false,
          potential_schemes_count: 519,
          next_question: "• **Works Offline:** Saved schemes open offline.",
          suggested_chips: [],
          is_profile_complete: false,
        }),
      });
    global.fetch = mockFetch as unknown as typeof fetch;

    recorderState.isRecording = true;
    recorderState.durationSec = 2;

    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="en" onProfileComplete={vi.fn()} />);

    const autoSendToggle = screen.getByRole("button", { name: /Auto-send|ऑटो-भेजें/i });
    fireEvent.click(autoSendToggle);

    const stopBtn = screen.getByRole("button", { name: /Stop & Convert|रोकें/i });
    await act(async () => {
      fireEvent.click(stopBtn);
    });

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/voice-process",
        expect.objectContaining({ method: "POST" })
      );
    });
    expect(await screen.findByText(/Works Offline/i)).toBeInTheDocument();
  });

  it("does not auto-submit transcript via legacy useEffect when voiceAutoSend is off", async () => {
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;

    recorderState.isRecording = false;
    recorderState.transcript = "दिल्ली किसान योजना";

    const { VoiceInterview } = await import("@/components/VoiceInterview");
    render(<VoiceInterview language="hi" onProfileComplete={vi.fn()} />);

    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
