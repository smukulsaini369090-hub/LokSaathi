import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { LanguageProvider } from "@/components/LanguageContext";
import { Header } from "@/components/Navigation";

describe("LokSaathi Header persistent PWA install button", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("shows persistent Install Offline App button in header and opens fallback instructions when prompt is unavailable", async () => {
    render(
      <LanguageProvider>
        <Header />
      </LanguageProvider>
    );

    const installBtn = screen.getByRole("button", {
      name: /ऑफ़लाइन ऐप इंस्टॉल करें|Install Offline App/i,
    });
    expect(installBtn).toBeInTheDocument();

    fireEvent.click(installBtn);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /समझ गया|Got it/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
