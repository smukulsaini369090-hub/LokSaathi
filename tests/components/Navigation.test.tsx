import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { Header } from "@/components/Navigation";
import { LanguageProvider } from "@/components/LanguageContext";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

describe("Global Header Navigation (Zero Citizen Key UX)", () => {
  it("does NOT render any intimidating API Key button or modal trigger in the global header", () => {
    render(
      <LanguageProvider>
        <Header />
      </LanguageProvider>
    );

    expect(screen.queryByRole("button", { name: /API Key/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/API Key|कुंजी सक्रिय|Key Active/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /मदद केंद्र|Help Center/i })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /Select Language|भाषा चुनें/i })).toBeInTheDocument();
  });

  it("renders elderly-friendly >=44px tap targets on header LanguageSwitcher buttons", () => {
    render(
      <LanguageProvider>
        <Header />
      </LanguageProvider>
    );

    const hiBtn = screen.getByRole("button", { name: /हिन्दी/i });
    const enBtn = screen.getByRole("button", { name: /English/i });
    expect(hiBtn.className).toContain("min-h-[44px]");
    expect(enBtn.className).toContain("min-h-[44px]");
  });

  it("shows localized brand title when switched to English and uses compact mobile Install label to avoid 360px/390px overflow", () => {
    localStorage.setItem("loksaathi_lang", "en");
    render(
      <LanguageProvider>
        <Header />
      </LanguageProvider>
    );

    const brandPrimary = screen.getByText("LokSaathi");
    expect(brandPrimary).toBeInTheDocument();
    expect(brandPrimary.className).not.toContain("hidden");

    const installBtn = screen.getByRole("button", { name: /Install Offline App/i });
    expect(installBtn.className).toContain("px-2");

    // Toggle back to Hindi via UI button -> verifies compact mobile label "इंस्टॉल"
    fireEvent.click(screen.getByRole("button", { name: "हिन्दी" }));
    expect(screen.getByRole("button", { name: /ऑफ़लाइन ऐप इंस्टॉल करें/i })).toBeInTheDocument();
    expect(screen.getByText("इंस्टॉल")).toBeInTheDocument();
  });
});
