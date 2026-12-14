"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { WifiOff, BookmarkCheck, RefreshCw, Search } from "lucide-react";
import { useLanguage } from "@/components/LanguageContext";
import { SchemeDetailClient } from "@/components/SchemeDetailClient";
import { getSavedSchemes } from "@/lib/offline";
import type { Scheme } from "@/lib/scheme-types";
import type { SchemeMatch } from "@/lib/scheme-matcher";

interface OfflineSchemeFallbackProps {
  onRetry?: () => void;
}

export function OfflineSchemeFallback({ onRetry }: OfflineSchemeFallbackProps) {
  const { language } = useLanguage();
  const [matchedScheme, setMatchedScheme] = useState<Scheme | null>(null);
  const [savedList, setSavedList] = useState<SchemeMatch[]>([]);
  const [checkedLocal, setCheckedLocal] = useState(false);

  useEffect(() => {
    let active = true;
    async function resolveFromLocalStorage() {
      try {
        const pathname = typeof window !== "undefined" ? window.location.pathname : "";
        const slugMatch = pathname.match(/^\/schemes\/([^/?#]+)/i);
        let targetKey = "";
        if (slugMatch?.[1]) {
          try {
            targetKey = decodeURIComponent(slugMatch[1]).trim().toLowerCase();
          } catch {
            targetKey = slugMatch[1].trim().toLowerCase();
          }
        }

        const saved = await getSavedSchemes();
        if (!active) return;
        setSavedList(saved);

        if (targetKey) {
          const hit = saved.find(
            (m) =>
              m.scheme.id.toLowerCase() === targetKey ||
              (m.scheme.scheme_code && m.scheme.scheme_code.toLowerCase() === targetKey)
          );
          if (hit) {
            setMatchedScheme(hit.scheme);
            return;
          }

          if (typeof caches !== "undefined") {
            const cachedResp = await caches.match("/api/schemes").catch(() => undefined);
            if (cachedResp) {
              const json = await cachedResp.json().catch(() => null);
              const list = Array.isArray(json?.schemes) ? (json.schemes as Scheme[]) : [];
              const cachedHit = list.find(
                (s) =>
                  s.id.toLowerCase() === targetKey ||
                  (s.scheme_code && s.scheme_code.toLowerCase() === targetKey)
              );
              if (cachedHit && active) {
                setMatchedScheme(cachedHit);
              }
            }
          }
        }
      } catch {
        // Ignore storage read failures gracefully
      } finally {
        if (active) setCheckedLocal(true);
      }
    }

    void resolveFromLocalStorage();
    return () => {
      active = false;
    };
  }, []);

  if (matchedScheme) {
    return (
      <div className="space-y-4">
        <div className="max-w-3xl mx-auto px-4 pt-4">
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-amber-900">
              <WifiOff className="w-4 h-4 shrink-0 text-amber-700" />
              <span>
                {language === "hi"
                  ? "ऑफ़लाइन मोड: यह योजना आपके फोन में सहेजे गए डेटा से दिखाई जा रही है।"
                  : "Offline Mode: Viewing locally stored guidance from this device."}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href="/saved"
                className="min-h-[44px] inline-flex items-center px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-xs font-bold text-amber-950 hover:bg-amber-100"
              >
                {language === "hi" ? "सहेजी गई योजनाएं" : "Saved Schemes"}
              </Link>
              <Link
                href="/schemes"
                className="min-h-[44px] inline-flex items-center px-3 py-1.5 rounded-xl bg-blue-600 text-xs font-bold text-white hover:bg-blue-700"
              >
                {language === "hi" ? "सभी योजनाएं" : "Browse Schemes"}
              </Link>
            </div>
          </div>
        </div>
        <SchemeDetailClient scheme={matchedScheme} alternativeSchemes={[]} />
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-4 py-14 text-center space-y-6">
      <div className="w-16 h-16 bg-amber-50 text-amber-600 rounded-full flex items-center justify-center mx-auto border border-amber-200">
        <WifiOff className="w-8 h-8" />
      </div>

      <div className="space-y-2">
        <h1 className="text-xl font-bold text-gray-900">
          {language === "hi" ? "आप अभी ऑफ़लाइन हैं" : "You are currently offline"}
        </h1>
        <p className="text-sm text-gray-600 leading-relaxed">
          {language === "hi"
            ? "इंटरनेट कनेक्शन उपलब्ध नहीं है। आप अपनी पहले से सहेजी गई (Saved) योजनाओं को बिना इंटरनेट देख सकते हैं या योजना सूची पर वापस जा सकते हैं।"
            : "No internet connection detected. You can view your saved schemes offline or return to the scheme guide."}
        </p>
      </div>

      <div className="space-y-3">
        <Link
          href="/saved"
          className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3.5 px-6 rounded-2xl shadow-sm transition-all"
        >
          <BookmarkCheck className="w-5 h-5" />
          <span>{language === "hi" ? "सहेजी गई योजनाएं देखें" : "View Saved Schemes"}</span>
        </Link>

        <Link
          href="/schemes"
          className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-900 font-semibold py-3 px-6 rounded-2xl border border-slate-200 transition-all"
        >
          <Search className="w-4 h-4" />
          <span>{language === "hi" ? "सभी योजनाएं देखें" : "Browse Schemes"}</span>
        </Link>

        <button
          type="button"
          onClick={() => (onRetry ? onRetry() : window.location.reload())}
          className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 bg-gray-100 hover:bg-gray-200 text-gray-800 font-semibold py-3 px-6 rounded-2xl transition-all cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          <span>{language === "hi" ? "दोबारा कनेक्ट करें" : "Retry Connection"}</span>
        </button>
      </div>

      {checkedLocal && savedList.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-200 p-4 text-left space-y-2">
          <p className="text-xs font-bold text-gray-600 uppercase tracking-wider">
            {language === "hi"
              ? `आपके फोन में सहेजी गई (${savedList.length})`
              : `Saved on Device (${savedList.length})`}
          </p>
          <div className="space-y-1.5">
            {savedList.slice(0, 3).map((item) => (
              <Link
                key={item.scheme.id}
                href={`/schemes/${item.scheme.id}`}
                className="min-h-[44px] flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 hover:bg-blue-50 text-xs font-semibold text-blue-700"
              >
                <span className="truncate">
                  {language === "hi" ? item.scheme.name.hi : item.scheme.name.en}
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
