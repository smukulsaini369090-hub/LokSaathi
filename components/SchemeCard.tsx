"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  Bookmark,
  BookmarkCheck,
  Share2,
  ExternalLink,
  Volume2,
  Square,
  FileText,
  Calendar,
  Sparkles,
} from "lucide-react";
import { EligibilityBadge } from "@/components/EligibilityBadge";
import { useSpeechSynthesis } from "@/hooks/useSpeechSynthesis";
import { isSchemeSaved, saveScheme, removeScheme } from "@/lib/offline";
import { ensureSafeHttpUrl } from "@/lib/anti-dalal";
import { translateDocumentName } from "@/lib/document-labels";
import { stripVerificationTags } from "@/lib/eligibility-core";
import { getSiteUrl } from "@/lib/site-url";
import type { SchemeMatch } from "@/lib/scheme-matcher";

interface SchemeCardProps {
  match: SchemeMatch;
  language?: "hi" | "en";
  onSave?: (match: SchemeMatch) => void;
  onRemove?: (schemeId: string) => void;
  onDeepVerify?: (schemeId: string) => void;
  remainingChecksCount?: number;
}

export function SchemeCard({
  match,
  language = "hi",
  onSave,
  onRemove,
  onDeepVerify,
  remainingChecksCount,
}: SchemeCardProps) {
  const { scheme, match_confidence, match_reason_hi, match_reason_en } = match;
  const [saved, setSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const saveLockRef = useRef(false);
  const isMountedRef = useRef(true);
  const { speak, stop, isPlaying } = useSpeechSynthesis();

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const schemeName = stripVerificationTags(language === "hi" ? scheme.name.hi : scheme.name.en);
  const benefitSummary = stripVerificationTags(
    language === "hi" ? scheme.benefit.summary_hi : scheme.benefit.summary_en
  );
  const reason = language === "hi" ? match_reason_hi : match_reason_en;

  // Check saved status on mount (guarded against unmounted state updates)
  useEffect(() => {
    let active = true;
    isSchemeSaved(scheme.id)
      .then((res) => {
        if (active && isMountedRef.current) {
          setSaved(res);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [scheme.id]);

  const handleSaveToggle = async () => {
    if (saveLockRef.current) return;
    saveLockRef.current = true;
    setIsSaving(true);
    try {
      if (saved) {
        await removeScheme(scheme.id);
        if (isMountedRef.current) {
          setSaved(false);
        }
        if (onRemove) onRemove(scheme.id);
      } else {
        let matchToSave = match;
        const looksSlim =
          !scheme.application_steps?.online || !scheme.anti_dalal?.middleman_warning;
        const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;

        if (looksSlim && isOnline && typeof fetch === "function") {
          try {
            const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
            const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
            const res = await fetch(
              `/api/schemes?id=${encodeURIComponent(scheme.id)}`,
              controller ? { signal: controller.signal } : undefined
            );
            if (timer) clearTimeout(timer);
            if (res.ok) {
              const payload = await res.json().catch(() => null);
              if (payload?.scheme?.id) {
                matchToSave = { ...match, scheme: payload.scheme };
              }
            }
          } catch {
            // Fall back cleanly to saving the slim pack record offline
          }
        }

        await saveScheme(matchToSave);
        if (isMountedRef.current) {
          setSaved(true);
        }
        if (onSave) onSave(matchToSave);
      }
    } finally {
      saveLockRef.current = false;
      if (isMountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  const handleAudioPlayback = () => {
    if (isPlaying) {
      stop();
    } else {
      const speechText = `${schemeName}. ${benefitSummary}. ${reason}`;
      speak(speechText, language);
    }
  };

  const handleWhatsAppShare = () => {
    const detailUrl = `${getSiteUrl()}/schemes/${scheme.id}`;
    const docsText = (scheme.documents_required || [])
      .map((doc) => translateDocumentName(doc, language))
      .join(", ");
    const shareText =
      language === "hi"
        ? `🏛️ *${stripVerificationTags(scheme.name.hi)}*\n💰 *लाभ:* ${stripVerificationTags(scheme.benefit.summary_hi)}\n📄 *ज़रूरी कागज़:* ${docsText}\n\n✅ *लोकसाथी पर पात्रता और आवेदन देखें:*\n${detailUrl}`
        : `🏛️ *${stripVerificationTags(scheme.name.en)}*\n💰 *Benefit:* ${stripVerificationTags(scheme.benefit.summary_en)}\n📄 *Required Documents:* ${docsText}\n\n✅ *Check eligibility & apply on LokSaathi:*\n${detailUrl}`;

    const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(shareText)}`;
    window.open(waUrl, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm hover:shadow-md transition-shadow p-5 flex flex-col justify-between">
      <div>
        {/* Header with Name, Badge and Audio/Save CTAs */}
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex-1">
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              {scheme.scheme_code && (
                <span className="text-[11px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200 px-2 py-0.5 rounded-md">
                  {scheme.scheme_code}
                </span>
              )}
              <EligibilityBadge
                confidence={scheme.confidence}
                verificationStatus={scheme.verification_status}
                language={language}
              />
              <Link
                href={`/schemes/${scheme.id}#eligibility-check`}
                prefetch={false}
                className="text-[11px] bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full font-bold hover:bg-emerald-100 transition-colors inline-flex items-center gap-1 shadow-2xs"
              >
                <Sparkles className="w-3 h-3 text-emerald-600" />
                <span>{language === "hi" ? "पात्रता जांचें" : "Am I Eligible?"}</span>
              </Link>
              {match_confidence === "medium" && (
                <span className="text-xs bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full font-medium">
                  {language === "hi" ? "संभावित पात्र" : "Likely Eligible"}
                </span>
              )}
            </div>
            <Link href={`/schemes/${scheme.id}`} prefetch={false} className="hover:text-blue-600 transition-colors">
              <h3 className="text-lg font-bold text-gray-900 leading-snug">
                {schemeName}
              </h3>
            </Link>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Audio Suno Playback Button */}
            <button
              type="button"
              onClick={handleAudioPlayback}
              aria-label={isPlaying ? "रोकें (Stop audio)" : "सुनें (Listen to scheme details)"}
              className="min-w-[44px] min-h-[44px] p-2.5 flex items-center justify-center rounded-full text-blue-600 hover:bg-blue-50 transition-colors cursor-pointer"
              title={language === "hi" ? "योजना विवरण सुनें" : "Listen in audio"}
            >
              {isPlaying ? (
                <Square className="w-5 h-5 fill-current text-red-500" />
              ) : (
                <Volume2 className="w-5 h-5" />
              )}
            </button>

            {/* Offline Bookmark Button */}
            <button
              type="button"
              onClick={handleSaveToggle}
              disabled={isSaving}
              aria-pressed={saved}
              aria-label={saved ? "सहेजी गई (Saved)" : "सहेजें (Save scheme offline)"}
              className={`min-w-[44px] min-h-[44px] p-2.5 flex items-center justify-center rounded-full transition-colors cursor-pointer disabled:opacity-60 ${
                saved
                  ? "text-blue-600 bg-blue-50"
                  : "text-gray-500 hover:text-gray-800 hover:bg-gray-100"
              }`}
              title={
                saved
                  ? language === "hi"
                    ? "सहेजा हुआ"
                    : "Saved"
                  : language === "hi"
                  ? "ऑफ़लाइन सहेजें"
                  : "Save offline"
              }
            >
              {saved ? (
                <BookmarkCheck className="w-5 h-5 fill-current" />
              ) : (
                <Bookmark className="w-5 h-5" />
              )}
            </button>
          </div>
        </div>

        {/* Benefit Summary Box */}
        <div className="mb-4 bg-emerald-50/60 border border-emerald-100 rounded-xl p-3">
          <p className="text-xs text-emerald-800 font-semibold mb-0.5 uppercase tracking-wide">
            {language === "hi" ? "योजना का मुख्य लाभ" : "Primary Benefit"}
          </p>
          <p className="text-sm text-emerald-950 font-medium leading-relaxed">
            {benefitSummary}
          </p>
        </div>

        {/* Eligibility Reason */}
        <div className="mb-4 text-xs text-gray-600 bg-gray-50 p-2.5 rounded-lg border border-gray-100">
          <span className="font-semibold text-gray-700">
            {language === "hi" ? "आपकी पात्रता:" : "Your Eligibility:"}{" "}
          </span>
          {reason}
        </div>

        {/* Required Documents Chips */}
        {scheme.documents_required && scheme.documents_required.length > 0 && (
          <div className="mb-4">
            <p className="text-xs text-gray-500 mb-1.5 flex items-center gap-1 font-medium">
              <FileText className="w-3.5 h-3.5" />
              {language === "hi" ? "आवश्यक दस्तावेज़:" : "Required Documents:"}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {scheme.documents_required.map((doc, idx) => (
                <span
                  key={idx}
                  className="text-xs bg-gray-100 text-gray-700 px-2.5 py-1 rounded-md border border-gray-200 font-normal"
                >
                  {translateDocumentName(doc, language)}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Verification Date + Remaining Deep Checks Indicator */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-400">
          <div className="flex items-center gap-1">
            <Calendar className="w-3 h-3" />
            <span>
              {language === "hi" ? "आधिकारिक पोर्टल सत्यापन:" : "Last Verified:"}{" "}
              {scheme.last_verified}
            </span>
          </div>
          {typeof remainingChecksCount === "number" && remainingChecksCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-bold">
              {language === "hi"
                ? `${remainingChecksCount} शर्तें जाँचना बाकी`
                : `${remainingChecksCount} checks remaining`}
            </span>
          )}
        </div>
      </div>

      {/* Action Footer: Check Eligibility + Deep Verify + Apply Link + WhatsApp Share */}
      <div className="pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2">
        <Link
          href={`/schemes/${scheme.id}#eligibility-check`}
          prefetch={false}
          className="min-h-[44px] inline-flex items-center justify-center gap-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold py-2.5 px-3 rounded-xl border border-emerald-200 transition-colors shadow-2xs"
          title={language === "hi" ? "पात्रता जांचें" : "Check Eligibility"}
        >
          <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
          <span>{language === "hi" ? "पात्रता जांचें" : "Check"}</span>
        </Link>

        <Link
          href={`/schemes?verify=${encodeURIComponent(scheme.id)}`}
          prefetch={false}
          onClick={(e) => {
            if (onDeepVerify) {
              e.preventDefault();
              onDeepVerify(scheme.id);
            }
          }}
          className="min-h-[44px] inline-flex items-center justify-center gap-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold py-2.5 px-3 rounded-xl border border-indigo-200 transition-colors shadow-2xs"
          title={language === "hi" ? "AI से 100% पात्रता जाँचें" : "Deep-Verify in AI Sahayak"}
        >
          <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
          <span>
            {language === "hi"
              ? "AI से 100% पात्रता जाँचें"
              : "Deep-Verify in AI Sahayak"}
          </span>
        </Link>

        <a
          href={ensureSafeHttpUrl(scheme.apply_url, scheme.source_url)}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold py-2.5 px-3 rounded-xl transition-colors shadow-sm"
        >
          <span>{language === "hi" ? "आवेदन करें" : "Apply"}</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>

        <button
          type="button"
          onClick={handleWhatsAppShare}
          aria-label={
            language === "hi"
              ? "व्हाट्सएप पर शेयर करें"
              : "Share on WhatsApp"
          }
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold py-2.5 px-3 rounded-xl transition-colors shadow-sm cursor-pointer"
          title="WhatsApp Share"
        >
          <Share2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">
            {language === "hi" ? "शेयर" : "Share"}
          </span>
        </button>
      </div>
    </div>
  );
}
