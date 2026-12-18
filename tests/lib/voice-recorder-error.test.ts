import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder";

describe("useVoiceRecorder error resilience", () => {
  const originalMediaDevices = navigator.mediaDevices;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: originalMediaDevices,
    });
  });

  it("sets bilingual permission-denied notice cleanly on NotAllowedError without crashing", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deniedErr = new DOMException("Permission denied", "NotAllowedError");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValueOnce(deniedErr),
      },
    });

    const { result } = renderHook(() => useVoiceRecorder("hi"));
    await act(async () => {
      await result.current.startRecording();
    });

    expect(result.current.isRecording).toBe(false);
    expect(result.current.error).toContain("माइक की अनुमति नहीं मिली");
    warnSpy.mockRestore();
  });

  it("sets calm missing-mic fallback message cleanly on NotFoundError without crashing", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const notFoundErr = new DOMException("Requested device not found", "NotFoundError");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValueOnce(notFoundErr),
      },
    });

    const { result } = renderHook(() => useVoiceRecorder("en"));
    await act(async () => {
      await result.current.startRecording();
    });

    expect(result.current.isRecording).toBe(false);
    expect(result.current.error).toContain("No microphone detected");
    warnSpy.mockRestore();
  });
});
