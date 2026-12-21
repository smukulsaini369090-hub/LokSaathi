"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  ShieldCheck,
  Sparkles,
  Volume2,
  Square,
} from "lucide-react";
import { useLanguage } from "@/components/LanguageContext";
import { useSpeechSynthesis } from "@/hooks/useSpeechSynthesis";
import { EligibilityBadge } from "@/components/EligibilityBadge";
import { EligibilityChecker } from "@/components/EligibilityChecker";
import { AntiDalalShield } from "@/components/AntiDalalShield";
import { ensureSafeHttpUrl } from "@/lib/anti-dalal";
import { translateDocumentName } from "@/lib/document-labels";
import { stripVerificationTags } from "@/lib/eligibility-core";
import {
  localizeCategory,
  localizeDepartment,
  localizeDomicileRule,
  localizeIncomeCap,
  localizeFacilitationCenter,
} from "@/lib/detail-labels";
import { isSchemeSaved, saveScheme, removeScheme } from "@/lib/offline";
import type { Scheme } from "@/lib/scheme-types";

interface SchemeDetailClientProps {
  scheme: Scheme;
  alternativeSchemes?: Scheme[];
  allSchemes?: Scheme[];
}

const STATE_BADGES: Record<string, { hi: string; en: string }> = {
  central: { hi: "🇮🇳 केंद्र सरकार", en: "🇮🇳 Central Govt" },
  punjab: { hi: "🏛️ पंजाब राज्य", en: "🏛️ Punjab State" },
  up: { hi: "🏛️ उत्तर प्रदेश", en: "🏛️ Uttar Pradesh" },
  delhi: { hi: "🏛️ दिल्ली", en: "🏛️ Delhi Govt" },
  haryana: { hi: "🏛️ हरियाणा", en: "🏛️ Haryana State" },
};

export function SchemeDetailClient({
  scheme,
  alternativeSchemes,
  allSchemes,
}: SchemeDetailClientProps) {
  const candidateAlternatives = alternativeSchemes ?? allSchemes ?? [];
  const { language } = useLanguage();
  const { speak, stop, isPlaying, prewarmTTS } = useSpeechSynthesis();
  const [saved, setSaved] = useState(false);
  const saveLockRef = useRef(false);

  useEffect(() => {
    let active = true;
    isSchemeSaved(scheme.id)
      .then((res) => {
        if (active) setSaved(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [scheme.id]);

  const handleSaveToggle = async () => {
    if (saveLockRef.current) return;
    saveLockRef.current = true;
    try {
      if (saved) {
        await removeScheme(scheme.id);
        setSaved(false);
      } else {
        await saveScheme({
          scheme,
          match_confidence: "high",
          match_reason_hi: "योजना विवरण से सहेजी गई",
          match_reason_en: "Saved from scheme guide",
          missing_fields: [],
        });
        setSaved(true);
      }
    } finally {
      saveLockRef.current = false;
    }
  };

  const title = stripVerificationTags(language === "hi" ? scheme.name.hi : scheme.name.en);
  const subTitle = stripVerificationTags(language === "hi" ? scheme.name.en : scheme.name.hi);
  const benefitPrimary = stripVerificationTags(
    language === "hi" ? scheme.benefit.summary_hi : scheme.benefit.summary_en
  );
  const benefitSecondary = stripVerificationTags(
    language === "hi" ? scheme.benefit.summary_en : scheme.benefit.summary_hi
  );

  const handleListenSummary = () => {
    prewarmTTS();
    if (isPlaying) {
      stop();
      return;
    }
    const docsList = (scheme.documents_required || [])
      .map((doc) => translateDocumentName(doc, language))
      .join(", ");
    const speech =
      language === "hi"
        ? `${scheme.name.hi}। लाभ: ${scheme.benefit.summary_hi}। आवश्यक दस्तावेज़: ${docsList}।`
        : `${scheme.name.en}. Benefit: ${scheme.benefit.summary_en}. Required documents: ${docsList}.`;
    speak(speech, language);
  };

  let verifiedDomain = "";
  if (scheme.source_url) {
    try {
      verifiedDomain = new URL(ensureSafeHttpUrl(scheme.source_url, scheme.apply_url)).hostname;
    } catch {
      verifiedDomain = "";
    }
  }

  return (
    <div className="px-4 py-6 space-y-6 max-w-3xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/schemes"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-800 min-h-[44px]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>
            {language === "hi" ? "योजना सूची पर वापस जाएं" : "Back to schemes"}
          </span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleListenSummary}
            aria-label={language === "hi" ? "योजना सुनें" : "Listen to scheme"}
            className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full transition-colors min-h-[44px] border cursor-pointer ${
              isPlaying
                ? "bg-rose-600 text-white border-rose-600 animate-pulse"
                : "bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200"
            }`}
          >
            {isPlaying ? (
              <Square className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" />
            )}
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

          <a
            href="#eligibility-check"
            className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-full transition-colors min-h-[44px]"
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
            <span>
              {language === "hi" ? "क्या मैं पात्र हूँ?" : "Am I Eligible?"}
            </span>
          </a>

          <button
            type="button"
            onClick={() => void handleSaveToggle()}
            aria-pressed={saved}
            aria-label={
              saved
                ? language === "hi"
                  ? "सहेजी गई से हटाएं"
                  : "Remove from saved"
                : language === "hi"
                ? "ऑफ़लाइन सहेजें"
                : "Save Offline"
            }
            className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full transition-colors min-h-[44px] border cursor-pointer ${
              saved
                ? "bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100"
                : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
            }`}
          >
            {saved ? (
              <BookmarkCheck className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
            ) : (
              <Bookmark className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
            )}
            <span>
              {saved
                ? language === "hi"
                  ? "सहेजी गई"
                  : "Saved"
                : language === "hi"
                ? "ऑफ़लाइन सहेजें"
                : "Save Offline"}
            </span>
          </button>

          <Link
            href={`/schemes?verify=${encodeURIComponent(scheme.id)}`}
            prefetch={false}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 border border-indigo-700 px-3.5 py-2 rounded-full transition-colors min-h-[44px] shadow-xs"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              {language === "hi"
                ? "AI से 100% पात्रता जाँचें"
                : "Deep-Verify in AI Sahayak"}
            </span>
          </Link>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-gray-200 shadow-sm p-5 sm:p-6 space-y-6">
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {scheme.scheme_code && (
                <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-200">
                  {scheme.scheme_code}
                </span>
              )}
              <EligibilityBadge
                confidence={scheme.confidence}
                verificationStatus={scheme.verification_status}
                language={language}
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {scheme.category && (
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                  {localizeCategory(scheme.category, language)}
                </span>
              )}
              {(scheme.jurisdiction || scheme.state) && (
                <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                  {STATE_BADGES[(scheme.jurisdiction || scheme.state || "").toLowerCase()]?.[language] ||
                    (scheme.jurisdiction || scheme.state || "").toUpperCase()}
                </span>
              )}
            </div>
          </div>

          <h1 className="text-xl sm:text-2xl font-black text-gray-900 mb-1.5 leading-snug">
            {title}
          </h1>
          <p className="text-sm text-gray-500 mb-1 font-medium">{subTitle}</p>
          {scheme.department && (
            <p className="text-xs text-slate-500 mb-4">
              {language === "hi" ? "विभाग:" : "Department:"}{" "}
              {localizeDepartment(scheme.department, language)}
            </p>
          )}

          {scheme.verification_status === "verify_latest_notification" && (
            <div className="mb-4 p-3.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs text-amber-950 leading-relaxed">
              <p className="font-bold text-amber-900 mb-0.5">
                {language === "hi"
                  ? "⚠️ नवीनतम अधिसूचना सत्यापित करें"
                  : "⚠️ Verify Latest Notification"}
              </p>
              <p>
                {stripVerificationTags(scheme.verification_note?.[language]) ||
                  (language === "hi"
                    ? "वर्तमान 2026–27 सक्रिय आवेदन विंडो, राशि स्लैब और नियम कृपया आधिकारिक सरकारी पोर्टल पर सत्यापित करें।"
                    : "Always check active 2026–27 application window, exact slab, and official circular on the portal before applying.")}
              </p>
            </div>
          )}

          {/* Benefit Box */}
          <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-4">
            <h2 className="text-xs uppercase font-bold text-emerald-800 tracking-wide mb-1">
              {language === "hi" ? "योजना का मुख्य लाभ" : "Primary Benefit"}
            </h2>
            <p className="text-base text-emerald-950 font-semibold leading-relaxed">
              {benefitPrimary}
            </p>
            <p className="text-xs text-emerald-700 mt-1">{benefitSecondary}</p>
          </div>

          {scheme.eligibility_criteria && (
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs bg-slate-50 border border-slate-200 rounded-2xl p-3.5">
              <div>
                <p className="font-bold text-slate-700">
                  {language === "hi" ? "निवास / NCR नियम:" : "Domicile & NCR Rule:"}
                </p>
                <p className="text-slate-600 mt-0.5">
                  {localizeDomicileRule(scheme.eligibility_criteria.domicile_ncr_rule, language)}
                </p>
              </div>
              <div>
                <p className="font-bold text-slate-700">
                  {language === "hi" ? "आय सीमा व सुविधा केंद्र:" : "Income Cap & Facilitation:"}
                </p>
                <p className="text-slate-600 mt-0.5">
                  {localizeIncomeCap(scheme.eligibility_criteria.income_cap, language)}
                </p>
                {scheme.application_steps?.facilitation_center && (
                  <p className="text-blue-700 font-medium mt-1">
                    {localizeFacilitationCenter(scheme.application_steps.facilitation_center, language)}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Verification Metadata Strip */}
        <div className="p-4 bg-gray-50 border border-gray-200 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs text-gray-700">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                <span className="font-semibold text-gray-900">
                  {language === "hi" ? "अंतिम सत्यापन:" : "Last Verified:"}
                </span>{" "}
                {scheme.last_verified}
              </span>
            </div>
            {scheme.deadline && (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold border border-amber-200">
                {language === "hi" ? "अंतिम तिथि:" : "Deadline:"} {scheme.deadline}
              </span>
            )}
          </div>
          {verifiedDomain && (
            <span className="font-semibold text-slate-600">
              {language === "hi" ? "आधिकारिक स्रोत:" : "Verified Source:"}{" "}
              <span className="text-blue-700">{verifiedDomain}</span>
            </span>
          )}
        </div>

        {/* Interactive Eligibility Checker & Unified Document Checklist */}
        <div className="pt-2">
          <EligibilityChecker
            id="eligibility-check"
            scheme={scheme}
            alternativeSchemes={candidateAlternatives}
          />
        </div>

        {/* Anti-Dalal Transparency & Zero-Middleman Citizen Shield (Rendered Strictly Once) */}
        <div className="pt-2">
          <AntiDalalShield scheme={scheme} />
        </div>
      </div>
    </div>
  );
}
