import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";

vi.mock("@/lib/redaction", () => ({
  redactAndCompress: vi.fn(async () => ({
    base64: "data:image/jpeg;base64,mockedbase64data",
    redactedCount: 1,
    finalSizeKb: 150,
  })),
}));

describe("DocumentScanner Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders camera capture button as primary CTA", async () => {
    const { DocumentScanner } = await import("@/components/DocumentScanner");
    render(<DocumentScanner language="hi" onResult={vi.fn()} />);

    const cameraBtn = screen.getByRole("button", {
      name: /कैमरा|फोटो|camera|photo/i,
    });
    expect(cameraBtn).toBeInTheDocument();
  });

  it("renders file upload fallback option with image/* accept attribute", async () => {
    const { DocumentScanner } = await import("@/components/DocumentScanner");
    render(<DocumentScanner language="hi" onResult={vi.fn()} />);

    const inputs = document.querySelectorAll("input[type=file]");
    expect(inputs.length).toBeGreaterThan(0);
    const hasImageAccept = Array.from(inputs).some((i) =>
      i.getAttribute("accept")?.includes("image/")
    );
    expect(hasImageAccept).toBe(true);
  });

  it("displays DPDP Act privacy reassurance text clearly", async () => {
    const { DocumentScanner } = await import("@/components/DocumentScanner");
    render(<DocumentScanner language="hi" onResult={vi.fn()} />);

    expect(
      screen.getByText(/सुरक्षित|सेव नहीं|store नहीं|never store/i)
    ).toBeInTheDocument();
  });

  it("renders >=44px elderly-friendly tap targets on document mode toggles and redaction canvas toolbar", async () => {
    const { DocumentScanner } = await import("@/components/DocumentScanner");
    render(<DocumentScanner language="hi" onResult={vi.fn()} />);

    const noticeModeBtn = screen.getByRole("button", { name: /सरकारी नोटिस|Understand Notice/i });
    const formModeBtn = screen.getByRole("button", { name: /खाली फॉर्म|How to Fill/i });
    expect(noticeModeBtn.className).toContain("min-h-[44px]");
    expect(formModeBtn.className).toContain("min-h-[44px]");
  });

  it("renders a semantic level-1 heading (<h1>) on /document in both Hindi and English", async () => {
    const { DocumentScanner } = await import("@/components/DocumentScanner");
    const { rerender } = render(<DocumentScanner language="hi" onResult={vi.fn()} />);

    const h1Hi = screen.getByRole("heading", { level: 1 });
    expect(h1Hi).toBeInTheDocument();
    expect(h1Hi.textContent).toMatch(/दस्तावेज़/);

    rerender(<DocumentScanner language="en" onResult={vi.fn()} />);
    const h1En = screen.getByRole("heading", { level: 1 });
    expect(h1En).toBeInTheDocument();
    expect(h1En.textContent).toMatch(/Document/i);
  });

  it("preserves uploaded photo and redaction masks on hi<->en toggle, captures thin line swipes, warns on 0 masks, and locks double-tap analyze", async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const origImage = globalThis.Image;
    const origFetch = globalThis.fetch;

    const revokedUrls: string[] = [];
    URL.createObjectURL = vi.fn(() => "blob:http://localhost/qa-doc-1");
    URL.revokeObjectURL = vi.fn((u: string) => {
      revokedUrls.push(u);
    });

    class MockImg {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 800;
      naturalHeight = 1000;
      crossOrigin = "";
      set src(_val: string) {
        setTimeout(() => this.onload?.(), 0);
      }
    }
    (globalThis as any).Image = MockImg;

    let resolveFetch!: (val: any) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        })
    );
    globalThis.fetch = fetchMock as any;

    try {
      const { DocumentScanner } = await import("@/components/DocumentScanner");
      const { rerender } = render(<DocumentScanner language="hi" onResult={vi.fn()} />);

      const fileInput = document.querySelectorAll("input[type=file]")[1] as HTMLInputElement;
      const file = new File([new Uint8Array([137, 80, 78, 71])], "id.png", { type: "image/png" });
      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => expect(document.querySelector("canvas")).toBeInTheDocument());
      // Let mock Image.onload fire cleanly
      await waitFor(() => expect(revokedUrls).toHaveLength(0));

      // Toggle language hi -> en: MUST NOT revoke blob URL or wipe canvas preview
      rerender(<DocumentScanner language="en" onResult={vi.fn()} />);
      await waitFor(() => expect(document.querySelector("canvas")).toBeInTheDocument());
      expect(revokedUrls).toEqual([]);

      // Zero-mask Analyze click must show calm confirmation prompt BEFORE firing network call
      const analyzeBtnZero = screen.getByRole("button", { name: /Secure & Analyze Document/i });
      fireEvent.click(analyzeBtnZero);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(screen.getByText(/blacked out|बिना छुपाए/i)).toBeInTheDocument();

      // Thin horizontal finger swipe (height = 0.005 < legacy 0.01) must register as 1 mask
      const canvas = document.querySelector("canvas")!;
      vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        width: 400,
        height: 500,
        right: 400,
        bottom: 500,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      fireEvent.mouseDown(canvas, { clientX: 40, clientY: 100 });
      fireEvent.mouseMove(canvas, { clientX: 160, clientY: 102.5 }); // width=0.3, height=0.005
      fireEvent.mouseUp(canvas);
      expect(screen.getByText(/1\s+regions masked/i)).toBeInTheDocument();

      // Rapid double-tap on Analyze must fire strictly ONE fetch request
      const analyzeBtn = screen.getByRole("button", { name: /Secure & Analyze Document/i });
      fireEvent.click(analyzeBtn);
      fireEvent.click(analyzeBtn);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

      resolveFetch({
        ok: true,
        json: async () => ({
          document_type: "ID",
          summary: "Readable",
          key_fields: [],
          action_items: [],
          warnings: [],
          full_explanation: "Done",
        }),
      });
      await waitFor(() => expect(screen.getByText("Readable")).toBeInTheDocument());
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      (globalThis as any).Image = origImage;
      globalThis.fetch = origFetch;
    }
  });

  it("shows calm bilingual offline guidance without blaming lighting or calling /api/doc-explain when offline", async () => {
    localStorage.setItem("loksaathi_lang", "hi");
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const origImage = globalThis.Image;
    const origFetch = globalThis.fetch;
    const origOnLine = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");

    URL.createObjectURL = vi.fn(() => "blob:offline-doc");
    URL.revokeObjectURL = vi.fn();
    (globalThis as any).Image = class MockImage {
      width = 400;
      height = 300;
      onload: (() => void) | null = null;
      set src(_v: string) {
        setTimeout(() => this.onload?.(), 0);
      }
    };
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    Object.defineProperty(Navigator.prototype, "onLine", {
      configurable: true,
      get: () => false,
    });

    try {
      const { LanguageProvider } = await import("@/components/LanguageContext");
      const { DocumentScanner } = await import("@/components/DocumentScanner");
      render(
        <LanguageProvider>
          <DocumentScanner />
        </LanguageProvider>
      );

      const fileInput = document.querySelectorAll("input[type=file]")[1] as HTMLInputElement;
      const file = new File([new Uint8Array([137, 80, 78, 71])], "notice.png", {
        type: "image/png",
      });
      fireEvent.change(fileInput, { target: { files: [file] } });

      const analyzeBtn = await screen.findByRole("button", {
        name: /सुरक्षित करके दस्तावेज़ समझें|Secure & Analyze Document/i,
      });
      fireEvent.click(analyzeBtn);

      await waitFor(() => {
        expect(
          screen.getAllByText(/ऑफ़लाइन मोड.*इंटरनेट ज़रूरी है/i).length
        ).toBeGreaterThan(0);
      });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(screen.queryByText(/रोशनी|blurry/i)).not.toBeInTheDocument();
    } finally {
      if (origOnLine) {
        Object.defineProperty(Navigator.prototype, "onLine", origOnLine);
      }
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      (globalThis as any).Image = origImage;
      globalThis.fetch = origFetch;
    }
  });
});
