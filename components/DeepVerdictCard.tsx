"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  FileText,
  Sparkles,
  ArrowRight,
  ShieldAlert,
} from "lucide-react";
import { ensureSafeHttpUrl } from "@/lib/anti-dalal";
import { stripVerificationTags } from "@/lib/eligibility-core";
import type { DeepAuditResult } from "@/lib/scheme-verifier";

interface DeepVerdictCardProps {
  audit: DeepAuditResult;
  language: "hi" | "en";
  onVerifyAlternative?: (schemeId: string) => void;
  onConfirmDocumentsReady?: (schemeId: string, docNames: string[]) => void;
}

export function DeepVerdictCard({
  audit,
  language,
  onVerifyAlternative,
  onConfirmDocumentsReady,
}: DeepVerdictCardProps) {
  const [showAllTicks, setShowAllTicks] = useState(false);

  const safeApplyUrl = ensureSafeHttpUrl(audit.officialApplyUrl, audit.sourceUrl);
  const schemeTitle = stripVerificationTags(
    language === "hi" ? audit.schemeName.hi : audit.schemeName.en
  );

  if (audit.status === "REDIRECT_WARNING" && audit.redirectEntry) {
    const r = audit.redirectEntry;
    return (
      <div
        data-testid="deep-verdict-card"
        aria-live="polite"
        className="mt-3 p-4 rounded-2xl border-2 border-amber-400 bg-amber-50 text-amber-950 space-y-3"
      >
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-black text-amber-950">
              {language === "hi" ? r.alert_title_hi : r.alert_title_en}
            </p>
            <p className="text-xs text-amber-900 mt-1 leading-relaxed">
              {language === "hi" ? r.alert_message_hi : r.alert_message_en}
            </p>
          </div>
        </div>

        {r.replacement_codes.length > 0 && (
          <div className="pt-2 border-t border-amber-200 flex flex-wrap gap-2">
            {r.replacement_codes.map((code) =>
              onVerifyAlternative ? (
                <button
                  key={code}
                  type="button"
                  onClick={() => onVerifyAlternative(code)}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>
                    {language === "hi"
                      ? `सही योजना जाँचें (${code})`
                      : `Verify Official Scheme (${code})`}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <Link
                  key={code}
                  href={`/schemes?verify=${encodeURIComponent(code)}`}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <span>
                    {language === "hi"
                      ? `सही योजना जाँचें (${code})`
                      : `Verify Official Scheme (${code})`}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              )
            )}
          </div>
        )}
      </div>
    );
  }

  if (audit.status === "BLOCKED_DISQUALIFIED") {
    return (
      <div
        data-testid="deep-verdict-card"
        aria-live="polite"
        className="mt-3 p-4 rounded-2xl border-2 border-rose-300 bg-rose-50/90 text-rose-950 space-y-3"
      >
        <div className="flex items-start gap-2.5">
          <XCircle className="w-6 h-6 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm sm:text-base font-black text-rose-950">
              {language === "hi" ? audit.headline_hi : audit.headline_en}
            </p>
            <p className="text-xs sm:text-sm font-semibold text-rose-900 mt-1 leading-relaxed">
              {language === "hi" ? audit.gadbadSummary_hi : audit.gadbadSummary_en}
            </p>
          </div>
        </div>

        {/* Exact Failed Criteria List */}
        {audit.failedCriteria.length > 0 && (
          <div className="space-y-2">
            {audit.failedCriteria.map((c) => (
              <div
                key={c.id}
                className="p-2.5 rounded-xl bg-white border border-rose-200 text-xs space-y-1"
              >
                <p className="font-bold text-rose-900">
                  ❌ {language === "hi" ? c.title_hi : c.title_en}
                </p>
                <p className="text-[11px] text-rose-700">
                  {language === "hi" ? c.userValue_hi : c.userValue_en}
                </p>
                {(c.remediation_hi || c.remediation_en) && (
                  <p className="text-[11px] text-slate-700">
                    💡 {language === "hi" ? c.remediation_hi : c.remediation_en}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Alternative Eligible Schemes Recovery */}
        {audit.alternativeSchemes.length > 0 && (
          <div className="pt-2.5 border-t border-rose-200 space-y-2">
            <p className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              <span>
                {language === "hi"
                  ? "चिंता न करें — आपके विवरण के अनुसार आप इन योजनाओं के पात्र हैं:"
                  : "Good news — based on your profile, you qualify for these alternatives:"}
              </span>
            </p>

            <div className="space-y-2">
              {audit.alternativeSchemes.slice(0, 3).map((alt) => (
                <div
                  key={alt.scheme.id}
                  className="p-3 rounded-xl bg-white border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-slate-900 leading-snug">
                      {stripVerificationTags(
                        language === "hi" ? alt.scheme.name.hi : alt.scheme.name.en
                      )}
                    </p>
                    <p className="text-[11px] text-slate-600 line-clamp-2 mt-0.5">
                      {stripVerificationTags(
                        language === "hi"
                          ? alt.scheme.benefit.summary_hi
                          : alt.scheme.benefit.summary_en
                      )}
                    </p>
                  </div>

                  {onVerifyAlternative ? (
                    <button
                      type="button"
                      onClick={() => onVerifyAlternative(alt.scheme.id)}
                      className="min-h-[44px] w-full sm:w-auto justify-center px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <span>
                        {language === "hi"
                          ? "इस विकल्प की जाँच करें"
                          : "Verify Alternative"}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <Link
                      href={`/schemes?verify=${encodeURIComponent(alt.scheme.id)}`}
                      className="min-h-[44px] w-full sm:w-auto justify-center px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <span>
                        {language === "hi"
                          ? "इस विकल्प की जाँच करें"
                          : "Verify Alternative"}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (audit.status === "FIXABLE_GAP") {
    return (
      <div
        data-testid="deep-verdict-card"
        aria-live="polite"
        className="mt-3 p-4 rounded-2xl border-2 border-amber-300 bg-amber-50/90 text-amber-950 space-y-3"
      >
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm sm:text-base font-black text-amber-950">
              {language === "hi" ? audit.headline_hi : audit.headline_en}
            </p>
            <p className="text-xs sm:text-sm font-medium text-amber-900 mt-1 leading-relaxed">
              {language === "hi" ? audit.gadbadSummary_hi : audit.gadbadSummary_en}
            </p>
          </div>
        </div>

        {/* Document & Pre-Requisite Steps */}
        {audit.documentGaps.length > 0 && (
          <div className="space-y-2">
            {audit.documentGaps.map((gap, idx) => (
              <div
                key={idx}
                className="p-2.5 rounded-xl bg-white border border-amber-200 text-xs space-y-1"
              >
                <p className="font-bold text-slate-900">
                  📄 {language === "hi" ? gap.displayName_hi : gap.displayName_en}
                </p>
                <p className="text-[11px] text-amber-800">
                  {language === "hi" ? gap.reason_hi : gap.reason_en}
                </p>
                {gap.guide?.steps ? (
                  <p className="text-[11px] text-slate-600">
                    {language === "hi" ? gap.guide.steps.hi[0] : gap.guide.steps.en[0]}
                  </p>
                ) : (
                  <Link
                    href={`/schemes/${audit.schemeId}`}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:underline"
                  >
                    <span>
                      {language === "hi"
                        ? "कैसे बनवाएं? (योजना पृष्ठ पर चरण देखें)"
                        : "How to obtain? (View step-by-step guide)"}
                    </span>
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="pt-2 border-t border-amber-200 flex flex-wrap items-center justify-between gap-2">
          {onConfirmDocumentsReady && audit.documentGaps.length > 0 && (
            <button
              type="button"
              onClick={() =>
                onConfirmDocumentsReady(
                  audit.schemeId,
                  audit.documentGaps.map((g) => g.documentName)
                )
              }
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {language === "hi"
                  ? "हाँ, ये सभी कागज़ात मेरे पास हैं"
                  : "Yes, I Have All Listed Documents"}
              </span>
            </button>
          )}

          <Link
            href={`/schemes/${encodeURIComponent(audit.schemeId)}`}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white hover:bg-amber-100 border border-amber-300 text-xs font-bold text-amber-950 inline-flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>
              {language === "hi" ? "पूरा गाइड और केंद्र देखें" : "View Full Guide"}
            </span>
          </Link>

          <a
            href={safeApplyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <span>
              {language === "hi" ? "आधिकारिक पोर्टल खोलें" : "Official Portal"}
            </span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    );
  }

  // VERIFIED_ELIGIBLE (100% Match)
  return (
    <div
      data-testid="deep-verdict-card"
      aria-live="polite"
      className="mt-3 p-4 rounded-2xl border-2 border-emerald-400 bg-emerald-50/90 text-emerald-950 space-y-3"
    >
      <div className="flex items-start gap-2.5">
        <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm sm:text-base font-black text-emerald-950">
            {language === "hi"
              ? `हाँ, आप ${schemeTitle} की सभी शर्तों के अनुसार 100% पात्र (Pre-Verified) हैं!`
              : `Yes — All Eligibility Criteria Verified (100% Match) for ${schemeTitle}`}
          </p>
          <p className="text-xs text-emerald-800 mt-1">
            {language === "hi"
              ? `${audit.passedCriteria.length} / ${audit.totalChecks} शर्तें और ज़रूरी कागज़ात पूरी तरह मेल खाते हैं।`
              : `${audit.passedCriteria.length} of ${audit.totalChecks} checks and mandatory document prerequisites passed.`}
          </p>
        </div>
      </div>

      {/* Expandable Criterion-by-Criterion Ticks */}
      {audit.passedCriteria.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowAllTicks((prev) => !prev)}
            className="min-h-[44px] px-3 py-2 rounded-xl bg-white hover:bg-emerald-100 border border-emerald-200 text-xs font-bold text-emerald-900 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <span>
              {showAllTicks
                ? language === "hi"
                  ? "सत्यापित शर्तें छुपाएं"
                  : "Hide verified ticks"
                : language === "hi"
                ? `सभी ${audit.passedCriteria.length} सत्यापित शर्तें देखें`
                : `View all ${audit.passedCriteria.length} verified checks`}
            </span>
            {showAllTicks ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>

          {showAllTicks && (
            <div className="mt-2 space-y-1.5">
              {audit.passedCriteria.map((c) => (
                <div
                  key={c.id}
                  className="p-2 rounded-xl bg-white border border-emerald-200 text-xs flex items-start gap-2"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-slate-900">
                      {language === "hi" ? c.title_hi : c.title_en}
                    </p>
                    <p className="text-[11px] text-emerald-800">
                      {language === "hi" ? c.userValue_hi : c.userValue_en}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Anti-Dalal & Official Submission Reminder */}
      <p className="text-[11px] text-emerald-900 bg-white/80 border border-emerald-200 rounded-xl p-2.5 leading-relaxed">
        🛡️{" "}
        {language === "hi"
          ? "सीधे आधिकारिक .gov.in पोर्टल या नजदीकी जन सेवा केंद्र (CSC) पर ही आवेदन करें — किसी दलाल को नकद या OTP न दें। अंतिम मंजूरी विभाग द्वारा मूल कागज़ात जांच के बाद होती है।"
          : "Apply directly via the official .gov.in portal or authorized CSC — never pay bribes or share OTPs with middlemen. Final sanction rests with the department upon original document check."}
      </p>

      {/* Primary Action Row */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <a
          href={safeApplyUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[44px] flex-1 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 shadow-sm"
        >
          <span>
            {language === "hi"
              ? "आधिकारिक पोर्टल पर आवेदन करें"
              : "Apply on Official Portal"}
          </span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>

        <Link
          href={`/schemes/${encodeURIComponent(audit.schemeId)}`}
          className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-950 text-xs font-bold inline-flex items-center gap-1.5"
        >
          <FileText className="w-3.5 h-3.5" />
          <span>{language === "hi" ? "कागज़ात गाइड" : "Docs Guide"}</span>
        </Link>
      </div>
    </div>
  );
}
