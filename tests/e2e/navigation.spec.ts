import { test, expect } from "@playwright/test";

test.describe("LokSaathi PWA Navigation & Core Flows", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("loksaathi_onboarding_v1_done", "true");
    });
  });

  test("home page loads and shows 3 primary CTAs", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(/योजना खोजें|Find Schemes/i).first()).toBeVisible();
    await expect(page.getByText(/दस्तावेज़ स्कैन|Scan Document/i).first()).toBeVisible();
    await expect(page.getByText(/सहेजी गई|Saved/i).first()).toBeVisible();
  });

  test("navigates to scheme discovery page", async ({ page }) => {
    await page.goto("/");
    await page.getByText(/योजना खोजें|Find Schemes/i).first().click();
    await expect(page).toHaveURL(/\/schemes/);
    await expect(page.getByRole("button", { name: /माइक|बोलें|mic/i })).toBeVisible();
  });

  test("navigates to document scanner page", async ({ page }) => {
    await page.goto("/");
    await page.getByText(/दस्तावेज़ स्कैन|Scan Document/i).first().click();
    await expect(page).toHaveURL(/\/document/);
    await expect(
      page.getByText(/कैमरा|फोटो|camera|photo/i).first()
    ).toBeVisible();
  });

  test("saved page loads with empty state message", async ({ page }) => {
    await page.goto("/saved");
    await expect(
      page.getByText(/सहेजी नहीं गई|No Saved Schemes/i)
    ).toBeVisible();
  });

  test("language switcher toggles language text between Hindi and English", async ({
    page,
  }) => {
    await page.goto("/");
    const hiBtn = page.getByRole("button", { name: /^हिन्दी$/i });
    const enBtn = page.getByRole("button", { name: /^English$/i });
    await expect(hiBtn).toBeVisible();
    await expect(enBtn).toBeVisible();
    await expect(hiBtn).toHaveAttribute("aria-pressed", "true");

    // Switch to English
    await enBtn.click();
    await expect(enBtn).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/Find Schemes/i).first()).toBeVisible();

    // Switch back to Hindi
    await hiBtn.click();
    await expect(hiBtn).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/योजना खोजें/i).first()).toBeVisible();
  });

  test("All Schemes tab supports offline typo-tolerant Orama search and 390px/1440px responsive layout with zero page errors", async ({
    page,
    context,
  }) => {
    const pageErrors: string[] = [];
    const onlineConsoleErrors: string[] = [];
    let isOfflinePhase = false;
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !isOfflinePhase) {
        onlineConsoleErrors.push(msg.text());
      }
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/schemes");
    const catalogTab = page.getByRole("button", { name: /सभी योजनाएं|All Schemes/i });
    const manifestResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/packs/manifest.json") && res.status() === 200
    );
    const centralPackPromise = page.waitForResponse(
      (res) => /\/packs\/central\.[a-f0-9]{8}\.json$/i.test(res.url()) && res.status() === 200
    );
    await catalogTab.click();
    await Promise.all([manifestResponsePromise, centralPackPromise]);
    await expect(page.getByPlaceholder(/योजना का नाम खोजें|Search schemes/i)).toBeVisible();
    await expect(page.getByText(/योजनाएं मिलीं|matched/i).first()).toBeVisible({ timeout: 10000 });

    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(mobileOverflow).toBe(false);

    // Switch browser context offline and verify debounced Orama search continues locally
    isOfflinePhase = true;
    await context.setOffline(true);
    const searchInput = page.getByPlaceholder(/योजना का नाम खोजें|Search schemes/i);
    await searchInput.fill("kishan");
    await expect(page.getByText(/पीएम-किसान|PM-KISAN/i).first()).toBeVisible({ timeout: 5000 });

    await page.setViewportSize({ width: 1440, height: 900 });
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(desktopOverflow).toBe(false);

    await context.setOffline(false);

    expect(onlineConsoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("production build enforces strict CSP (no unsafe-eval), registers active Service Worker, and renders offline cleanly", async ({
    page,
    context,
  }) => {
    const pageErrors: string[] = [];
    const onlineConsoleErrors: string[] = [];
    let isOfflinePhase = false;

    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !isOfflinePhase) {
        onlineConsoleErrors.push(msg.text());
      }
    });

    const homeRes = await page.goto("/", { waitUntil: "networkidle" });
    expect(homeRes?.status()).toBe(200);

    const csp = homeRes?.headers()["content-security-policy"] || "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("worker-src 'self'");

    const isProdRun = Boolean(process.env.CI) || process.env.PLAYWRIGHT_PROD === "1";
    if (isProdRun) {
      expect(csp).not.toContain("'unsafe-eval'");

      const swReady = await page.evaluate(async () => {
        if (!("serviceWorker" in navigator)) return false;
        const reg = await navigator.serviceWorker.ready;
        return Boolean(reg.active);
      });
      expect(swReady).toBe(true);

      await page.goto("/offline", { waitUntil: "networkidle" });
      await expect(page.getByText(/ऑफ़लाइन|Offline/i).first()).toBeVisible();

      isOfflinePhase = true;
      await context.setOffline(true);
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(page.locator("h1")).toBeVisible();
      await context.setOffline(false);
    }

    expect(onlineConsoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
