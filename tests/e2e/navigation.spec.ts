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
});
