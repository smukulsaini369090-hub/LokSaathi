"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, Search, FileText, Bookmark, HelpCircle, Download, X, Share, PlusSquare } from "lucide-react";
import { useLanguage } from "@/components/LanguageContext";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { usePwaInstall } from "@/hooks/usePwaInstall";

export function Header() {
  const pathname = usePathname();
  const { language } = useLanguage();
  const { isStandalone, isIOS, triggerInstall } = usePwaInstall();
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const installBtnRef = useRef<HTMLButtonElement>(null);
  const closeDialogBtnRef = useRef<HTMLButtonElement>(null);

  const desktopLinks = [
    { href: "/", label: language === "hi" ? "होम" : "Home" },
    { href: "/schemes", label: language === "hi" ? "योजनाएं" : "Schemes" },
    { href: "/document", label: language === "hi" ? "दस्तावेज़" : "Document" },
    { href: "/saved", label: language === "hi" ? "सहेजी गई" : "Saved" },
  ];

  useEffect(() => {
    if (!showInstallGuide) return;
    closeDialogBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowInstallGuide(false);
        installBtnRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showInstallGuide]);

  const handleInstallClick = async () => {
    const result = await triggerInstall();
    if (result === "manual") {
      setShowInstallGuide(true);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-gray-200">
        <div className="max-w-4xl mx-auto px-2.5 sm:px-4 h-14 flex items-center justify-between gap-1 sm:gap-2">
          <Link href="/" className="flex items-center gap-1.5 sm:gap-2 min-h-[44px] shrink-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-lg shadow-sm shrink-0">
              लो
            </div>
            <div translate="no" className="notranslate">
              <span className="font-extrabold text-sm sm:text-base tracking-tight text-gray-900 block leading-tight whitespace-nowrap">
                {language === "hi" ? "लोकसाथी" : "LokSaathi"}{" "}
                <span className="text-blue-600 font-semibold text-xs max-[460px]:hidden">
                  {language === "hi" ? "LokSaathi" : "लोकसाथी"}
                </span>
              </span>
            </div>
          </Link>

          <nav
            aria-label={language === "hi" ? "मुख्य नेविगेशन" : "Primary Navigation"}
            className="hidden md:flex items-center gap-1"
          >
            {desktopLinks.map((item) => {
              const isActive = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center transition-colors whitespace-nowrap ${
                    isActive
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-1 sm:gap-2 min-w-0">
            {!isStandalone && (
              <button
                ref={installBtnRef}
                type="button"
                onClick={() => void handleInstallClick()}
                aria-label={language === "hi" ? "ऑफ़लाइन ऐप इंस्टॉल करें" : "Install Offline App"}
                title={language === "hi" ? "ऑफ़लाइन ऐप इंस्टॉल करें" : "Install Offline App"}
                className="min-h-[44px] px-2 sm:px-3 py-1.5 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1 sm:gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="sm:hidden">{language === "hi" ? "इंस्टॉल" : "Install"}</span>
                <span className="hidden sm:inline">
                  {language === "hi" ? "ऑफ़लाइन ऐप इंस्टॉल करें" : "Install Offline App"}
                </span>
              </button>
            )}
            <Link
              href="/help"
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full text-slate-600 hover:text-blue-600 hover:bg-slate-100 transition-colors shrink-0"
              title={language === "hi" ? "मदद व डिवाइस सेटअप" : "Help & Device Setup"}
              aria-label={language === "hi" ? "मदद केंद्र" : "Help Center"}
            >
              <HelpCircle className="w-5 h-5" />
            </Link>
            <LanguageSwitcher />
          </div>
        </div>
      </header>

      {showInstallGuide && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="loksaathi-install-dialog-title"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setShowInstallGuide(false);
              installBtnRef.current?.focus();
            }
          }}
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label={language === "hi" ? "डायलॉग बंद करें" : "Dismiss install dialog"}
            onClick={() => {
              setShowInstallGuide(false);
              installBtnRef.current?.focus();
            }}
            className="fixed inset-0 w-full h-full cursor-default bg-transparent"
          />
          <div className="relative z-10 bg-white rounded-3xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="loksaathi-install-dialog-title"
                  className="text-base font-bold text-slate-900"
                >
                  {language === "hi"
                    ? "लोकसाथी ऑफ़लाइन ऐप इंस्टॉल करें"
                    : "Install LokSaathi Offline App"}
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  {language === "hi"
                    ? "एक बार इंस्टॉल करने के बाद बिना इंटरनेट भी सहेजी गई योजनाएं और खोज चलती है।"
                    : "Works offline anytime with saved schemes and local search cached on your device."}
                </p>
              </div>
              <button
                ref={closeDialogBtnRef}
                type="button"
                onClick={() => {
                  setShowInstallGuide(false);
                  installBtnRef.current?.focus();
                }}
                aria-label={language === "hi" ? "बंद करें" : "Close"}
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2 text-xs text-slate-700 bg-slate-50 rounded-2xl p-3.5 border border-slate-200">
                <li className="flex items-center gap-2">
                  <span>1.</span>
                  <span>
                    {language === "hi" ? "Safari में नीचे " : "Tap "}
                    <Share className="inline w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                    {language === "hi" ? " Share बटन दबाएं।" : " Share in Safari."}
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <span>2.</span>
                  <span>
                    <PlusSquare className="inline w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />{" "}
                    {language === "hi"
                      ? "'Add to Home Screen' चुनें और Add दबाएं।"
                      : "Select 'Add to Home Screen' and confirm Add."}
                  </span>
                </li>
              </ol>
            ) : (
              <ul className="space-y-2 text-xs text-slate-700 bg-slate-50 rounded-2xl p-3.5 border border-slate-200 list-disc list-inside">
                <li>
                  <strong className="text-slate-900">
                    {language === "hi" ? "Android (Chrome/Edge):" : "Android (Chrome/Edge):"}
                  </strong>{" "}
                  {language === "hi"
                    ? "ऊपर-दाएं मेनू (⋮) -> 'Install app' / 'Add to Home screen' चुनें।"
                    : "Open browser menu (⋮) -> tap 'Install app' or 'Add to Home screen'."}
                </li>
                <li>
                  <strong className="text-slate-900">
                    {language === "hi" ? "Desktop (Chrome/Edge):" : "Desktop (Chrome/Edge):"}
                  </strong>{" "}
                  {language === "hi"
                    ? "एड्रेस बार के दाईं तरफ इंस्टॉल आइकन (⊕) या ब्राउज़र मेनू -> 'Install LokSaathi' क्लिक करें।"
                    : "Click the install icon (⊕) in the address bar or browser menu -> 'Install LokSaathi'."}
                </li>
              </ul>
            )}

            <button
              type="button"
              onClick={() => {
                setShowInstallGuide(false);
                installBtnRef.current?.focus();
              }}
              className="w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-colors"
            >
              {language === "hi" ? "समझ गया" : "Got it"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function BottomNav() {
  const pathname = usePathname();
  const { language } = useLanguage();

  const navItems = [
    {
      href: "/",
      label: language === "hi" ? "होम" : "Home",
      icon: Home,
    },
    {
      href: "/schemes",
      label: language === "hi" ? "योजनाएं" : "Schemes",
      icon: Search,
    },
    {
      href: "/document",
      label: language === "hi" ? "दस्तावेज़" : "Document",
      icon: FileText,
    },
    {
      href: "/saved",
      label: language === "hi" ? "सहेजी गई" : "Saved",
      icon: Bookmark,
    },
  ];

  return (
    <nav
      aria-label={language === "hi" ? "मोबाइल मुख्य नेविगेशन" : "Mobile Navigation"}
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-gray-200 shadow-lg pb-safe"
    >
      <div className="max-w-2xl mx-auto px-2 h-16 flex items-center justify-around">
        {navItems.map((item) => {
          const isActive = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center justify-center flex-1 py-1 transition-colors ${
                isActive ? "text-blue-600 font-bold" : "text-gray-500 hover:text-gray-800"
              }`}
            >
              <Icon className={`w-5 h-5 mb-0.5 ${isActive ? "stroke-[2.5]" : ""}`} />
              <span className="text-[11px] leading-tight">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
