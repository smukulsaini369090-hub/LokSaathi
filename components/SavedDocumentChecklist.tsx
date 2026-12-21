"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Bookmark, Volume2 } from "lucide-react";
import { consolidateSavedDocuments, getHolderLabel, getQualifierLabel } from "@/lib/doc-canonical";
import { clearDocChecklist, getDocChecklistMap, isDocumentSatisfied, setDocChecklistItem, subscribeDocChecklist, type DocChecklistMap } from "@/lib/doc-checklist";
import { clearAllSchemes } from "@/lib/offline";
import { clearStoredUserProfile, getStoredUserProfile, PROFILE_UPDATED_EVENT } from "@/lib/storage";
import type { SchemeMatch, UserProfile } from "@/lib/scheme-matcher";
import { useSpeechSynthesis } from "@/hooks/useSpeechSynthesis";

const B = "min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer";
const P = "text-[11px] font-bold px-2 py-0.5 rounded-full border";

export function SavedDocumentChecklist({ savedSchemes, language, onCitizenReset }: { savedSchemes: SchemeMatch[]; language: "hi" | "en"; onCitizenReset: () => void }) {
  const [map, setMap] = useState<DocChecklistMap>(() => getDocChecklistMap());
  const [profile, setProfile] = useState<Partial<UserProfile>>(() => getStoredUserProfile());
  const [confirm, setConfirm] = useState(false);
  const { speak, stop, isPlaying, prewarmTTS } = useSpeechSynthesis();

  useEffect(() => {
    setMap(getDocChecklistMap());
    setProfile(getStoredUserProfile());
    const unsub = subscribeDocChecklist(setMap);
    const onP = () => setProfile(getStoredUserProfile());
    window.addEventListener(PROFILE_UPDATED_EVENT, onP);
    return () => { unsub(); window.removeEventListener(PROFILE_UPDATED_EVENT, onP); };
  }, []);

  const rows = useMemo(
    () => consolidateSavedDocuments(savedSchemes).map((item) => ({ item, checked: isDocumentSatisfied(item.key, profile, map) })),
    [savedSchemes, profile, map]
  );
  if (!rows.length) return null;

  const ready = rows.filter((r) => r.checked).length;
  const hi = language === "hi";
  const t = (h: string, e: string) => (hi ? h : e);
  const onSpeak = () => {
    prewarmTTS();
    if (isPlaying) return stop();
    const need = rows.filter((r) => !r.checked).map((r) => {
      const ex = [r.item.holder !== "self" ? getHolderLabel(r.item.holder, language) : "", ...r.item.qualifiers.map((q) => getQualifierLabel(q, language))].filter(Boolean).join(", ");
      const lbl = t(r.item.label_hi, r.item.label_en);
      return ex ? `${lbl} (${ex})` : lbl;
    });
    speak(
      hi ? (need.length ? `${rows.length} में से ${ready} तैयार। बाकी: ${need.join("। ")}` : `सभी ${rows.length} तैयार हैं।`)
         : (need.length ? `${ready} of ${rows.length} ready. Needed: ${need.join(". ")}` : `All ${rows.length} ready.`),
      language
    );
  };
  const onReset = async () => {
    stop();
    await clearAllSchemes();
    clearStoredUserProfile();
    clearDocChecklist();
    setMap({}); setProfile({}); setConfirm(false);
    onCitizenReset();
  };

  return (
    <section data-testid="saved-doc-checklist" aria-label={t("साथ ले जाने वाले कुल दस्तावेज़", "All Documents to Carry")} className="bg-white border border-slate-200 rounded-3xl p-4 shadow-xs space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-black text-slate-900 flex items-center gap-2">
              <Bookmark className="w-5 h-5 text-blue-600 shrink-0" />
              <span>{t("साथ ले जाने वाले कुल दस्तावेज़", "All Documents to Carry")}</span>
            </h2>
            <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200">{ready} / {rows.length} {t("तैयार", "Ready")}</span>
          </div>
          <p className="text-xs text-slate-600 mt-1">{t("सहेजी योजनाओं की संयुक्त सूची।", "Consolidated docs across saved schemes.")}</p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button type="button" onClick={onSpeak} aria-label={t("दस्तावेज़ सूची सुनें", "Listen to document checklist")} className={`${B} bg-blue-50 hover:bg-blue-100 text-blue-800 border-blue-200`}>
            {isPlaying ? <span aria-hidden>■</span> : <Volume2 className="w-3.5 h-3.5" />}
            <span>{isPlaying ? t("रोकें", "Stop") : t("सुनें", "Listen")}</span>
          </button>
          {!confirm && (
            <button type="button" data-testid="saved-csc-reset-btn" onClick={() => setConfirm(true)} className={`${B} bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200`}>
              <span aria-hidden>↻</span>
              <span>{t("नया नागरिक / रीसेट", "Switch Citizen / Reset")}</span>
            </button>
          )}
        </div>
      </div>

      {confirm && (
        <div role="alert" className="p-3 bg-amber-50 border border-amber-300 rounded-2xl space-y-2">
          <p className="text-xs font-semibold text-amber-950">{t("सहेजी योजनाएं, प्रोफ़ाइल व निशान हटाएं?", "Clear saved schemes, profile & checklist?")}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" data-testid="saved-csc-confirm-btn" onClick={() => void onReset()} className={`${B} bg-rose-600 text-white border-rose-600`}>{t("हाँ, नया नागरिक शुरू करें", "Confirm: Start New Citizen")}</button>
            <button type="button" onClick={() => setConfirm(false)} className={`${B} bg-white text-slate-800 border-slate-300`}>{t("रद्द करें", "Cancel")}</button>
          </div>
        </div>
      )}

      <ul className="space-y-2">
        {rows.map(({ item, checked }) => (
          <li key={item.key} data-testid="saved-doc-row" className={`rounded-2xl border ${checked ? "bg-emerald-50/70 border-emerald-200" : "bg-slate-50 border-slate-200"}`}>
            <label className="min-h-[44px] p-3 flex items-start gap-3 cursor-pointer">
              <input type="checkbox" checked={checked} onChange={() => setMap(setDocChecklistItem(item.key, !checked))} className="mt-1 w-5 h-5 rounded text-emerald-600 shrink-0" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`text-sm font-bold break-words ${checked ? "text-emerald-900 line-through opacity-80" : "text-slate-900"}`}>{t(item.label_hi, item.label_en)}</span>
                  <span className={`${P} ${item.holder !== "self" ? "bg-purple-50 text-purple-900 border-purple-200" : "bg-white text-slate-700 border-slate-300"}`}>{getHolderLabel(item.holder, language)}</span>
                  {item.qualifiers.map((q) => <span key={q} className={`${P} bg-amber-50 text-amber-900 border-amber-200`}>{getQualifierLabel(q, language)}</span>)}
                </div>
                <p className="text-[11px] text-slate-600 break-words"><b>{t("योजनाएं:", "For:")}</b> {item.schemes.map((s) => `${s.scheme_code ? `${s.scheme_code} ` : ""}(${t(s.name_hi, s.name_en)})`).join(", ")}</p>
              </div>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
