"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Sparkles, CheckCircle2, RefreshCw, Volume2, VolumeX, X } from "lucide-react";
import { useLanguage } from "@/components/LanguageContext";
import { useSpeechSynthesis } from "@/hooks/useSpeechSynthesis";
import { ONBOARDING_STORAGE_KEY } from "@/components/OnboardingGuide";
import {
  applyLiveAppUpdate,
  evaluateAppUpdateState,
  getBundledRelease,
  parseRemoteReleaseManifest,
  readSeenBuildId,
  UPDATE_DISMISSED_SESSION_KEY,
  writeSeenBuildId,
  type ReleaseManifest,
  type UpdateNoticeKind,
} from "@/lib/release-notes";

interface AppUpdateNotifierProps {
  checkDelayMs?: number;
}

const CHECK_THROTTLE_MS = 30 * 60 * 1000;

export function AppUpdateNotifier({ checkDelayMs = 1400 }: AppUpdateNotifierProps) {
  const { language } = useLanguage();
  const { speak, stop, isPlaying, isSupported, prewarmTTS } = useSpeechSynthesis();
  const [noticeKind, setNoticeKind] = useState<UpdateNoticeKind>("none");
  const [isManualOpen, setIsManualOpen] = useState(false);
  const [release, setRelease] = useState<ReleaseManifest>(() => getBundledRelease());
  const [isUpdating, setIsUpdating] = useState(false);

  const lastCheckedRef = useRef(0);
  const pushedHistoryRef = useRef(false);
  const primaryBtnRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const isMountedRef = useRef(true);
  const onboardingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isOpen = noticeKind !== "none" || isManualOpen;
  const isModalMode = isManualOpen || noticeKind === "remote_available";
  const isBannerMode = !isManualOpen && noticeKind === "just_updated";

  const dismissModal = useCallback(
    (fromPopState = false) => {
      stop();
      const targetId = release.buildId;
      if (noticeKind === "just_updated") {
        writeSeenBuildId(targetId);
      } else if (noticeKind === "remote_available") {
        try {
          sessionStorage.setItem(UPDATE_DISMISSED_SESSION_KEY, "true");
        } catch {}
      }

      setNoticeKind("none");
      setIsManualOpen(false);

      if (!fromPopState && pushedHistoryRef.current && typeof window !== "undefined") {
        pushedHistoryRef.current = false;
        if (window.history?.state?.loksaathiModal === "update") {
          try {
            window.history.back();
          } catch {}
        }
      } else {
        pushedHistoryRef.current = false;
      }

      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && typeof prev.focus === "function") {
        if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
        focusTimerRef.current = setTimeout(() => {
          focusTimerRef.current = null;
          if (isMountedRef.current) prev.focus();
        }, 0);
      }
    },
    [noticeKind, release.buildId, stop]
  );

  const runUpdateCheck = useCallback(
    async ({ forceShow = false, bypassThrottle = false } = {}) => {
      if (typeof window === "undefined") return;
      const now = Date.now();
      if (!bypassThrottle && !forceShow && now - lastCheckedRef.current < CHECK_THROTTLE_MS) {
        return;
      }
      lastCheckedRef.current = now;

      const bundled = getBundledRelease();
      const seenBuildId = readSeenBuildId();

      // Never collide with first-launch onboarding or another active dialog during automatic checks
      let onboardingDone = false;
      try {
        onboardingDone = localStorage.getItem(ONBOARDING_STORAGE_KEY) === "true";
      } catch {
        onboardingDone = false;
      }
      if (!forceShow && !onboardingDone) return;

      if (!forceShow) {
        try {
          if (sessionStorage.getItem(UPDATE_DISMISSED_SESSION_KEY) === "true") {
            return;
          }
        } catch {}
        if (document.querySelector('[role="dialog"]')) {
          return;
        }
      }

      let hasWaitingWorker = false;
      if ("serviceWorker" in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg?.waiting) {
            hasWaitingWorker = true;
          }
        } catch {}
      }
      if (!isMountedRef.current) return;

      let remote: ReleaseManifest | null = null;
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
        try {
          const res = await fetch("/release-manifest.json", {
            cache: "no-store",
            ...(controller ? { signal: controller.signal } : {}),
          });
          if (res.ok) {
            const json = await res.json().catch(() => null);
            remote = parseRemoteReleaseManifest(json);
          }
        } catch {
          // Offline or aborted check — fail silently without console spam
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      if (!isMountedRef.current) return;

      const evaluation = evaluateAppUpdateState({
        bundled,
        remote,
        seenBuildId,
        hasWaitingWorker,
      });

      if (evaluation.shouldPersistBaseline) {
        writeSeenBuildId(bundled.buildId);
      }

      if (forceShow) {
        setRelease(evaluation.release || bundled);
        if (evaluation.kind === "remote_available") {
          setNoticeKind("remote_available");
          setIsManualOpen(false);
        } else {
          setNoticeKind("none");
          setIsManualOpen(true);
        }
        return;
      }

      if (evaluation.kind !== "none") {
        setRelease(evaluation.release);
        setNoticeKind(evaluation.kind);
      }
    },
    []
  );

  // Initial check + onboarding completion + SW update + visibility/online re-checks
  useEffect(() => {
    isMountedRef.current = true;
    if (typeof window === "undefined") return;

    let active = true;
    const timer = setTimeout(() => {
      if (active) void runUpdateCheck();
    }, checkDelayMs);

    const onOnboardingCompleted = () => {
      if (onboardingTimerRef.current) clearTimeout(onboardingTimerRef.current);
      onboardingTimerRef.current = setTimeout(() => {
        onboardingTimerRef.current = null;
        if (active) void runUpdateCheck({ bypassThrottle: true });
      }, 400);
    };

    const onManualOpen = () => {
      void runUpdateCheck({ forceShow: true, bypassThrottle: true });
    };

    const onVisibilityOrOnline = () => {
      if (document.visibilityState === "visible") {
        void runUpdateCheck();
      }
    };

    window.addEventListener("loksaathi_onboarding_completed", onOnboardingCompleted);
    window.addEventListener("loksaathi_open_release_notes", onManualOpen);
    document.addEventListener("visibilitychange", onVisibilityOrOnline);
    window.addEventListener("online", onVisibilityOrOnline);

    let cleanupSwListener: (() => void) | undefined;
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (!active || !reg) return;
          const handleUpdateFound = () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener("statechange", () => {
              if (active && installing.state === "installed" && navigator.serviceWorker.controller) {
                void runUpdateCheck({ bypassThrottle: true });
              }
            });
          };
          reg.addEventListener("updatefound", handleUpdateFound);
          cleanupSwListener = () => reg.removeEventListener("updatefound", handleUpdateFound);
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      isMountedRef.current = false;
      clearTimeout(timer);
      if (onboardingTimerRef.current) {
        clearTimeout(onboardingTimerRef.current);
        onboardingTimerRef.current = null;
      }
      if (focusTimerRef.current) {
        clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
      window.removeEventListener("loksaathi_onboarding_completed", onOnboardingCompleted);
      window.removeEventListener("loksaathi_open_release_notes", onManualOpen);
      document.removeEventListener("visibilitychange", onVisibilityOrOnline);
      window.removeEventListener("online", onVisibilityOrOnline);
      cleanupSwListener?.();
    };
  }, [checkDelayMs, runUpdateCheck]);

  // Modal accessibility: focus restore, Escape, and Android hardware Back (popstate) ONLY in modal mode
  useEffect(() => {
    if (!isModalMode || typeof window === "undefined") return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    if (!pushedHistoryRef.current && window.history?.state?.loksaathiModal !== "update") {
      try {
        window.history.pushState(
          { ...(window.history.state || {}), loksaathiModal: "update" },
          ""
        );
        pushedHistoryRef.current = true;
      } catch {}
    }

    const focusTimer = setTimeout(() => {
      primaryBtnRef.current?.focus();
    }, 30);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        dismissModal(false);
      }
    };
    const onPopState = () => {
      dismissModal(true);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("popstate", onPopState);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("popstate", onPopState);
    };
  }, [dismissModal, isModalMode]);

  if (!isOpen) return null;

  const isRemoteAvailable = noticeKind === "remote_available";
  const bullets = language === "hi" ? release.highlights_hi : release.highlights_en;
  const heading = isRemoteAvailable
    ? language === "hi"
      ? release.title_hi || `नया अपडेट उपलब्ध है — LokSaathi v${release.version}`
      : release.title_en || `New Update Available — LokSaathi v${release.version}`
    : noticeKind === "just_updated"
    ? language === "hi"
      ? `लोकसाथी नया वर्ज़न v${release.version} पर अपडेट हो गया है`
      : `LokSaathi Updated to v${release.version}`
    : language === "hi"
    ? `नया क्या है — LokSaathi v${release.version}`
    : `What's New — LokSaathi v${release.version}`;

  const speechSummary = [heading, ...bullets].join(". ");

  const handleAudioToggle = () => {
    prewarmTTS();
    if (isPlaying) {
      stop();
    } else {
      speak(speechSummary, language);
    }
  };

  const handleApplyUpdate = async () => {
    if (isUpdating) return;
    stop();
    setIsUpdating(true);
    await applyLiveAppUpdate(release.buildId);
  };

  if (isBannerMode) {
    return (
      <aside
        role="status"
        aria-live="polite"
        aria-label={heading}
        data-testid="app-updated-banner"
        className="fixed top-16 left-3 right-3 max-w-lg mx-auto z-40"
      >
        <div className="bg-white border border-emerald-200 rounded-2xl shadow-lg p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-extrabold mb-1">
                <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>
                  {language === "hi" ? "ताज़ा अपडेट लागू" : "Updated"} • v{release.version}
                </span>
              </div>
              <h2 className="text-sm font-black text-slate-900 leading-snug">{heading}</h2>
            </div>

            <button
              type="button"
              onClick={() => dismissModal(false)}
              aria-label={language === "hi" ? "बंद करें" : "Dismiss"}
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800 shrink-0 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <ul className="space-y-1.5 bg-slate-50 border border-slate-200 rounded-xl p-3 max-h-40 overflow-y-auto">
            {bullets.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2 text-xs text-slate-800 leading-relaxed">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {isSupported && (
              <button
                type="button"
                onClick={handleAudioToggle}
                aria-label={
                  isPlaying
                    ? language === "hi"
                      ? "आवाज रोकें"
                      : "Stop audio"
                    : language === "hi"
                    ? "सुनें"
                    : "Listen"
                }
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  isPlaying
                    ? "bg-amber-100 text-amber-900 border-amber-300"
                    : "bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200"
                }`}
              >
                {isPlaying ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                <span>
                  {isPlaying
                    ? language === "hi"
                      ? "रोकें"
                      : "Stop"
                    : language === "hi"
                    ? "सुनें"
                    : "Listen"}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => dismissModal(false)}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>{language === "hi" ? "ठीक है" : "Got It"}</span>
            </button>
          </div>
        </div>
      </aside>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="loksaathi-update-dialog-title"
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-4 pb-20 sm:pb-6"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={language === "hi" ? "अपडेट सूचना बंद करें" : "Dismiss update notice"}
        onClick={() => dismissModal(false)}
        className="fixed inset-0 w-full h-full cursor-default bg-transparent"
      />

      <div className="relative z-10 w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[85dvh]">
        {/* Header */}
        <div className="px-5 py-4 bg-linear-to-r from-blue-600 to-indigo-600 text-white flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/20 text-[11px] font-extrabold uppercase tracking-wider mb-1.5">
              <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>
                {isRemoteAvailable
                  ? language === "hi"
                    ? "नया अपडेट उपलब्ध"
                    : "Update Available"
                  : language === "hi"
                  ? "ताज़ा सुधार"
                  : "Release Notes"}{" "}
                • v{release.version}
              </span>
            </div>
            <h2 id="loksaathi-update-dialog-title" className="text-base sm:text-lg font-black leading-snug">
              {heading}
            </h2>
            {release.date && (
              <p className="text-[11px] text-blue-100 mt-0.5 font-medium">
                {language === "hi" ? `जारी दिनांक: ${release.date}` : `Released: ${release.date}`}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isSupported && (
              <button
                type="button"
                onClick={handleAudioToggle}
                aria-label={
                  isPlaying
                    ? language === "hi"
                      ? "आवाज रोकें"
                      : "Stop audio"
                    : language === "hi"
                    ? "सुनें"
                    : "Listen"
                }
                className={`min-h-[44px] px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isPlaying
                    ? "bg-amber-300 text-slate-950"
                    : "bg-white/15 hover:bg-white/25 text-white"
                }`}
              >
                {isPlaying ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                <span>
                  {isPlaying
                    ? language === "hi"
                      ? "रोकें"
                      : "Stop"
                    : language === "hi"
                    ? "सुनें"
                    : "Listen"}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => dismissModal(false)}
              aria-label={language === "hi" ? "बंद करें" : "Close"}
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full bg-white/15 hover:bg-white/25 text-white shrink-0 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Body: Bullet Points */}
        <div className="p-5 overflow-y-auto space-y-3.5">
          <p className="text-xs sm:text-sm text-slate-700 leading-relaxed font-medium">
            {isRemoteAvailable
              ? language === "hi"
                ? "नीचे बताए गए नए सुधार देखें और एक टैप में ताज़ा वर्ज़न लागू करें:"
                : "Review what was improved below and apply the latest version in one tap:"
              : language === "hi"
              ? "इस वर्ज़न में नागरिकों के लिए ये मुख्य सुधार और नई सुविधाएँ जोड़ी गई हैं:"
              : "Here is what was fixed and improved in this version of LokSaathi:"}
          </p>

          <ul className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-2xl p-3.5">
            {bullets.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-800 leading-relaxed">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row-reverse items-stretch sm:items-center gap-2">
          {isRemoteAvailable ? (
            <>
              <button
                ref={primaryBtnRef}
                type="button"
                disabled={isUpdating}
                onClick={() => void handleApplyUpdate()}
                className="min-h-[48px] flex-1 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${isUpdating ? "animate-spin" : ""}`} aria-hidden="true" />
                <span>
                  {isUpdating
                    ? language === "hi"
                      ? "अपडेट हो रहा है..."
                      : "Updating..."
                    : language === "hi"
                    ? "अभी अपडेट करें (1-टैप रीलोड)"
                    : "Update & Reload Now"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => dismissModal(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                {language === "hi" ? "बाद में याद दिलाएं" : "Remind Me Later"}
              </button>
            </>
          ) : (
            <button
              ref={primaryBtnRef}
              type="button"
              onClick={() => dismissModal(false)}
              className="min-h-[48px] w-full px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>{language === "hi" ? "बढ़िया, समझ गया" : "Got It"}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
