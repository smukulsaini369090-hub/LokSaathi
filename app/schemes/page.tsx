"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { VoiceInterview } from "@/components/VoiceInterview";
import { SchemeCard } from "@/components/SchemeCard";
import { StatePicker } from "@/components/StatePicker";
import { useLanguage } from "@/components/LanguageContext";
import {
  Sparkles,
  RefreshCw,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Search,
  Layers,
  Bot,
  CheckCircle2,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import type { UserProfile, SchemeMatch } from "@/lib/scheme-matcher";
import type { Scheme } from "@/lib/scheme-types";
import { detectSchemeRedirect } from "@/lib/scheme-redirects";
import {
  searchSchemesCatalog,
  warmSearchIndex,
  type JurisdictionFilterScope,
} from "@/lib/scheme-search";
import {
  categorizeSchemesIntoTiers,
  selectAdaptiveNextQuestion,
  type TieredSchemeResults,
} from "@/lib/adaptive-questioner";
import { parseSchemeVerifyReply } from "@/lib/scheme-verifier";
import {
  getCitizenProfile,
  saveCitizenProfile,
  subscribeCitizenProfile,
  mergeUserProfileData,
} from "@/lib/citizen-profile-store";
import {
  loadClientManifest,
  loadClientJurisdictionPack,
  resolveLookupTarget,
} from "@/lib/client-packs";
import {
  STATE_JURISDICTION_IDS,
  getJurisdictionDisplayName,
} from "@/lib/jurisdictions";
import { TOTAL_SCHEMES } from "@/lib/catalog-meta";
import { getStoredPreferences, savePreferenceUpdate } from "@/lib/preferences";
import { getSavedSchemes } from "@/lib/offline";

export default function SchemesPage() {
  const { language } = useLanguage();
  const [activeTab, setActiveTab] = useState<"assistant" | "catalog">("assistant");

  // Conversational Assistant & Deep-Verification state
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [matches, setMatches] = useState<SchemeMatch[] | null>(null);
  const [verifySchemeId, setVerifySchemeId] = useState<string | null>(null);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyUnavailable, setVerifyUnavailable] = useState(false);
  const [showBlockedTier, setShowBlockedTier] = useState(false);
  const [excludedAdaptiveFields, setExcludedAdaptiveFields] = useState<string[]>([]);

  // Direct Catalog state (pack-backed; loads Central + Selected State by default)
  const [schemesByJurisdiction, setSchemesByJurisdiction] = useState<Record<string, Scheme[]>>({});
  const [loadedJurisdictions, setLoadedJurisdictions] = useState<string[]>([]);
  const [loadingJurisdictions, setLoadingJurisdictions] = useState<string[]>([]);
  const [failedJurisdictions, setFailedJurisdictions] = useState<string[]>([]);
  const [allStatesProgress, setAllStatesProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [totalCatalogCount, setTotalCatalogCount] = useState<number>(TOTAL_SCHEMES);

  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedState, setSelectedState] = useState<string>("central");
  const [jurisdictionScope, setJurisdictionScope] =
    useState<JurisdictionFilterScope>("state_plus_central");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [visibleCount, setVisibleCount] = useState(24);

  const schemesByJurRef = useRef<Record<string, Scheme[]>>({});
  const inFlightPackRef = useRef<Map<string, Promise<Scheme[]>>>(new Map());
  const catalogInitializedRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const allSchemes = useMemo(() => {
    const seen = new Set<string>();
    const combined: Scheme[] = [];
    for (const list of Object.values(schemesByJurisdiction)) {
      for (const s of list) {
        if (!s?.id || seen.has(s.id)) continue;
        seen.add(s.id);
        combined.push(s);
      }
    }
    return combined;
  }, [schemesByJurisdiction]);

  const isLoadingCatalog = loadingJurisdictions.length > 0 && allSchemes.length === 0;

  // Hydrate user's preferred state post-mount (zero SSR hydration mismatch)
  useEffect(() => {
    const storedProfile = getCitizenProfile();
    const prefs = getStoredPreferences();
    const preferred = storedProfile.state || prefs.preferred_jurisdiction;
    if (preferred && STATE_JURISDICTION_IDS.includes(preferred.toLowerCase())) {
      setSelectedState(preferred.toLowerCase());
      setJurisdictionScope("state_plus_central");
    }
  }, []);

  // Reset pagination on filter/search change
  useEffect(() => {
    setVisibleCount(24);
  }, [selectedState, jurisdictionScope, selectedCategory, debouncedQuery]);

  // ~150ms search input debounce (instant clear when empty)
  useEffect(() => {
    if (!searchQuery.trim()) {
      setDebouncedQuery("");
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 150);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Async Orama index warm-up across idle chunks (deduplicated & non-blocking)
  useEffect(() => {
    if (allSchemes.length === 0) return;
    const controller = new AbortController();
    void warmSearchIndex(allSchemes, controller.signal);
    return () => controller.abort();
  }, [allSchemes]);

  const matchedRedirect = useMemo(() => {
    if (!searchQuery.trim()) return null;
    return detectSchemeRedirect(searchQuery);
  }, [searchQuery]);

  const loadSingleJurisdiction = useCallback(async (jur: string): Promise<Scheme[]> => {
    const clean = jur.trim().toLowerCase();
    if (!clean) return [];

    const existing = schemesByJurRef.current[clean];
    if (existing) return existing;

    const inflight = inFlightPackRef.current.get(clean);
    if (inflight) return inflight;

    const p = (async () => {
      if (isMountedRef.current) {
        setLoadingJurisdictions((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
        setFailedJurisdictions((prev) => prev.filter((item) => item !== clean));
      }
      try {
        const list = await loadClientJurisdictionPack(clean);
        schemesByJurRef.current = { ...schemesByJurRef.current, [clean]: list };
        if (isMountedRef.current) {
          setSchemesByJurisdiction(schemesByJurRef.current);
          setLoadedJurisdictions((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
        }
        return list;
      } catch (err) {
        console.warn(`Failed to load pack for ${clean}:`, err);
        if (isMountedRef.current) {
          setFailedJurisdictions((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
        }
        return [];
      } finally {
        if (isMountedRef.current) {
          setLoadingJurisdictions((prev) => prev.filter((item) => item !== clean));
        }
        inFlightPackRef.current.delete(clean);
      }
    })();

    inFlightPackRef.current.set(clean, p);
    return p;
  }, []);

  const ensureCatalogSchemes = useCallback(
    async (targetState?: string): Promise<Scheme[]> => {
      // Refresh manifest total count non-blockingly when available
      void loadClientManifest()
        .then((m) => {
          if (isMountedRef.current && typeof m.totalSchemes === "number" && m.totalSchemes > 0) {
            setTotalCatalogCount(m.totalSchemes);
          }
        })
        .catch(() => {});

      const requested = (targetState || selectedState || "central").trim().toLowerCase();

      if (requested === "all") {
        const allJurs = Array.from(new Set(["central", ...STATE_JURISDICTION_IDS]));
        const pending = allJurs.filter((j) => !schemesByJurRef.current[j]);
        if (pending.length > 0) {
          if (isMountedRef.current) {
            setAllStatesProgress({ completed: 0, total: pending.length });
          }
          let completed = 0;
          const queue = [...pending];
          const runWorker = async () => {
            while (queue.length > 0) {
              const nextJur = queue.shift();
              if (!nextJur) break;
              await loadSingleJurisdiction(nextJur);
              completed += 1;
              if (isMountedRef.current) {
                setAllStatesProgress({ completed, total: pending.length });
              }
            }
          };
          // Cap concurrency strictly at <= 2 for budget 2G/3G devices
          await Promise.all([runWorker(), runWorker()]);
          if (isMountedRef.current) {
            setAllStatesProgress(null);
          }
        }
      } else if (requested === "other" || requested === "central") {
        await loadSingleJurisdiction("central");
      } else if (STATE_JURISDICTION_IDS.includes(requested)) {
        // Load selected state + central together cleanly (max 2 requests)
        await Promise.all([loadSingleJurisdiction(requested), loadSingleJurisdiction("central")]);
      } else {
        await loadSingleJurisdiction("central");
      }

      const seen = new Set<string>();
      const out: Scheme[] = [];
      for (const list of Object.values(schemesByJurRef.current)) {
        for (const item of list) {
          if (!item?.id || seen.has(item.id)) continue;
          seen.add(item.id);
          out.push(item);
        }
      }
      return out;
    },
    [loadSingleJurisdiction, selectedState]
  );

  // Lazy-load ONLY Central + Selected State when user opens Catalog tab (0 eager load on Assistant mount)
  useEffect(() => {
    if (activeTab === "catalog" && !catalogInitializedRef.current) {
      catalogInitializedRef.current = true;
      void ensureCatalogSchemes(selectedState);
    }
  }, [activeTab, ensureCatalogSchemes, selectedState]);

  const hydrateVerifySchemeFromApiFallback = useCallback(
    async (schemeIdOrCode: string): Promise<boolean> => {
      const cleanKey = schemeIdOrCode.trim().toLowerCase();
      if (!cleanKey) return false;
      const matchesTarget = (s: Scheme) =>
        s.id.toLowerCase() === cleanKey ||
        Boolean(s.scheme_code && s.scheme_code.toLowerCase() === cleanKey);

      if (Object.values(schemesByJurRef.current).flat().some(matchesTarget)) {
        return true;
      }

      const tryOfflineBookmark = async (): Promise<boolean> => {
        try {
          const saved = await getSavedSchemes();
          const savedHit = saved.find((item) => matchesTarget(item.scheme))?.scheme;
          if (savedHit) {
            const j = (savedHit.jurisdiction || savedHit.state || "central").toLowerCase();
            const nextMap = { ...schemesByJurRef.current };
            nextMap[j] = nextMap[j]
              ? [...nextMap[j].filter((x) => x.id !== savedHit.id), savedHit]
              : [savedHit];
            schemesByJurRef.current = nextMap;
            if (isMountedRef.current) setSchemesByJurisdiction(nextMap);
            return true;
          }
        } catch {}
        return false;
      };

      const isOffline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      if (isOffline) {
        return tryOfflineBookmark();
      }

      try {
        const res = await fetch(`/api/schemes?id=${encodeURIComponent(schemeIdOrCode)}`);
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const list: Scheme[] = Array.isArray(data?.schemes)
            ? data.schemes
            : data?.scheme?.id
            ? [data.scheme]
            : [];
          if (list.length > 0) {
            const nextMap = { ...schemesByJurRef.current };
            for (const s of list) {
              const j = (s.jurisdiction || s.state || "central").toLowerCase();
              nextMap[j] = nextMap[j]
                ? [...nextMap[j].filter((x) => x.id !== s.id), s]
                : [s];
            }
            schemesByJurRef.current = nextMap;
            if (isMountedRef.current) setSchemesByJurisdiction(nextMap);
            if (list.some(matchesTarget)) {
              return true;
            }
          }
        }
      } catch {
        // Ignore network errors cleanly and check offline bookmark cache
      }
      return tryOfflineBookmark();
    },
    []
  );

  const loadDeepVerifyScheme = useCallback(
    async (schemeIdOrCode: string) => {
      const cleanKey = schemeIdOrCode.trim().toLowerCase();
      if (!cleanKey) return;
      if (detectSchemeRedirect(schemeIdOrCode)) {
        if (isMountedRef.current) {
          setVerifyUnavailable(false);
          setVerifyLoading(false);
        }
        return;
      }

      if (isMountedRef.current) {
        setVerifyLoading(true);
        setVerifyUnavailable(false);
      }

      const isFoundInRef = () =>
        Object.values(schemesByJurRef.current)
          .flat()
          .some(
            (s) =>
              s.id.toLowerCase() === cleanKey ||
              Boolean(s.scheme_code && s.scheme_code.toLowerCase() === cleanKey)
          );

      try {
        const isOffline =
          typeof navigator !== "undefined" && navigator.onLine === false;

        if (!isFoundInRef() && isOffline) {
          // Offline-first: check saved IndexedDB bookmarks without network delay
          await hydrateVerifySchemeFromApiFallback(schemeIdOrCode);
        }

        if (!isFoundInRef()) {
          try {
            const target = await resolveLookupTarget(schemeIdOrCode);
            if (target?.j) {
              await ensureCatalogSchemes(target.j);
            }
          } catch {}
        }

        if (!isFoundInRef() && !isOffline) {
          await ensureCatalogSchemes();
        }

        if (!isFoundInRef()) {
          await hydrateVerifySchemeFromApiFallback(schemeIdOrCode);
        }

        if (isMountedRef.current && !isFoundInRef()) {
          setVerifyUnavailable(true);
        }
      } finally {
        if (isMountedRef.current) {
          setVerifyLoading(false);
        }
      }
    },
    [ensureCatalogSchemes, hydrateVerifySchemeFromApiFallback]
  );

  // Handle ?verify= deep check using ultra-slim lookup-slugs + offline Saved cache recovery
  useEffect(() => {
    if (typeof window === "undefined") return;
    const verifyParam = new URLSearchParams(window.location.search).get("verify")?.trim();
    if (verifyParam) {
      setVerifySchemeId(verifyParam);
      setActiveTab("assistant");
      setMatches(null);
      void loadDeepVerifyScheme(verifyParam);
    }
  }, [loadDeepVerifyScheme]);

  // Live-sync profile changes from EligibilityChecker / other tabs into Tiered Results
  useEffect(() => {
    return subscribeCitizenProfile((latest) => {
      setProfile((prev) => {
        if (!prev) return prev;
        return mergeUserProfileData(prev, latest) as UserProfile;
      });
    });
  }, []);

  const handleSelectCatalogState = useCallback(
    (stateId: string) => {
      const clean = stateId.toLowerCase();
      setSelectedState(clean);
      if (clean === "central" || clean === "other") {
        setJurisdictionScope("central_only");
      } else if (clean === "all") {
        setJurisdictionScope("all");
      } else {
        setJurisdictionScope("state_plus_central");
        savePreferenceUpdate({ preferred_jurisdiction: clean });
      }
      void ensureCatalogSchemes(clean);
    },
    [ensureCatalogSchemes, hydrateVerifySchemeFromApiFallback]
  );

  const handleStartDeepVerify = useCallback(
    (schemeId: string) => {
      setVerifySchemeId(schemeId);
      setActiveTab("assistant");
      setMatches(null);
      void loadDeepVerifyScheme(schemeId);
      if (typeof window !== "undefined" && window.history?.pushState) {
        try {
          window.history.pushState(
            {
              ...(window.history.state || {}),
              loksaathiSchemesView: "deep_verify",
              verifySchemeId: schemeId,
            },
            "",
            `/schemes?verify=${encodeURIComponent(schemeId)}`
          );
        } catch {}
      }
    },
    [loadDeepVerifyScheme]
  );

  const handleExitDeepVerify = useCallback(() => {
    setVerifySchemeId(null);
    setVerifyUnavailable(false);
    setVerifyLoading(false);
    if (typeof window !== "undefined" && window.history?.pushState) {
      try {
        window.history.pushState(
          { ...(window.history.state || {}), loksaathiSchemesView: "assistant" },
          "",
          "/schemes"
        );
      } catch {}
    }
  }, []);

  const handleProfileComplete = (
    completedProfile: UserProfile,
    matchedSchemes: SchemeMatch[]
  ) => {
    setProfile(completedProfile);
    setMatches(matchedSchemes);
    if (typeof window !== "undefined" && window.history?.pushState) {
      try {
        window.history.pushState(
          { ...(window.history.state || {}), loksaathiSchemesView: "results" },
          ""
        );
      } catch {}
    }
  };

  const handleSelectTab = (tab: "assistant" | "catalog") => {
    setActiveTab(tab);
    if (
      tab === "catalog" &&
      typeof window !== "undefined" &&
      window.history?.pushState &&
      window.history.state?.loksaathiSchemesView !== "catalog"
    ) {
      try {
        window.history.pushState(
          { ...(window.history.state || {}), loksaathiSchemesView: "catalog" },
          ""
        );
      } catch {}
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePopState = (e: PopStateEvent) => {
      if (e.state?.loksaathiStatePicker) return;
      const view = e.state?.loksaathiSchemesView;
      const urlVerify = new URLSearchParams(window.location.search).get("verify")?.trim();
      if (view === "deep_verify" || urlVerify) {
        setVerifySchemeId(e.state?.verifySchemeId || urlVerify || null);
        setActiveTab("assistant");
        setMatches(null);
      } else if (view === "catalog") {
        setVerifySchemeId(null);
        setActiveTab("catalog");
      } else if (view === "results") {
        setVerifySchemeId(null);
        setActiveTab("assistant");
      } else {
        setVerifySchemeId(null);
        setActiveTab("assistant");
        setMatches(null);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const handleReset = () => {
    setProfile(null);
    setMatches(null);
    setVerifySchemeId(null);
    setShowBlockedTier(false);
    setExcludedAdaptiveFields([]);
  };

  const resultsPool = useMemo(() => {
    if (allSchemes.length > 0) return allSchemes;
    return (matches || []).map((m) => m.scheme);
  }, [allSchemes, matches]);

  const tieredResults: TieredSchemeResults | null = useMemo(() => {
    if (!matches) return null;
    return categorizeSchemesIntoTiers(profile || {}, resultsPool);
  }, [matches, profile, resultsPool]);

  const adaptiveNext = useMemo(() => {
    if (!matches || !profile) return null;
    return selectAdaptiveNextQuestion(
      profile,
      resultsPool,
      language,
      excludedAdaptiveFields
    );
  }, [matches, profile, resultsPool, language, excludedAdaptiveFields]);

  const handleAdaptiveAnswer = (field: string, chipText: string) => {
    if (!profile) return;
    const parsed = parseSchemeVerifyReply(chipText, undefined, field);
    const updated = mergeUserProfileData(profile, parsed.profilePatch) as UserProfile;
    saveCitizenProfile(updated);
    setProfile(updated);
    setExcludedAdaptiveFields((prev) =>
      prev.includes(field) ? prev : [...prev, field]
    );
  };

  const isConcreteStateSelected = STATE_JURISDICTION_IDS.includes(selectedState);

  const effectiveScope: JurisdictionFilterScope =
    selectedState === "all"
      ? "all"
      : isConcreteStateSelected
      ? jurisdictionScope
      : "central_only";

  // Client-side synchronous Orama search & jurisdiction/category filtering
  const filteredSchemes = useMemo(() => {
    return searchSchemesCatalog(
      allSchemes,
      debouncedQuery,
      selectedState,
      selectedCategory,
      effectiveScope
    );
  }, [allSchemes, debouncedQuery, selectedState, selectedCategory, effectiveScope]);

  const requiredJurisdictionsForView = useMemo(() => {
    if (selectedState === "all") {
      return ["central", ...STATE_JURISDICTION_IDS];
    }
    if (!isConcreteStateSelected || effectiveScope === "central_only") {
      return ["central"];
    }
    if (effectiveScope === "state_only") {
      return [selectedState];
    }
    return [selectedState, "central"];
  }, [selectedState, isConcreteStateSelected, effectiveScope]);

  const unloadedRequiredJurisdictions = useMemo(() => {
    return requiredJurisdictionsForView.filter((j) => !loadedJurisdictions.includes(j));
  }, [requiredJurisdictionsForView, loadedJurisdictions]);

  const isRequiredViewLoading = requiredJurisdictionsForView.some((j) =>
    loadingJurisdictions.includes(j)
  );

  return (
    <div className="py-4">
      {/* Top Main Navigation Tabs */}
      <div className="px-4 mb-4">
        <div className="flex bg-gray-100 p-1 rounded-2xl shadow-inner">
          <button
            type="button"
            onClick={() => handleSelectTab("assistant")}
            className={`min-h-[44px] flex-1 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === "assistant"
                ? "bg-white text-blue-700 shadow-sm"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            <Bot className="w-4 h-4" />
            <span>
              {language === "hi"
                ? "AI पात्रता सहायक (बातचीत)"
                : "AI Sahayak (Chat Guide)"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTab("catalog")}
            className={`min-h-[44px] flex-1 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === "catalog"
                ? "bg-white text-blue-700 shadow-sm"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>
              {language === "hi"
                ? "सभी योजनाएं (डायरेक्ट सर्च)"
                : "All Schemes (Direct Search)"}
            </span>
          </button>
        </div>
      </div>

      {/* Mode 1: AI Assistant (Conversational) */}
      {activeTab === "assistant" && (
        <>
          <div className="px-4 mb-4">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-xl font-black text-gray-900 tracking-tight">
                  {matches
                    ? language === "hi"
                      ? "आपके लिए उपयुक्त योजनाएं"
                      : "Schemes You Qualify For"
                    : language === "hi"
                    ? "सरकारी योजना पात्रता सहायक"
                    : "Government Scheme Eligibility Guide"}
                </h1>
                <p className="text-xs text-gray-500 mt-0.5">
                  {matches && tieredResults
                    ? language === "hi"
                      ? `${totalCatalogCount} → ${
                          tieredResults.readyToVerify.length +
                          tieredResults.needsDeepCheck.length
                        } उपयुक्त योजनाएं (${tieredResults.readyToVerify.length} उच्च संभावना, ${tieredResults.needsDeepCheck.length} जाँच शेष)`
                      : `${totalCatalogCount} → ${
                          tieredResults.readyToVerify.length +
                          tieredResults.needsDeepCheck.length
                        } matching schemes (${tieredResults.readyToVerify.length} ready, ${tieredResults.needsDeepCheck.length} to check)`
                    : matches
                    ? language === "hi"
                      ? `${matches.length} योजनाएं आपके विवरण के अनुकूल पाई गईं`
                      : `Found ${matches.length} schemes matching your profile`
                    : language === "hi"
                    ? "माइक दबाकर बोलें या नीचे टाइप करें"
                    : "Tap the mic to speak or type below"}
                </p>
              </div>

              {matches && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{language === "hi" ? "दोबारा जांचें" : "Start Over"}</span>
                </button>
              )}
            </div>
          </div>

          {!matches && (
            <VoiceInterview
              language={language}
              onProfileComplete={handleProfileComplete}
              allSchemes={allSchemes}
              onEnsureSchemes={ensureCatalogSchemes}
              verifySchemeId={verifySchemeId}
              verifyLoading={verifyLoading}
              verifyUnavailable={verifyUnavailable}
              onRetryVerify={
                verifySchemeId ? () => void loadDeepVerifyScheme(verifySchemeId) : undefined
              }
              onExitDeepVerify={handleExitDeepVerify}
              onSwitchVerifyScheme={handleStartDeepVerify}
              totalSchemesCount={totalCatalogCount}
            />
          )}

          {matches && (
            <div className="px-4 space-y-5">
              {/* Adaptive Information-Gain Refinement Prompt */}
              {adaptiveNext && (
                <div className="p-4 bg-indigo-50/90 border border-indigo-200 rounded-2xl space-y-2.5 shadow-2xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-extrabold uppercase tracking-wide text-indigo-700">
                        {language === "hi"
                          ? "सटीक छँटाई — 1 छोटा सवाल"
                          : "Smart Narrowing — 1 Quick Question"}
                      </p>
                      <p className="text-sm font-bold text-slate-900 mt-0.5">
                        {language === "hi"
                          ? adaptiveNext.question_hi
                          : adaptiveNext.question_en}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setExcludedAdaptiveFields((prev) => [...prev, adaptiveNext.field])
                      }
                      className="min-h-[44px] px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-indigo-200 text-xs font-bold text-slate-600 shrink-0 cursor-pointer"
                    >
                      {language === "hi" ? "छोड़ें" : "Skip"}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(language === "hi"
                      ? adaptiveNext.chips_hi
                      : adaptiveNext.chips_en
                    ).map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => handleAdaptiveAnswer(adaptiveNext.field, chip)}
                        className="min-h-[44px] px-3.5 py-2 rounded-full bg-white hover:bg-indigo-600 hover:text-white border border-indigo-300 text-xs font-bold text-indigo-950 transition-colors cursor-pointer"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(!tieredResults ||
                (tieredResults.readyToVerify.length === 0 &&
                  tieredResults.needsDeepCheck.length === 0 &&
                  tieredResults.notEligibleWithBlockers.length === 0)) &&
              matches.length === 0 ? (
                <div className="bg-white rounded-3xl p-8 text-center border border-gray-200">
                  <AlertCircle className="w-12 h-12 text-amber-500 mx-auto mb-3" />
                  <h3 className="text-lg font-bold text-gray-900 mb-1">
                    {language === "hi"
                      ? "कोई योजना नहीं मिली"
                      : "No Direct Matches Found"}
                  </h3>
                  <p className="text-sm text-gray-600 max-w-sm mx-auto mb-6">
                    {language === "hi"
                      ? "आपके वर्तमान विवरण के अनुसार कोई प्रत्यक्ष योजना नहीं मिली। कृपया अपने विवरण दोबारा जांचें या 'सभी योजनाएं' टैब में सीधे देखें।"
                      : "No schemes directly matched your criteria. You can search directly in the All Schemes tab."}
                  </p>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="min-h-[44px] bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-5 py-2.5 rounded-xl transition-all"
                  >
                    {language === "hi" ? "पुनः प्रयास करें" : "Try Again"}
                  </button>
                </div>
              ) : tieredResults ? (
                <>
                  {/* Tier 1: Ready to Verify */}
                  {tieredResults.readyToVerify.length > 0 && (
                    <section className="space-y-3">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <h2 className="text-sm font-black text-emerald-950">
                          {language === "hi"
                            ? `उच्च संभावना — तुरंत आवेदन/जांच योग्य (${tieredResults.readyToVerify.length})`
                            : `Criteria Matched — Ready to Verify (${tieredResults.readyToVerify.length})`}
                        </h2>
                      </div>
                      <div className="space-y-3">
                        {tieredResults.readyToVerify.map((item) => (
                          <SchemeCard
                            key={item.match.scheme.id}
                            match={item.match}
                            language={language}
                            onDeepVerify={handleStartDeepVerify}
                          />
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Tier 2: Needs Deep Check */}
                  {tieredResults.needsDeepCheck.length > 0 && (
                    <section className="space-y-3">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-amber-600" />
                        <h2 className="text-sm font-black text-amber-950">
                          {language === "hi"
                            ? `अतिरिक्त जाँच ज़रूरी (${tieredResults.needsDeepCheck.length})`
                            : `Needs Deep Check (${tieredResults.needsDeepCheck.length})`}
                        </h2>
                      </div>
                      <div className="space-y-3">
                        {tieredResults.needsDeepCheck.map((item) => (
                          <SchemeCard
                            key={item.match.scheme.id}
                            match={item.match}
                            language={language}
                            remainingChecksCount={item.remainingChecksCount}
                            onDeepVerify={handleStartDeepVerify}
                          />
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Tier 3: Collapsed Not Eligible (Blockers Found) */}
                  {tieredResults.notEligibleWithBlockers.length > 0 && (
                    <section className="border border-slate-200 rounded-2xl bg-slate-50/80 p-3.5 space-y-3">
                      <button
                        type="button"
                        onClick={() => setShowBlockedTier((prev) => !prev)}
                        aria-expanded={showBlockedTier}
                        className="w-full min-h-[44px] flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          <span className="text-xs sm:text-sm font-bold text-slate-800">
                            {language === "hi"
                              ? `अपात्र योजनाएं — कारण देखें (${tieredResults.notEligibleWithBlockers.length})`
                              : `Not Eligible — Blockers Found (${tieredResults.notEligibleWithBlockers.length})`}
                          </span>
                        </div>
                        {showBlockedTier ? (
                          <ChevronUp className="w-4 h-4 text-slate-600 shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-600 shrink-0" />
                        )}
                      </button>

                      {showBlockedTier && (
                        <div className="space-y-2 pt-2 border-t border-slate-200">
                          {tieredResults.notEligibleWithBlockers.slice(0, 12).map((b) => (
                            <div
                              key={b.scheme.id}
                              className="p-3 rounded-xl bg-white border border-rose-200 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-bold text-slate-900">
                                  {language === "hi" ? b.scheme.name.hi : b.scheme.name.en}
                                </p>
                                <p className="text-[11px] text-rose-700 mt-0.5">
                                  ❌{" "}
                                  {language === "hi"
                                    ? b.blockerReason_hi
                                    : b.blockerReason_en}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleStartDeepVerify(b.scheme.id)}
                                className="min-h-[44px] px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-200 text-xs font-bold shrink-0 cursor-pointer"
                              >
                                {language === "hi" ? "AI से जाँचें" : "Inspect"}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}
                </>
              ) : (
                matches.map((m) => (
                  <SchemeCard
                    key={m.scheme.id}
                    match={m}
                    language={language}
                    onDeepVerify={handleStartDeepVerify}
                  />
                ))
              )}
            </div>
          )}
        </>
      )}

      {/* Mode 2: Direct Search & Filter Catalog (Pack-Backed, Zero Eager All-State Bloat) */}
      {activeTab === "catalog" && (
        <div className="px-4 space-y-4">
          {/* Search Box */}
          <div className="relative">
            <Search className="w-5 h-5 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                language === "hi"
                  ? "योजना का नाम खोजें (जैसे: किसान, राशन, पेंशन, साइकिल)..."
                  : "Search schemes by name or keyword (e.g. Kisan, Ration, Pension)..."
              }
              className="w-full pl-10 pr-10 py-3 bg-white border border-gray-200 rounded-2xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-sm min-h-[48px]"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label={language === "hi" ? "खोज साफ़ करें" : "Clear search"}
                onClick={() => setSearchQuery("")}
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-500 hover:text-gray-800 cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>

          {/* Shared Accessible State Picker */}
          <div className="space-y-2">
            <p
              id="catalog-state-label"
              className="text-xs font-bold text-gray-500 uppercase tracking-wider"
            >
              {language === "hi" ? "राज्य चुनें:" : "Select State:"}
            </p>
            <StatePicker
              language={language}
              selectedState={selectedState}
              onSelectState={(stateId) => handleSelectCatalogState(stateId)}
              otherOrCentralId="central"
              includeOtherOrCentral={true}
              includeAllStatesOption={true}
              showAllStatesModalButton={true}
              ariaLabelledBy="catalog-state-label"
              testId="catalog-state-picker"
            />
          </div>

          {/* Selected State + Central Scope Pills */}
          {isConcreteStateSelected && (
            <div
              role="group"
              aria-label={language === "hi" ? "योजना दायरा फ़िल्टर" : "Jurisdiction Scope Filter"}
              className="flex flex-wrap gap-2"
            >
              {[
                {
                  id: "state_plus_central" as const,
                  hi: `${getJurisdictionDisplayName(selectedState, "hi")} + केंद्र`,
                  en: `${getJurisdictionDisplayName(selectedState, "en")} + Central`,
                },
                {
                  id: "state_only" as const,
                  hi: `केवल ${getJurisdictionDisplayName(selectedState, "hi")}`,
                  en: `${getJurisdictionDisplayName(selectedState, "en")} Only`,
                },
                {
                  id: "central_only" as const,
                  hi: "केवल केंद्र",
                  en: "Central Only",
                },
              ].map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={jurisdictionScope === pill.id}
                  onClick={() => setJurisdictionScope(pill.id)}
                  className={`min-h-[44px] px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                    jurisdictionScope === pill.id
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "bg-indigo-50 text-indigo-900 border border-indigo-200 hover:bg-indigo-100"
                  }`}
                >
                  {language === "hi" ? pill.hi : pill.en}
                </button>
              ))}
            </div>
          )}

          {/* Progressive All-States Loading Progress + Per-State Retry Badges */}
          {(allStatesProgress || failedJurisdictions.length > 0) && (
            <div className="space-y-2">
              {allStatesProgress && (
                <div
                  aria-live="polite"
                  className="px-3.5 py-2.5 rounded-xl bg-blue-50 border border-blue-200 text-xs font-semibold text-blue-900 flex items-center gap-2"
                >
                  <Sparkles className="w-4 h-4 animate-spin text-blue-600 shrink-0" />
                  <span>
                    {language === "hi"
                      ? `सभी राज्यों के डेटा पैक लोड हो रहे हैं (${allStatesProgress.completed}/${allStatesProgress.total})...`
                      : `Loading state scheme packs (${allStatesProgress.completed}/${allStatesProgress.total})...`}
                  </span>
                </div>
              )}

              {failedJurisdictions.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {failedJurisdictions.map((jur) => (
                    <button
                      key={jur}
                      type="button"
                      onClick={() => void loadSingleJurisdiction(jur)}
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-xs font-bold text-amber-950 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>
                        {language === "hi"
                          ? `${getJurisdictionDisplayName(jur, "hi")} लोड नहीं हुआ — फिर कोशिश करें`
                          : `${getJurisdictionDisplayName(jur, "en")} failed — Retry`}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Category Filter Chips */}
          <div>
            <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">
              {language === "hi" ? "श्रेणी चुनें (12 वर्ग):" : "Filter by Category (12 Sectors):"}
            </p>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
              {[
                { id: "all", hi: "सभी श्रेणियां", en: "All Categories" },
                { id: "Education", hi: "🎓 शिक्षा / छात्रवृत्ति", en: "Education" },
                { id: "Health", hi: "🏥 स्वास्थ्य / इलाज", en: "Health" },
                { id: "Women & Girl Child", hi: "👩 महिला एवं बालिका", en: "Women & Girl Child" },
                { id: "Pensions & Seniors", hi: "👴 पेंशन एवं वरिष्ठजन", en: "Pensions & Seniors" },
                { id: "Agriculture & Animal Husbandry", hi: "🚜 कृषि एवं पशुपालन", en: "Agriculture & Dairy" },
                { id: "Housing & Shelter", hi: "🏠 आवास एवं आश्रय", en: "Housing & Shelter" },
                { id: "Employment, Skill & MSME", hi: "💼 रोजगार, कौशल व MSME", en: "Jobs, Skill & MSME" },
                { id: "Labour & BOCW", hi: "👷 श्रमिक / BOCW / गिग", en: "Labour & BOCW" },
                { id: "SC/ST/OBC/Minority Welfare", hi: "⚖️ SC/ST/OBC/अल्पसंख्यक", en: "SC/ST/OBC/Minority" },
                { id: "Divyangjan Welfare", hi: "♿ दिव्यांगजन कल्याण", en: "Divyangjan" },
                { id: "Utility Subsidies & Food", hi: "⚡ बिजली, पानी व राशन", en: "Utilities & Food" },
                { id: "Sports, Legal & Niche", hi: "🏅 खेल, कानूनी व विशेष", en: "Sports, Legal & Niche" },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedCategory(item.id)}
                  className={`min-h-[44px] text-xs font-semibold px-3.5 py-1.5 rounded-full shrink-0 transition-all cursor-pointer ${
                    selectedCategory === item.id
                      ? "bg-emerald-600 text-white shadow-sm"
                      : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                  }`}
                >
                  {language === "hi" ? item.hi : item.en}
                </button>
              ))}
            </div>
          </div>

          {/* Discontinued / Merged / Fake Scheme Alert Card */}
          {matchedRedirect && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-bold text-amber-950">
                    {language === "hi"
                      ? matchedRedirect.alert_title_hi
                      : matchedRedirect.alert_title_en}
                  </p>
                  <p className="text-xs text-amber-900 mt-1 leading-relaxed">
                    {language === "hi"
                      ? matchedRedirect.alert_message_hi
                      : matchedRedirect.alert_message_en}
                  </p>
                </div>
              </div>
              {matchedRedirect.replacement_codes.length > 0 && (
                <div className="flex flex-wrap gap-2 pl-7">
                  {matchedRedirect.replacement_codes.map((code) => {
                    const rep = allSchemes.find((s) => s.scheme_code === code);
                    const hrefSlug = rep ? rep.id : code;
                    return (
                      <Link
                        key={code}
                        href={`/schemes/${hrefSlug}`}
                        prefetch={false}
                        className="min-h-[44px] inline-flex items-center gap-1.5 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 rounded-xl px-3 py-1.5 text-xs font-bold shadow-2xs transition-colors"
                      >
                        <span className="font-mono text-[11px] text-blue-800">{code}</span>
                        <span>
                          {rep ? (language === "hi" ? rep.name.hi : rep.name.en) : code}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Schemes Results Counter */}
          <div className="flex items-center justify-between text-xs text-gray-500 pt-1">
            <span aria-live="polite">
              {language === "hi"
                ? selectedState === "all"
                  ? `सभी राज्यों की ${filteredSchemes.length} योजनाएं मिलीं (${Math.min(visibleCount, filteredSchemes.length)} प्रदर्शित)`
                  : jurisdictionScope === "central_only" ||
                    selectedState === "central" ||
                    selectedState === "other"
                  ? `केंद्र सरकार की ${filteredSchemes.length} योजनाएं मिलीं (${Math.min(visibleCount, filteredSchemes.length)} प्रदर्शित)`
                  : `${getJurisdictionDisplayName(selectedState, "hi")} + केंद्र की ${filteredSchemes.length} योजनाएं मिलीं (${Math.min(visibleCount, filteredSchemes.length)} प्रदर्शित)`
                : selectedState === "all"
                ? `Showing ${Math.min(visibleCount, filteredSchemes.length)} of ${filteredSchemes.length} matched across all states`
                : jurisdictionScope === "central_only" ||
                  selectedState === "central" ||
                  selectedState === "other"
                ? `Showing ${Math.min(visibleCount, filteredSchemes.length)} of ${filteredSchemes.length} matched (Central Govt)`
                : `Showing ${Math.min(visibleCount, filteredSchemes.length)} of ${filteredSchemes.length} matched (${getJurisdictionDisplayName(selectedState, "en")} + Central)`}
            </span>
            {(selectedState !== "central" ||
              selectedCategory !== "all" ||
              searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  handleSelectCatalogState("central");
                  setSelectedCategory("all");
                  setSearchQuery("");
                }}
                className="min-h-[44px] inline-flex items-center px-2 text-blue-600 font-semibold hover:underline cursor-pointer"
              >
                {language === "hi" ? "फ़िल्टर हटाएं" : "Clear Filters"}
              </button>
            )}
          </div>

          {/* Catalog Cards List */}
          {isLoadingCatalog || (filteredSchemes.length === 0 && isRequiredViewLoading) ? (
            <div className="py-12 text-center text-gray-500">
              <Sparkles className="w-8 h-8 animate-spin mx-auto text-blue-600 mb-2" />
              <p className="text-sm">
                {language === "hi" ? "योजनाएं लोड हो रही हैं..." : "Loading schemes..."}
              </p>
            </div>
          ) : filteredSchemes.length === 0 && unloadedRequiredJurisdictions.length > 0 ? (
            <div className="bg-amber-50 rounded-3xl p-7 text-center border border-amber-200 space-y-3">
              <AlertCircle className="w-10 h-10 text-amber-600 mx-auto" />
              <p className="text-sm font-bold text-amber-950">
                {language === "hi"
                  ? `${unloadedRequiredJurisdictions
                      .map((j) => getJurisdictionDisplayName(j, "hi"))
                      .join(", ")} का पैक अभी लोड नहीं है`
                  : `${unloadedRequiredJurisdictions
                      .map((j) => getJurisdictionDisplayName(j, "en"))
                      .join(", ")} scheme pack is not loaded yet`}
              </p>
              <button
                type="button"
                onClick={() => void ensureCatalogSchemes(selectedState)}
                className="min-h-[48px] inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-5 py-2.5 rounded-2xl shadow-xs cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>
                  {language === "hi"
                    ? `${getJurisdictionDisplayName(unloadedRequiredJurisdictions[0], "hi")} की योजनाएं लोड करें`
                    : `Tap to Load ${getJurisdictionDisplayName(unloadedRequiredJurisdictions[0], "en")} Pack`}
                </span>
              </button>
            </div>
          ) : filteredSchemes.length === 0 ? (
            <div className="bg-white rounded-3xl p-8 text-center border border-gray-200">
              <AlertCircle className="w-10 h-10 text-amber-500 mx-auto mb-2" />
              <p className="text-sm font-bold text-gray-800">
                {language === "hi"
                  ? "चयनित फ़िल्टर के अनुसार कोई योजना नहीं मिली"
                  : "No schemes match your selected filters"}
              </p>
              <button
                type="button"
                onClick={() => {
                  handleSelectCatalogState("all");
                  setSelectedCategory("all");
                  setSearchQuery("");
                }}
                className="min-h-[44px] mt-3 px-4 text-xs font-semibold text-blue-600 underline cursor-pointer"
              >
                {language === "hi" ? "सभी राज्य और योजनाएं देखें" : "Load & view all schemes"}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredSchemes.slice(0, visibleCount).map((scheme) => {
                const matchJur = (scheme.jurisdiction || scheme.state || "central").toLowerCase();
                const fakeMatch: SchemeMatch = {
                  scheme,
                  match_confidence: "high",
                  match_reason_hi:
                    matchJur !== "central"
                      ? `${getJurisdictionDisplayName(matchJur, "hi")} के नागरिकों के लिए उपलब्ध`
                      : "अखिल भारतीय / केंद्र सरकार की कल्याणकारी योजना",
                  match_reason_en:
                    matchJur !== "central"
                      ? `Available for citizens of ${getJurisdictionDisplayName(matchJur, "en")}`
                      : "Pan-India Central Welfare Scheme",
                  missing_fields: [],
                };
                return (
                  <SchemeCard
                    key={scheme.id}
                    match={fakeMatch}
                    language={language}
                    onDeepVerify={handleStartDeepVerify}
                  />
                );
              })}

              {visibleCount < filteredSchemes.length && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + 24)}
                    className="min-h-[48px] inline-flex items-center gap-2 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 font-bold text-xs sm:text-sm px-6 py-3 rounded-2xl shadow-xs transition-colors cursor-pointer"
                  >
                    <span>
                      {language === "hi"
                        ? `और योजनाएं दिखाएं (${filteredSchemes.length - visibleCount} शेष)`
                        : `Load More Schemes (${filteredSchemes.length - visibleCount} remaining)`}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
