"use client";

import React, { useState, useEffect } from "react";
import { Download, X, Share, PlusSquare } from "lucide-react";
import { useLanguage } from "@/components/LanguageContext";
import { ONBOARDING_STORAGE_KEY } from "@/components/OnboardingGuide";
import { usePwaInstall } from "@/hooks/usePwaInstall";

const safeGetSession = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

const safeSetSession = (key: string, val: string): void => {
  try {
    sessionStorage.setItem(key, val);
  } catch {}
};

const safeGetLocal = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

export function PWAInstallBanner() {
  const { language } = useLanguage();
  const { isStandalone, isIOS, hasNativePrompt, triggerInstall } = usePwaInstall();
  const [showBanner, setShowBanner] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || isStandalone) return;
    if (safeGetSession("loksaathi_install_dismissed") === "true") return;

    const isOnboardingDone = safeGetLocal(ONBOARDING_STORAGE_KEY) === "true";
    if (isOnboardingDone && hasNativePrompt) {
      setShowBanner(true);
    }

    let timer: NodeJS.Timeout | undefined;
    if (isIOS && isOnboardingDone) {
      timer = setTimeout(() => {
        if (safeGetSession("loksaathi_install_dismissed") !== "true") {
          setShowBanner(true);
        }
      }, 3000);
    }

    const handleOnboardingCompleted = () => {
      if (safeGetSession("loksaathi_install_dismissed") === "true") return;
      if (hasNativePrompt || isIOS) {
        setShowBanner(true);
      }
    };

    const handleOnboardingOpened = () => {
      setShowBanner(false);
    };

    window.addEventListener("loksaathi_onboarding_completed", handleOnboardingCompleted);
    window.addEventListener("loksaathi_open_onboarding", handleOnboardingOpened);

    return () => {
      window.removeEventListener("loksaathi_onboarding_completed", handleOnboardingCompleted);
      window.removeEventListener("loksaathi_open_onboarding", handleOnboardingOpened);
      if (timer) clearTimeout(timer);
    };
  }, [hasNativePrompt, isIOS, isStandalone]);

  const handleInstallClick = async () => {
    const result = await triggerInstall();
    if (result === "accepted") {
      setShowBanner(false);
    } else if (result === "manual" && isIOS) {
      setShowIOSGuide(true);
    }
  };

  const handleDismiss = () => {
    setShowBanner(false);
    safeSetSession("loksaathi_install_dismissed", "true");
  };

  if (!showBanner) return null;

  return (
    <aside aria-label="App installation" className="fixed bottom-20 left-4 right-4 max-w-lg mx-auto z-40 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <div className="bg-slate-900 text-white rounded-2xl p-4 shadow-xl border border-slate-800 flex flex-col gap-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center font-bold text-lg shrink-0">
              लो
            </div>
            <div>
              <h4 className="text-sm font-bold leading-tight">
                {language === "hi"
                  ? "लोकसाथी ऐप इंस्टॉल करें"
                  : "Install LokSaathi App"}
              </h4>
              <p className="text-xs text-slate-300 mt-0.5">
                {language === "hi"
                  ? "बिना इंटरनेट भी सहेजी गई योजनाएं देखें"
                  : "Access saved schemes offline anytime"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDismiss}
            aria-label="बंद करें (Close)"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-full text-slate-400 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* iOS Safari Instruction Modal / Tooltip */}
        {showIOSGuide && isIOS && (
          <div className="p-2.5 bg-slate-800 rounded-xl text-xs text-slate-200 border border-slate-700 space-y-1">
            <p className="font-semibold text-amber-300">
              {language === "hi" ? "iPhone / iPad पर इंस्टॉल करने का तरीका:" : "How to install on iOS:"}
            </p>
            <p className="flex items-center gap-1.5">
              1. Safari में नीचे <Share className="w-3.5 h-3.5 text-blue-400" /> (Share) बटन दबाएं।
            </p>
            <p className="flex items-center gap-1.5">
              2. नीचे स्क्रॉल करके <PlusSquare className="w-3.5 h-3.5 text-emerald-400" /> &apos;Add to Home Screen&apos; चुनें।
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={handleInstallClick}
            className="flex-1 min-h-[44px] py-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs transition-colors flex items-center justify-center gap-1.5 shadow-sm active:scale-95"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {isIOS
                ? language === "hi"
                  ? "इंस्टॉल गाइड देखें"
                  : "View Install Steps"
                : language === "hi"
                ? "फोन में इंस्टॉल करें"
                : "Install on Device"}
            </span>
          </button>

          <button
            type="button"
            onClick={handleDismiss}
            className="min-h-[44px] py-2 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors"
          >
            {language === "hi" ? "बाद में" : "Later"}
          </button>
        </div>
      </div>
    </aside>
  );
}
