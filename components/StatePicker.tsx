"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { MapPin, X, Check, ChevronDown } from "lucide-react";
import { STATE_JURISDICTIONS, getJurisdictionDisplayName } from "@/lib/jurisdictions";

export interface StatePickerProps {
  language: "hi" | "en";
  selectedState?: string | null;
  onSelectState: (stateId: string, label: { hi: string; en: string }) => void;
  otherOrCentralId?: "other" | "central";
  includeOtherOrCentral?: boolean;
  includeAllStatesOption?: boolean;
  showAllStatesModalButton?: boolean;
  disabled?: boolean;
  ariaLabelledBy?: string;
  testId?: string;
}

const MAX_QUICK_STATE_CHIPS = 4;

export function StatePicker({
  language,
  selectedState,
  onSelectState,
  otherOrCentralId = "other",
  includeOtherOrCentral = true,
  includeAllStatesOption = false,
  showAllStatesModalButton = true,
  disabled = false,
  ariaLabelledBy,
  testId = "shared-state-picker",
}: StatePickerProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const pushedHistoryRef = useRef(false);

  const orderedStates = useMemo(() => {
    return [...STATE_JURISDICTIONS].sort(
      (a, b) => (a.intakeChipOrder ?? 999) - (b.intakeChipOrder ?? 999)
    );
  }, []);

  const quickStates = orderedStates.slice(0, MAX_QUICK_STATE_CHIPS);
  const hasOverflowStates = orderedStates.length > MAX_QUICK_STATE_CHIPS;
  const normalizedSelected = (selectedState || "").toLowerCase();

  const otherOrCentralLabel = useMemo(
    () =>
      otherOrCentralId === "central"
        ? { hi: "🇮🇳 केंद्र सरकार", en: "🇮🇳 Central Only" }
        : { hi: "🇮🇳 अन्य राज्य / केवल केंद्र", en: "🇮🇳 Other State / Central Only" },
    [otherOrCentralId]
  );

  const closeModal = (fromPopState = false) => {
    setIsModalOpen(false);
    if (!fromPopState && pushedHistoryRef.current && typeof window !== "undefined") {
      pushedHistoryRef.current = false;
      try {
        if (window.history.state?.loksaathiStatePicker) {
          window.history.back();
        }
      } catch {}
    } else {
      pushedHistoryRef.current = false;
    }
    setTimeout(() => {
      triggerBtnRef.current?.focus();
    }, 0);
  };

  useEffect(() => {
    if (!isModalOpen) return;

    // Never auto-focus any soft-keyboard text input; focus close button cleanly for accessibility
    closeBtnRef.current?.focus();

    if (typeof window !== "undefined" && window.history?.pushState) {
      try {
        window.history.pushState(
          { ...(window.history.state || {}), loksaathiStatePicker: true },
          ""
        );
        pushedHistoryRef.current = true;
      } catch {}
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeModal(false);
      }
    };

    const onPopState = () => {
      pushedHistoryRef.current = false;
      closeModal(true);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("popstate", onPopState);
    };
  }, [isModalOpen]);

  const handlePick = (id: string, label: { hi: string; en: string }, viaModal = false) => {
    onSelectState(id, label);
    if (viaModal) {
      closeModal(false);
    }
  };

  return (
    <div data-testid={testId} className="space-y-2">
      <div
        role="group"
        aria-labelledby={ariaLabelledBy}
        aria-label={
          ariaLabelledBy ? undefined : language === "hi" ? "राज्य चुनें" : "Select State"
        }
        className="flex flex-wrap gap-2"
      >
        {includeAllStatesOption && (
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              handlePick("all", { hi: "सभी राज्य / केंद्र", en: "All States / Central" })
            }
            aria-pressed={normalizedSelected === "all"}
            className={`min-h-[48px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center transition-all cursor-pointer disabled:opacity-50 ${
              normalizedSelected === "all"
                ? "bg-blue-600 text-white shadow-xs"
                : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
            }`}
          >
            {language === "hi" ? "सभी राज्य / केंद्र" : "All States / Central"}
          </button>
        )}

        {quickStates.map((entry) => {
          const active = normalizedSelected === entry.id;
          const chipLabel = entry.chip || entry.display;
          return (
            <button
              key={entry.id}
              type="button"
              disabled={disabled}
              onClick={() => handlePick(entry.id, entry.display)}
              aria-pressed={active}
              className={`min-h-[48px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center transition-all cursor-pointer disabled:opacity-50 ${
                active
                  ? "bg-blue-600 text-white shadow-xs"
                  : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
              }`}
            >
              {language === "hi" ? chipLabel.hi : chipLabel.en}
            </button>
          );
        })}

        {includeOtherOrCentral && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => handlePick(otherOrCentralId, otherOrCentralLabel)}
            aria-pressed={normalizedSelected === otherOrCentralId}
            className={`min-h-[48px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center transition-all cursor-pointer disabled:opacity-50 ${
              normalizedSelected === otherOrCentralId
                ? "bg-blue-600 text-white shadow-xs"
                : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
            }`}
          >
            {language === "hi" ? otherOrCentralLabel.hi : otherOrCentralLabel.en}
          </button>
        )}

        {(showAllStatesModalButton || hasOverflowStates) && (
          <button
            ref={triggerBtnRef}
            type="button"
            disabled={disabled}
            onClick={() => setIsModalOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={isModalOpen}
            className="min-h-[48px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 bg-slate-100 text-slate-800 border border-slate-300 hover:bg-slate-200 transition-all cursor-pointer disabled:opacity-50"
          >
            <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>{language === "hi" ? "राज्य सूची खोलें" : "Choose State"}</span>
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          </button>
        )}
      </div>

      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-4 pb-24 sm:pb-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="loksaathi-state-picker-title"
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label={language === "hi" ? "राज्य सूची बंद करें" : "Close state picker"}
            onClick={() => closeModal(false)}
            className="fixed inset-0 w-full h-full cursor-default bg-transparent"
          />

          <div className="relative z-10 bg-white rounded-3xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4 max-h-[80vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="loksaathi-state-picker-title"
                  className="text-base font-black text-slate-900"
                >
                  {language === "hi" ? "अपना निवास राज्य चुनें" : "Choose Your State"}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {language === "hi"
                    ? "सही राज्य चुनने से केवल आपके क्षेत्र और केंद्र की योजनाएं दिखेंगी।"
                    : "Selecting your state shows schemes for your state plus Central schemes."}
                </p>
              </div>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={() => closeModal(false)}
                aria-label={language === "hi" ? "बंद करें" : "Close"}
                className="min-w-[48px] min-h-[48px] inline-flex items-center justify-center rounded-full text-slate-600 hover:bg-slate-100 shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              {includeAllStatesOption && (
                <button
                  type="button"
                  onClick={() =>
                    handlePick(
                      "all",
                      { hi: "सभी राज्य / केंद्र", en: "All States / Central" },
                      true
                    )
                  }
                  className={`w-full min-h-[48px] px-4 py-2.5 rounded-2xl border text-left text-sm font-bold flex items-center justify-between cursor-pointer ${
                    normalizedSelected === "all"
                      ? "bg-blue-50 border-blue-500 text-blue-900"
                      : "bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100"
                  }`}
                >
                  <span>{language === "hi" ? "सभी राज्य / केंद्र" : "All States / Central"}</span>
                  {normalizedSelected === "all" && <Check className="w-4 h-4 text-blue-600" />}
                </button>
              )}

              {orderedStates.map((entry) => {
                const active = normalizedSelected === entry.id;
                const display = entry.chip || entry.display;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => handlePick(entry.id, entry.display, true)}
                    className={`w-full min-h-[48px] px-4 py-2.5 rounded-2xl border text-left text-sm font-bold flex items-center justify-between cursor-pointer ${
                      active
                        ? "bg-blue-50 border-blue-500 text-blue-900"
                        : "bg-white border-slate-200 text-slate-900 hover:bg-slate-50"
                    }`}
                  >
                    <span>
                      {language === "hi" ? display.hi : display.en}{" "}
                      <span className="text-xs font-medium text-slate-500">
                        ({getJurisdictionDisplayName(entry.id, language === "hi" ? "en" : "hi")})
                      </span>
                    </span>
                    {active && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                  </button>
                );
              })}

              {includeOtherOrCentral && (
                <button
                  type="button"
                  onClick={() => handlePick(otherOrCentralId, otherOrCentralLabel, true)}
                  className={`w-full min-h-[48px] px-4 py-2.5 rounded-2xl border text-left text-sm font-bold flex items-center justify-between cursor-pointer ${
                    normalizedSelected === otherOrCentralId
                      ? "bg-blue-50 border-blue-500 text-blue-900"
                      : "bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100"
                  }`}
                >
                  <span>{language === "hi" ? otherOrCentralLabel.hi : otherOrCentralLabel.en}</span>
                  {normalizedSelected === otherOrCentralId && (
                    <Check className="w-4 h-4 text-blue-600 shrink-0" />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
