"use client";

import React, { useState } from "react";
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  HelpCircle,
  FileWarning,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
  AlertTriangle,
} from "lucide-react";
import type { DeepAuditResult } from "@/lib/scheme-verifier";

interface DeepVerifyHeaderCardProps {
  audit: DeepAuditResult | null;
  targetSchemeId: string;
  isLoadingScheme?: boolean;
  verifyUnavailable?: boolean;
  onRetryLoad?: () => void;
  language: "hi" | "en";
  onExitAudit: () => void;
}

export function DeepVerifyHeaderCard({
  audit,
  targetSchemeId,
  isLoadingScheme = false,
  verifyUnavailable = false,
  onRetryLoad,
  language,
  onExitAudit,
}: DeepVerifyHeaderCardProps) {
  const [expanded, setExpanded] = useState(false);

  if (!audit) {
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    const showUnavailable = verifyUnavailable && !isLoadingScheme;
    return (
      <div
        data-testid="deep-verify-header"
        className={`relative z-10 mb-3 p-3 sm:p-3.5 rounded-2xl shadow-sm flex flex-wrap items-center justify-between gap-2 border ${
          showUnavailable
            ? "bg-amber-50 border-amber-200"
            : "bg-indigo-50 border-indigo-200"
        }`}
      >
        <div className="min-w-0 flex-1">
          <p
            className={`text-[11px] font-bold uppercase tracking-wider ${
              showUnavailable ? "text-amber-800" : "text-indigo-700"
            }`}
          >
            {language === "hi" ? "गहन पात्रता जांच" : "Deep Scheme Audit"} ({targetSchemeId})
          </p>
          <p className="text-sm font-bold text-slate-900 mt-0.5">
            {showUnavailable
              ? isOffline
                ? language === "hi"
                  ? "ऑफ़लाइन मोड: इस योजना की शर्तें अभी डाउनलोड नहीं हैं"
                  : "Offline mode: This scheme's details are not saved offline"
                : language === "hi"
                ? "इस योजना की शर्तें अभी लोड नहीं हो सकीं"
                : "Could not load scheme criteria right now"
              : isLoadingScheme
              ? language === "hi"
                ? "योजना की सभी शर्तें और नियम लोड हो रहे हैं..."
                : "Loading verified scheme criteria..."
              : language === "hi"
              ? "योजना का विवरण तैयार हो रहा है..."
              : "Preparing scheme criteria..."}
          </p>
          {showUnavailable && (
            <p className="text-xs text-slate-700 mt-1">
              {language === "hi"
                ? "इंटरनेट से जुड़कर 'दोबारा कोशिश करें' दबाएं या अपनी ऑफ़लाइन सहेजी गई योजनाएं देखें।"
                : "Connect to the internet and tap Retry, or check schemes you saved offline."}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {showUnavailable && onRetryLoad && (
            <button
              type="button"
              onClick={onRetryLoad}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>{language === "hi" ? "दोबारा कोशिश करें" : "Retry"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onExitAudit}
            className="min-h-[44px] px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-indigo-200 text-xs font-bold text-slate-800 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{language === "hi" ? "बाहर निकलें" : "Exit Audit"}</span>
          </button>
        </div>
      </div>
    );
  }

  const blockerCount = audit.failedCriteria.length;
  const schemeTitle = language === "hi" ? audit.schemeName.hi : audit.schemeName.en;
  const progressPct = Math.round(
    (audit.completedChecks / Math.max(1, audit.totalChecks)) * 100
  );

  return (
    <div
      data-testid="deep-verify-header"
      className="relative z-10 mb-3 p-3 sm:p-3.5 bg-white border-2 border-indigo-300 rounded-2xl shadow-sm space-y-2"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-indigo-700 uppercase tracking-wide">
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span>
              {language === "hi" ? "गहन पात्रता जांच (Deep Audit)" : "Deep Scheme Audit"}
            </span>
            {audit.schemeCode && (
              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold">
                {audit.schemeCode}
              </span>
            )}
          </div>
          <h2 className="text-sm sm:text-base font-black text-slate-900 leading-snug mt-0.5 break-words">
            {schemeTitle}
          </h2>
          <p className="text-xs font-semibold text-indigo-800 mt-0.5">
            {language === "hi"
              ? `${audit.completedChecks} / ${audit.totalChecks} शर्तें जाँची गईं${
                  audit.missingCriteria.length === 0 && audit.documentGaps.length > 0
                    ? ` · ${audit.documentGaps.length} कागज़ात पुष्टि बाकी`
                    : ""
                }`
              : `${audit.completedChecks} / ${audit.totalChecks} checks verified${
                  audit.missingCriteria.length === 0 && audit.documentGaps.length > 0
                    ? ` · ${audit.documentGaps.length} doc check(s) left`
                    : ""
                }`}
          </p>
        </div>

        <button
          type="button"
          onClick={onExitAudit}
          className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-rose-50 hover:text-rose-800 border border-slate-200 hover:border-rose-200 text-xs font-bold text-slate-800 inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{language === "hi" ? "दूसरी योजना देखें" : "Exit Audit"}</span>
        </button>
      </div>

      {/* Progress Bar */}
      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            blockerCount > 0
              ? "bg-rose-500"
              : audit.status === "VERIFIED_ELIGIBLE"
              ? "bg-emerald-600"
              : "bg-indigo-600"
          }`}
          style={{ width: `${Math.max(progressPct, 8)}%` }}
        />
      </div>

      {/* Live Status Badges */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 text-emerald-900 border border-emerald-200">
            <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>
              {audit.passedCriteria.length} {language === "hi" ? "पास" : "Passed"}
            </span>
          </span>

          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 text-amber-900 border border-amber-200">
            <HelpCircle className="w-3 h-3 text-amber-600 shrink-0" aria-hidden="true" />
            <span>
              {audit.missingCriteria.length} {language === "hi" ? "बाकी" : "Left"}
            </span>
          </span>

          <span
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border ${
              blockerCount > 0
                ? "bg-rose-100 text-rose-950 border-rose-300"
                : "bg-slate-50 text-slate-600 border-slate-200"
            }`}
          >
            <XCircle
              className={`w-3 h-3 shrink-0 ${
                blockerCount > 0 ? "text-rose-600" : "text-slate-400"
              }`}
              aria-hidden="true"
            />
            <span>
              {blockerCount}{" "}
              {language === "hi"
                ? "शर्त पूरी नहीं"
                : blockerCount === 1
                ? "Blocker"
                : "Blockers"}
            </span>
          </span>

          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 text-blue-900 border border-blue-200">
            <FileWarning className="w-3 h-3 text-blue-600 shrink-0" aria-hidden="true" />
            <span>
              {audit.documentGaps.length} {language === "hi" ? "कागज़ात" : "Docs"}
            </span>
          </span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="min-h-[44px] px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
        >
          <span>
            {expanded
              ? language === "hi"
                ? "नियम छुपाएं"
                : "Hide Rules"
              : language === "hi"
              ? "सभी नियम देखें"
              : "View All Rules"}
          </span>
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {/* Known Facts Summary */}
      {(audit.verifiedKnownSummary_hi || audit.verifiedKnownSummary_en) && (
        <p className="text-[11px] text-emerald-900 bg-emerald-50/70 border border-emerald-200 rounded-xl px-2.5 py-1.5 font-medium">
          {language === "hi"
            ? audit.verifiedKnownSummary_hi
            : audit.verifiedKnownSummary_en}
        </p>
      )}

      {/* Official Unverified Notice */}
      {audit.unverifiedNotice && (
        <div className="flex items-start gap-2 text-[11px] text-amber-950 bg-amber-50 border border-amber-200 rounded-xl p-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
          <span>
            {language === "hi"
              ? audit.unverifiedNotice.hi
              : audit.unverifiedNotice.en}
          </span>
        </div>
      )}

      {/* Expandable Live Audit Rules Drawer */}
      {expanded && (
        <div className="pt-2 border-t border-slate-200 space-y-2 max-h-56 overflow-y-auto text-xs">
          {audit.failedCriteria.map((c) => (
            <div
              key={c.id}
              className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-950 flex items-start gap-2"
            >
              <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {language === "hi" ? c.title_hi : c.title_en}
                </p>
                <p className="text-[11px] text-rose-800">
                  {language === "hi" ? c.userValue_hi : c.userValue_en}
                </p>
              </div>
            </div>
          ))}

          {audit.passedCriteria.map((c) => (
            <div
              key={c.id}
              className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950 flex items-start gap-2"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {language === "hi" ? c.title_hi : c.title_en}
                </p>
                <p className="text-[11px] text-emerald-800">
                  {language === "hi" ? c.userValue_hi : c.userValue_en}
                </p>
              </div>
            </div>
          ))}

          {audit.missingCriteria.map((c) => (
            <div
              key={c.id}
              className="p-2 rounded-lg bg-amber-50/70 border border-amber-200 text-amber-950 flex items-start gap-2"
            >
              <HelpCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
              <p className="font-semibold">
                {language === "hi" ? c.title_hi : c.title_en}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
