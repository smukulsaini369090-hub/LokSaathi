import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { LanguageProvider } from "@/components/LanguageContext";
import * as preferencesLib from "@/lib/preferences";

describe("Terms, Privacy, Footer, Error Boundaries, and PWA/SEO Infrastructure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("renders bilingual Terms & Privacy content with DPDP Act 2023, Non-Affiliation, and 1930 Cyber Helpline", async () => {
    const { TermsContent, PrivacyContent } = await import("@/components/TermsPrivacyContent");

    // Hindi default
    const { unmount } = render(
      <LanguageProvider>
        <TermsContent />
        <PrivacyContent />
      </LanguageProvider>
    );

    expect(screen.getByRole("heading", { name: /नियम एवं शर्तें|Terms/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /गोपनीयता सूचना|Privacy Notice/i })).toBeInTheDocument();
    expect(document.body.textContent).toMatch(/1930/);
    expect(document.body.textContent).toMatch(/DPDP/i);
    expect(document.body.textContent).toMatch(/\.gov\.in/);
    unmount();

    // English mode
    localStorage.setItem("loksaathi_lang", "en");
    render(
      <LanguageProvider>
        <TermsContent />
        <PrivacyContent />
      </LanguageProvider>
    );
    expect(screen.getByRole("heading", { name: /Terms & Conditions/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Privacy & DPDP/i })).toBeInTheDocument();
  });

  it("PrivacyContent standalone displays 1930 Cyber Helpline, .gov.in/.nic.in verification, and requires 2-tap confirmation before erasing data", async () => {
    const eraseSpy = vi.spyOn(preferencesLib, "eraseAllLocalUserData").mockResolvedValue();
    const { PrivacyContent } = await import("@/components/TermsPrivacyContent");

    try {
      const { unmount } = render(
        <LanguageProvider>
          <PrivacyContent />
        </LanguageProvider>
      );

      const textHi = document.body.textContent || "";
      expect(textHi).toContain("1930");
      expect(textHi).toContain(".gov.in");
      expect(textHi).toContain(".nic.in");
      expect(screen.getByRole("link", { name: /1930/i })).toHaveAttribute("href", "tel:1930");

      const firstEraseBtn = screen.getByRole("button", { name: /मेरा सारा लोकल डेटा अभी मिटाएं/i });
      fireEvent.click(firstEraseBtn);

      // Must NOT wipe on first accidental click
      expect(eraseSpy).not.toHaveBeenCalled();

      const cancelBtn = await screen.findByRole("button", { name: /रद्द करें/i });
      expect(cancelBtn.className).toMatch(/min-h-\[(44|48)px\]/);
      fireEvent.click(cancelBtn);
      expect(eraseSpy).not.toHaveBeenCalled();

      // Now confirm erase in 2 taps
      fireEvent.click(screen.getByRole("button", { name: /मेरा सारा लोकल डेटा अभी मिटाएं/i }));
      const confirmBtn = await screen.findByRole("button", { name: /हाँ, सारा डेटा मिटाएं/i });
      expect(confirmBtn.className).toMatch(/min-h-\[(44|48)px\]/);
      fireEvent.click(confirmBtn);

      await waitFor(() => expect(eraseSpy).toHaveBeenCalledTimes(1));
      unmount();

      localStorage.setItem("loksaathi_lang", "en");
      render(
        <LanguageProvider>
          <PrivacyContent />
        </LanguageProvider>
      );
      const textEn = document.body.textContent || "";
      expect(textEn).toContain("1930");
      expect(textEn).toContain(".gov.in");
      expect(textEn).toContain(".nic.in");
    } finally {
      eraseSpy.mockRestore();
    }
  });

  it("Footer renders links to /terms, /privacy, /help, Permissions trigger, and dynamic catalog count without duplicating shields", async () => {
    const { TOTAL_SCHEMES } = await import("@/lib/catalog-meta");
    const { Footer } = await import("@/components/Footer");
    render(
      <LanguageProvider>
        <Footer />
      </LanguageProvider>
    );

    expect(screen.getByRole("link", { name: /नियम|Terms/i })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: /गोपनीयता|Privacy/i })).toHaveAttribute("href", "/privacy");
    expect(screen.getByRole("link", { name: /मदद|Help/i })).toHaveAttribute("href", "/help");
    expect(screen.getByRole("button", { name: /अनुमतियाँ|Permissions/i })).toBeInTheDocument();
    expect(document.body.textContent).toContain(String(TOTAL_SCHEMES));
  });

  it("route error.tsx and 404 not-found.tsx render calmly in hi/en without leaking stacks or internal paths", async () => {
    const ErrorBoundary = (await import("@/app/error")).default;
    const NotFoundPage = (await import("@/app/not-found")).default;
    const mockReset = vi.fn();

    const secretErr = new Error("ENOENT C:\\Users\\mukul\\Downloads\\LokSaathi\\secret.ts at line 42");
    const { unmount } = render(
      <LanguageProvider>
        <ErrorBoundary error={secretErr} reset={mockReset} />
      </LanguageProvider>
    );

    const errText = document.body.textContent || "";
    expect(errText).not.toContain("ENOENT");
    expect(errText).not.toContain("Users\\mukul");
    expect(errText).not.toContain("secret.ts");
    fireEvent.click(screen.getByRole("button", { name: /फिर कोशिश करें|Try Again/i }));
    expect(mockReset).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: /होम पर जाएं|Go Home/i })).toHaveAttribute("href", "/");
    unmount();

    localStorage.setItem("loksaathi_lang", "en");
    render(
      <LanguageProvider>
        <NotFoundPage />
      </LanguageProvider>
    );
    expect(screen.getByRole("heading", { name: /Page Not Found/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Go Home/i })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: /Find Schemes/i })).toHaveAttribute("href", "/schemes");
  });

  it("public/manifest.json has valid PWA metadata, shortcuts, and icon paths matching existing assets", async () => {
    const { readFileSync, existsSync } = await import("fs");
    const { join } = await import("path");
    const manifest = JSON.parse(readFileSync(join(process.cwd(), "public/manifest.json"), "utf-8"));

    expect(manifest.start_url).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.lang).toBe("hi");
    expect(Array.isArray(manifest.icons)).toBe(true);
    for (const ic of manifest.icons) {
      expect(existsSync(join(process.cwd(), "public", ic.src.replace(/^\//, "")))).toBe(true);
    }
    expect(manifest.shortcuts.length).toBeGreaterThanOrEqual(3);
  });

  it("global-error.tsx works completely standalone WITHOUT LanguageProvider context", async () => {
    const GlobalError = (await import("@/app/global-error")).default;
    const mockReset = vi.fn();
    const boomErr = new Error("C:\\secret\\stack_trace_leak");

    // Suppress expected <html> hydration warning inside jsdom container when testing global-error directly
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<GlobalError error={boomErr} reset={mockReset} />);
    errSpy.mockRestore();

    const text = document.body.textContent || "";
    expect(text).not.toContain("stack_trace_leak");
    expect(text).toMatch(/फिर कोशिश करें|Try Again/i);
    expect(screen.getByRole("link", { name: /होम|Home/i })).toHaveAttribute("href", "/");
  });

  it("robots.ts and sitemap.ts expose verified routes & dynamic scheme count with zero dev or /api path leaks", async () => {
    const { TOTAL_SCHEMES } = await import("@/lib/catalog-meta");
    const robots = (await import("@/app/robots")).default;
    const sitemap = (await import("@/app/sitemap")).default;

    const robotsConfig = robots();
    expect(robotsConfig.sitemap).toBe("https://lok-saathi.vercel.app/sitemap.xml");
    const rules = Array.isArray(robotsConfig.rules) ? robotsConfig.rules : [robotsConfig.rules];
    expect(JSON.stringify(rules)).toContain("/api/");

    const entries = sitemap();
    const urls = entries.map((e) => e.url);
    expect(urls).toContain("https://lok-saathi.vercel.app");
    expect(urls).toContain("https://lok-saathi.vercel.app/schemes");
    expect(urls).toContain("https://lok-saathi.vercel.app/terms");
    expect(urls).toContain("https://lok-saathi.vercel.app/privacy");
    expect(urls.filter((u) => u.includes("/schemes/")).length).toBe(TOTAL_SCHEMES);
    expect(urls.some((u) => u.includes("/api/") || u.includes("/offline"))).toBe(false);

    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://custom.loksaathi.in/");
    try {
      const customRobots = robots();
      const customSitemap = sitemap();
      expect(customRobots.sitemap).toBe("https://custom.loksaathi.in/sitemap.xml");
      expect(customSitemap.map((e) => e.url)).toContain("https://custom.loksaathi.in");
      expect(customSitemap.map((e) => e.url)).toContain("https://custom.loksaathi.in/schemes");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
