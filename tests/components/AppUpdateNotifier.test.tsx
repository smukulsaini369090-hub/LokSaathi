import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/LanguageContext";
import { ONBOARDING_STORAGE_KEY } from "@/components/OnboardingGuide";
import { AppUpdateNotifier } from "@/components/AppUpdateNotifier";
import {
  evaluateAppUpdateState,
  getBundledRelease,
  parseRemoteReleaseManifest,
  SEEN_BUILD_STORAGE_KEY,
  UPDATE_DISMISSED_SESSION_KEY,
} from "@/lib/release-notes";
import { buildReleaseManifest } from "../../scripts/build-release-manifest.mjs";

describe("In-App Release Updates & What's Fixed Notifier", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(ONBOARDING_STORAGE_KEY, "true");
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("buildReleaseManifest emits deterministic bilingual manifest and auto-appends new commit bullets", () => {
    const manifest = buildReleaseManifest({
      quiet: true,
      env: { VERCEL_GIT_COMMIT_SHA: "abc1234def5678" } as unknown as NodeJS.ProcessEnv,
      gitExec: (_root, args) => {
        if (args[0] === "log") {
          return "fix(ux): repair ration card filter\nfeat: add offline progress indicator";
        }
        return "abc1234";
      },
    });

    expect(manifest.buildId).toMatch(/^1\.6\.0-abc1234-[a-f0-9]{8}$/);
    expect(manifest.highlights_hi.length).toBeGreaterThanOrEqual(2);
    expect(manifest.highlights_en[0]).toBe("Repair ration card filter");
    expect(manifest.highlights_en[1]).toBe("Add offline progress indicator");
  });

  it("evaluates update states cleanly for Day-1 users, remote updates, and post-reload users", () => {
    const bundled = getBundledRelease();

    // Brand-new visitor on latest build: silent baseline (no Day-1 popup)
    const day1 = evaluateAppUpdateState({ bundled, remote: bundled, seenBuildId: null });
    expect(day1.kind).toBe("none");
    expect(day1.shouldPersistBaseline).toBe(true);

    // Remote deploy mismatch: prompt live Update Now
    const newer = { ...bundled, version: "1.7.0", buildId: "1.7.0-next9999" };
    const remoteDiff = evaluateAppUpdateState({
      bundled,
      remote: newer,
      seenBuildId: bundled.buildId,
    });
    expect(remoteDiff.kind).toBe("remote_available");
    expect(remoteDiff.release.version).toBe("1.7.0");

    // Returning user already silently reloaded via skipWaiting onto new bundled build
    const postReload = evaluateAppUpdateState({
      bundled,
      remote: bundled,
      seenBuildId: "1.5.0-old1111",
    });
    expect(postReload.kind).toBe("just_updated");
    expect(parseRemoteReleaseManifest(newer)?.buildId).toBe("1.7.0-next9999");
  });

  it("renders accessible bullet-point update popup when newer release is deployed and supports Escape/Later dismissal", async () => {
    const bundled = getBundledRelease();
    localStorage.setItem(SEEN_BUILD_STORAGE_KEY, bundled.buildId);

    global.fetch = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes("/release-manifest.json")) {
        return new Response(
          JSON.stringify({
            version: "1.7.0",
            buildId: "1.7.0-live9999-a1b2c3d4",
            date: "2026-12-16",
            title_hi: "नया अपडेट उपलब्ध है — LokSaathi v1.7.0",
            title_en: "New Update Available — LokSaathi v1.7.0",
            highlights_hi: [
              "योजना खोज अब 2x तेज़ हो गई है।",
              "राशन कार्ड फिल्टर में सुधार किया गया।",
            ],
            highlights_en: [
              "Scheme search is now 2x faster.",
              "Fixed ration card filter.",
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    render(
      <LanguageProvider>
        <AppUpdateNotifier checkDelayMs={10} />
      </LanguageProvider>
    );

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveTextContent(/नया अपडेट उपलब्ध है — LokSaathi v1\.7\.0/i);
    expect(dialog).toHaveTextContent("योजना खोज अब 2x तेज़ हो गई है।");
    expect(dialog).toHaveTextContent("राशन कार्ड फिल्टर में सुधार किया गया।");

    const updateBtn = screen.getByRole("button", { name: /अभी अपडेट करें|Update & Reload/i });
    const laterBtn = screen.getByRole("button", { name: /बाद में याद दिलाएं|Remind Me Later/i });
    expect(updateBtn.className).toContain("min-h-[48px]");
    expect(laterBtn.className).toContain("min-h-[44px]");

    // Escape dismisses cleanly and persists session dismissal
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sessionStorage.getItem(UPDATE_DISMISSED_SESSION_KEY)).toBe("true");
  });

  it("opens on manual loksaathi_open_release_notes trigger and fails silently when offline", async () => {
    const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    global.fetch = vi.fn().mockRejectedValue(new Error("ERR_INTERNET_DISCONNECTED")) as unknown as typeof fetch;

    render(
      <LanguageProvider>
        <AppUpdateNotifier checkDelayMs={10} />
      </LanguageProvider>
    );

    await new Promise((r) => setTimeout(r, 40));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(consoleErrSpy).not.toHaveBeenCalled();

    // User clicks "What's New" in Help Center even while offline
    act(() => {
      window.dispatchEvent(new Event("loksaathi_open_release_notes"));
    });

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/LokSaathi v\d+\.\d+\.\d+/i);
    expect(dialog.querySelectorAll("li").length).toBeGreaterThanOrEqual(2);

    // Confirm hardware back popstate dismisses cleanly
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not trigger state updates after unmount when release manifest fetch settles late", async () => {
    const bundled = getBundledRelease();
    localStorage.setItem(SEEN_BUILD_STORAGE_KEY, bundled.buildId);

    let resolveFetch!: (res: Response) => void;
    global.fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    ) as unknown as typeof fetch;

    const { unmount } = render(
      <LanguageProvider>
        <AppUpdateNotifier checkDelayMs={5} />
      </LanguageProvider>
    );

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    unmount();
    // Drain React's unmount passive-effect scheduler flush before simulating jsdom teardown
    await new Promise((r) => setTimeout(r, 10));

    const savedWindow = globalThis.window;
    Reflect.deleteProperty(globalThis, "window");
    try {
      resolveFetch(
        new Response(
          JSON.stringify({
            version: "1.7.0",
            buildId: "1.7.0-next-deadbeef",
            highlights_hi: ["सुधार १"],
            highlights_en: ["Improvement 1"],
          }),
          { status: 200 }
        )
      );
      await new Promise((r) => setTimeout(r, 10));
    } finally {
      globalThis.window = savedWindow;
    }
  });
});
