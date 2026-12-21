"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import {
  Mic,
  MicOff,
  Send,
  Volume2,
  Square,
  Sparkles,
  CheckCircle2,
  RotateCcw,
  ExternalLink,
  ArrowRight,
  Clock,
  AlertTriangle,
  X,
  Check,
  Loader2,
  Zap,
} from "lucide-react";
import { useVoiceRecorder, type VoiceRecordingResult } from "@/hooks/useVoiceRecorder";
import { useSpeechSynthesis } from "@/hooks/useSpeechSynthesis";
import { DeepVerifyHeaderCard } from "@/components/DeepVerifyHeaderCard";
import { DeepVerdictCard } from "@/components/DeepVerdictCard";
import { StatePicker } from "@/components/StatePicker";
import { TOTAL_SCHEMES } from "@/lib/catalog-meta";
import {
  STATE_JURISDICTION_IDS,
  detectStateFromText,
  getJurisdictionDisplayName,
} from "@/lib/jurisdictions";
import { getStoredApiKey } from "@/lib/client-api-key";
import { runIntakeStateMachine } from "@/lib/intake-state-machine";
import { auditSchemeDeeply, type DeepAuditResult } from "@/lib/scheme-verifier";
import { detectSchemeRedirect, type SchemeRedirectEntry } from "@/lib/scheme-redirects";
import {
  getCitizenProfile,
  saveCitizenProfile,
  clearCitizenProfile,
  subscribeCitizenProfile,
  mergeUserProfileData,
} from "@/lib/citizen-profile-store";
import type { Scheme } from "@/lib/scheme-types";
import type { UserProfile, SchemeMatch } from "@/lib/scheme-matcher";
import type { CoreEligibilityAuditResult as EligibilityAuditResult } from "@/lib/eligibility-core";
import type { UnlistedSchemeInfo } from "@/lib/chatbot-qa";
import { ensureSafeHttpUrl } from "@/lib/anti-dalal";
import { stripVerificationTags } from "@/lib/eligibility-core";
import { getStoredUserProfile } from "@/lib/storage";

export const VOICE_REQUEST_TIMEOUT_MS = 4500;

function findSchemeInPool(idOrCode: string, schemes: Scheme[]): Scheme | null {
  const key = idOrCode.trim().toLowerCase();
  if (!key) return null;
  return (
    schemes.find(
      (s) =>
        s.id.toLowerCase() === key ||
        (s.scheme_code && s.scheme_code.toLowerCase() === key)
    ) || null
  );
}

interface Message {
  role: "user" | "model";
  text: string;
  auditResult?: EligibilityAuditResult;
  deepAudit?: DeepAuditResult;
  schemeRedirect?: SchemeRedirectEntry;
  unlistedScheme?: UnlistedSchemeInfo;
}

function formatInlineBold(line: string, keyPrefix: string): React.ReactNode {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={`${keyPrefix}-${idx}`} className="font-bold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <span
          key={`${keyPrefix}-${idx}`}
          className="font-semibold text-blue-800 bg-blue-50/80 px-1 py-0.5 rounded"
        >
          {part.slice(1, -1)}
        </span>
      );
    }
    return <React.Fragment key={`${keyPrefix}-${idx}`}>{part}</React.Fragment>;
  });
}

/**
 * Safely renders structured bullet lists (`• `, `- `, `* `) and **bold** spans
 * inside chat bubbles without raw Markdown symbols.
 */
function renderFormattedChatText(text: string): React.ReactNode {
  const lines = String(text || "").split(/\r?\n/);
  const blocks: Array<{ type: "list"; items: string[] } | { type: "para"; lines: string[] }> = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const bulletMatch = trimmed.match(/^(?:•|-|\*)\s+(.+)$/);
    if (bulletMatch) {
      const last = blocks[blocks.length - 1];
      if (last && last.type === "list") {
        last.items.push(bulletMatch[1].trim());
      } else {
        blocks.push({ type: "list", items: [bulletMatch[1].trim()] });
      }
    } else if (trimmed) {
      const last = blocks[blocks.length - 1];
      if (last && last.type === "para") {
        last.lines.push(rawLine);
      } else {
        blocks.push({ type: "para", lines: [rawLine] });
      }
    } else if (blocks.length > 0 && blocks[blocks.length - 1].type === "para") {
      blocks.push({ type: "para", lines: [] });
    }
  }

  const cleanBlocks = blocks.filter(
    (b) => (b.type === "list" && b.items.length > 0) || (b.type === "para" && b.lines.length > 0)
  );

  if (cleanBlocks.length === 0) {
    return formatInlineBold(text, "txt");
  }

  return (
    <div className="space-y-2">
      {cleanBlocks.map((block, bIdx) =>
        block.type === "list" ? (
          <ul key={`list-${bIdx}`} className="space-y-1.5 my-0.5">
            {block.items.map((item, iIdx) => (
              <li key={`li-${bIdx}-${iIdx}`} className="flex items-start gap-2 leading-relaxed">
                <span aria-hidden="true" className="text-blue-600 font-black mt-0.5 select-none shrink-0">
                  •
                </span>
                <span className="min-w-0 break-words">{formatInlineBold(item, `li-${bIdx}-${iIdx}`)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p key={`p-${bIdx}`} className="leading-relaxed whitespace-pre-line">
            {formatInlineBold(block.lines.join("\n"), `p-${bIdx}`)}
          </p>
        )
      )}
    </div>
  );
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("blob_read_failed"));
    reader.readAsDataURL(blob);
  });
}

function formatRecordingTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

interface VoiceInterviewProps {
  language: "hi" | "en";
  onProfileComplete: (profile: UserProfile, matches: SchemeMatch[]) => void;
  allSchemes?: Scheme[];
  onEnsureSchemes?: (targetState?: string) => Promise<Scheme[]>;
  verifySchemeId?: string | null;
  verifyLoading?: boolean;
  verifyUnavailable?: boolean;
  onRetryVerify?: () => void;
  onExitDeepVerify?: () => void;
  onSwitchVerifyScheme?: (schemeId: string) => void;
  totalSchemesCount?: number;
}

const getDefaultChips = (lang: "hi" | "en") =>
  lang === "hi"
    ? [
        "🌾 किसान भाई",
        "📚 छात्र / विद्यार्थी",
        "💼 छोटा व्यापारी / दुकानदार",
        "👷 श्रमिक / मज़दूर",
        "👩 गृहिणी / महिला",
      ]
    : [
        "🌾 Farmer",
        "📚 Student",
        "💼 Small Business",
        "👷 Worker / Labour",
        "👩 Homemaker / Woman",
      ];

function hasStateSchemesInPool(pool: Scheme[], state?: string | null): boolean {
  if (!state) return pool.length > 0;
  const clean = state.toLowerCase();
  if (clean === "other" || clean === "central") {
    return pool.some((s) => (s.jurisdiction || s.state || "central").toLowerCase() === "central");
  }
  return pool.some((s) => (s.jurisdiction || s.state || "central").toLowerCase() === clean);
}

interface ProgressStepSpec {
  key: keyof Pick<
    UserProfile,
    "state" | "age" | "gender" | "occupation" | "annual_income_inr" | "category"
  >;
  labelHi: string;
  labelEn: string;
}

const GENDER_LABELS: Record<string, { hi: string; en: string }> = {
  female: { hi: "महिला", en: "Female" },
  male: { hi: "पुरुष", en: "Male" },
  other: { hi: "अन्य", en: "Other" },
};

const OCCUPATION_LABELS: Record<string, { hi: string; en: string }> = {
  farmer: { hi: "किसान", en: "Farmer" },
  student: { hi: "छात्र", en: "Student" },
  worker: { hi: "श्रमिक", en: "Worker" },
  labour: { hi: "श्रमिक", en: "Labour" },
  business: { hi: "व्यापारी", en: "Business" },
  small_business: { hi: "छोटा व्यापार", en: "Small Business" },
  vendor: { hi: "रेहड़ी-पटरी", en: "Vendor" },
  homemaker: { hi: "गृहिणी", en: "Homemaker" },
  woman: { hi: "महिला", en: "Woman" },
  senior_citizen: { hi: "वरिष्ठ नागरिक", en: "Senior Citizen" },
  elderly: { hi: "वरिष्ठ नागरिक", en: "Elderly" },
  unemployed: { hi: "बेरोज़गार", en: "Unemployed" },
  widow: { hi: "विधवा", en: "Widow" },
  divyang: { hi: "दिव्यांग", en: "Divyang" },
};

const CATEGORY_LABELS: Record<string, { hi: string; en: string }> = {
  sc: { hi: "SC", en: "SC" },
  st: { hi: "ST", en: "ST" },
  obc: { hi: "OBC", en: "OBC" },
  ews: { hi: "EWS", en: "EWS" },
  general: { hi: "सामान्य", en: "General" },
  bpl: { hi: "BPL", en: "BPL" },
};

function formatProfileStepValue(
  key: ProgressStepSpec["key"],
  val: unknown,
  lang: "hi" | "en"
): string {
  if (key === "state") {
    const raw = String(val).toLowerCase();
    return `: ${getJurisdictionDisplayName(raw, lang).replace(/\s*\(NCT\)$/, "")}`;
  }
  if (key === "age") return `: ${val}`;
  if (key === "gender") {
    const raw = String(val).toLowerCase();
    return `: ${GENDER_LABELS[raw]?.[lang] ?? String(val)}`;
  }
  if (key === "annual_income_inr") {
    return `: ₹${Number(val).toLocaleString("en-IN")}`;
  }
  if (key === "occupation" && Array.isArray(val)) {
    const mapped = val.map((item) => {
      const k = String(item).toLowerCase();
      return OCCUPATION_LABELS[k]?.[lang] ?? String(item);
    });
    return `: ${mapped.join(", ")}`;
  }
  if (key === "category") {
    const raw = String(val).toLowerCase();
    return `: ${CATEGORY_LABELS[raw]?.[lang] ?? String(val).toUpperCase()}`;
  }
  return `: ${String(val)}`;
}

const PROGRESS_STEPS: ProgressStepSpec[] = [
  { key: "state", labelHi: "राज्य", labelEn: "State" },
  { key: "age", labelHi: "आयु", labelEn: "Age" },
  { key: "gender", labelHi: "लिंग", labelEn: "Gender" },
  { key: "occupation", labelHi: "पेशा", labelEn: "Work" },
  { key: "annual_income_inr", labelHi: "आय", labelEn: "Income" },
  { key: "category", labelHi: "वर्ग", labelEn: "Category" },
];

export function VoiceInterview({
  language,
  onProfileComplete,
  allSchemes = [],
  onEnsureSchemes,
  verifySchemeId = null,
  verifyLoading = false,
  verifyUnavailable = false,
  onRetryVerify,
  onExitDeepVerify,
  onSwitchVerifyScheme,
  totalSchemesCount = TOTAL_SCHEMES,
}: VoiceInterviewProps) {
  const initialQuestion =
    language === "hi"
      ? "नमस्ते! 🙏 मैं आपका लोकसाथी हूँ। सटीक सरकारी योजनाओं की जांच के लिए मैं आपसे 4–5 छोटे सवाल पूछूँगा।\n\nशुरू करने के लिए बताइए—आप किस राज्य में रहते हैं या किस योजना के बारे में पूछना चाहते हैं?"
      : "Namaste! 🙏 I am LokSaathi. I will ask 4–5 quick questions to find welfare schemes accurately tailored to your profile.\n\nTo begin, which state do you live in (or which scheme would you like to check)?";

  const [messages, setMessages] = useState<Message[]>(() =>
    verifySchemeId
      ? [
          {
            role: "model",
            text:
              language === "hi"
                ? "योजना की सभी सरकारी शर्तें और पात्रता नियम लोड हो रहे हैं..."
                : "Loading verified statutory criteria and scheme exclusions...",
          },
        ]
      : [{ role: "model", text: initialQuestion }]
  );
  // Always start a clean intake session so stale EligibilityChecker localStorage data never skips questions
  const [profile, setProfile] = useState<Partial<UserProfile>>({});
  const [previousSavedProfile, setPreviousSavedProfile] =
    useState<Partial<UserProfile> | null>(null);
  const [targetSchemeId, setTargetSchemeId] = useState<string | null>(null);
  const [internalVerifySchemeId, setInternalVerifySchemeId] = useState<string | null>(
    verifySchemeId ?? null
  );
  const [localSchemesPool, setLocalSchemesPool] = useState<Scheme[]>(allSchemes);
  const [isLoadingVerifyScheme, setIsLoadingVerifyScheme] = useState(false);
  const [internalVerifyUnavailable, setInternalVerifyUnavailable] = useState(false);
  const [expectedField, setExpectedField] = useState<string | null>(null);
  const [needsDisambiguation, setNeedsDisambiguation] = useState(false);
  const [potentialCount, setPotentialCount] = useState<number | null>(null);
  const [pendingFields, setPendingFields] = useState<string[]>([
    "state",
    "age",
    "gender",
    "occupation",
    "annual_income_inr",
  ]);
  const [typedInput, setTypedInput] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceAutoSend, setVoiceAutoSend] = useState(false);
  const [suggestedChips, setSuggestedChips] = useState<string[]>(() =>
    verifySchemeId ? [] : getDefaultChips(language)
  );

  const autoStopHandlerRef = useRef<(res: VoiceRecordingResult) => void>(() => {});
  const { speak, stop, isPlaying } = useSpeechSynthesis();
  const {
    isRecording,
    transcript,
    interimTranscript,
    audioLevel,
    durationSec,
    setTranscript,
    error: micError,
    startRecording,
    stopRecording,
    cancelRecording,
  } = useVoiceRecorder(language, {
    onAutoStop: (res) => autoStopHandlerRef.current(res),
  });

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inFlightRef = useRef(false);
  const transcribingRef = useRef(false);
  const sessionVersionRef = useRef(0);
  const lastDeepInitKeyRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const activeDeepSchemeId =
    verifySchemeId !== undefined && verifySchemeId !== null
      ? verifySchemeId
      : internalVerifySchemeId;
  const isDeepVerifyMode = Boolean(activeDeepSchemeId);

  const mergedSchemesPool = useMemo(() => {
    return allSchemes.length > 0 ? allSchemes : localSchemesPool;
  }, [allSchemes, localSchemesPool]);

  useEffect(() => {
    if (allSchemes.length > 0) {
      setLocalSchemesPool(allSchemes);
    }
  }, [allSchemes]);

  useEffect(() => {
    setInternalVerifySchemeId(verifySchemeId ?? null);
  }, [verifySchemeId]);

  const targetDeepScheme = useMemo(() => {
    if (!activeDeepSchemeId) return null;
    return findSchemeInPool(activeDeepSchemeId, mergedSchemesPool);
  }, [activeDeepSchemeId, mergedSchemesPool]);

  const liveDeepAudit = useMemo<DeepAuditResult | null>(() => {
    if (!isDeepVerifyMode || !activeDeepSchemeId) return null;
    if (targetDeepScheme) {
      return auditSchemeDeeply(targetDeepScheme, profile, mergedSchemesPool, language);
    }
    if (detectSchemeRedirect(activeDeepSchemeId)) {
      return auditSchemeDeeply(activeDeepSchemeId, profile, mergedSchemesPool, language);
    }
    return null;
  }, [isDeepVerifyMode, activeDeepSchemeId, targetDeepScheme, profile, mergedSchemesPool, language]);

  // Check on client mount if user has an earlier saved profile they might optionally load
  useEffect(() => {
    if (isDeepVerifyMode) return;
    const saved = getStoredUserProfile();
    if (saved && Object.keys(saved).length >= 2) {
      setPreviousSavedProfile(saved);
    }
  }, [isDeepVerifyMode]);

  // Subscribe to real-time live profile updates from EligibilityChecker / Catalog / tabs
  useEffect(() => {
    const unsubscribe = subscribeCitizenProfile((latestProfile) => {
      if (isDeepVerifyMode) {
        setProfile((prev) => mergeUserProfileData(prev, latestProfile));
        return;
      }
      if (Object.keys(latestProfile).length === 0) {
        setPreviousSavedProfile(null);
      } else {
        setPreviousSavedProfile(latestProfile);
      }
    });
    return unsubscribe;
  }, [isDeepVerifyMode]);

  // Initialize Deep-Verification Mode when verifySchemeId enters or changes
  useEffect(() => {
    if (!activeDeepSchemeId) {
      lastDeepInitKeyRef.current = null;
      return;
    }

    const redirectHit = detectSchemeRedirect(activeDeepSchemeId);
    if (!targetDeepScheme && !redirectHit) {
      if (onEnsureSchemes && !isLoadingVerifyScheme && mergedSchemesPool.length === 0 && !verifyLoading && !verifyUnavailable) {
        setInternalVerifyUnavailable(false);
        setIsLoadingVerifyScheme(true);
        void onEnsureSchemes()
          .then((loaded) => {
            if (isMountedRef.current && Array.isArray(loaded) && loaded.length > 0) {
              setLocalSchemesPool(loaded);
            } else if (isMountedRef.current && !verifyLoading) {
              setInternalVerifyUnavailable(true);
            }
          })
          .catch(() => {
            if (isMountedRef.current) setInternalVerifyUnavailable(true);
          })
          .finally(() => {
            if (isMountedRef.current) {
              setIsLoadingVerifyScheme(false);
            }
          });
      } else if (!verifyLoading && !isLoadingVerifyScheme && !onRetryVerify) {
        setInternalVerifyUnavailable(true);
      }
      return;
    }
    setInternalVerifyUnavailable(false);

    const initKey = `${activeDeepSchemeId}::${targetDeepScheme?.id || "redirect"}`;
    if (lastDeepInitKeyRef.current === initKey) return;
    lastDeepInitKeyRef.current = initKey;

    const storedProfile = getCitizenProfile();
    const hydratedProfile = mergeUserProfileData(storedProfile, {});
    setProfile(hydratedProfile);
    setPreviousSavedProfile(null);
    setTargetSchemeId(targetDeepScheme?.id || activeDeepSchemeId);

    const initialAudit = auditSchemeDeeply(
      targetDeepScheme || activeDeepSchemeId,
      hydratedProfile,
      mergedSchemesPool,
      language
    );

    const knownSummary =
      language === "hi"
        ? initialAudit.verifiedKnownSummary_hi
        : initialAudit.verifiedKnownSummary_en;

    const isTerminal =
      initialAudit.shouldShortCircuit ||
      initialAudit.status === "VERIFIED_ELIGIBLE" ||
      initialAudit.status === "FIXABLE_GAP" ||
      initialAudit.status === "REDIRECT_WARNING";

    if (isTerminal) {
      const headline =
        language === "hi" ? initialAudit.headline_hi : initialAudit.headline_en;
      setExpectedField(null);
      setSuggestedChips([]);
      setMessages([
        {
          role: "model",
          text: knownSummary ? `${knownSummary}\n\n${headline}` : headline,
          deepAudit: initialAudit,
          ...(initialAudit.redirectEntry ? { schemeRedirect: initialAudit.redirectEntry } : {}),
        },
      ]);
    } else if (initialAudit.nextCriterion) {
      const nextQ =
        language === "hi"
          ? initialAudit.nextCriterion.question_hi
          : initialAudit.nextCriterion.question_en;
      setExpectedField(
        initialAudit.nextCriterion.field || initialAudit.nextCriterion.storageKey || null
      );
      setSuggestedChips(
        language === "hi"
          ? initialAudit.nextCriterion.chips_hi
          : initialAudit.nextCriterion.chips_en
      );
      setMessages([
        {
          role: "model",
          text: knownSummary ? `${knownSummary}\n\n${nextQ}` : nextQ,
        },
      ]);
    }
  }, [
    activeDeepSchemeId,
    targetDeepScheme,
    mergedSchemesPool,
    onEnsureSchemes,
    isLoadingVerifyScheme,
    verifyLoading,
    verifyUnavailable,
    onRetryVerify,
    language,
  ]);

  // Sync greeting and chips if language changes while general conversation hasn't started yet
  useEffect(() => {
    if (!isDeepVerifyMode && messages.length === 1) {
      setMessages([{ role: "model", text: initialQuestion }]);
      setSuggestedChips(getDefaultChips(language));
    }
  }, [isDeepVerifyMode, language, initialQuestion, messages.length]);

  // Auto-scroll chat only after real chat activity (never hijack scroll on cold load / initial greeting)
  useEffect(() => {
    if (messages.length <= 1 && !isProcessing) return;
    if (typeof messagesEndRef.current?.scrollIntoView === "function") {
      messagesEndRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [messages, isProcessing]);

  const handleExitDeepVerifyAction = () => {
    lastDeepInitKeyRef.current = null;
    setInternalVerifySchemeId(null);
    setTargetSchemeId(null);
    setExpectedField(null);
    setMessages([{ role: "model", text: initialQuestion }]);
    setSuggestedChips(getDefaultChips(language));
    if (onExitDeepVerify) {
      onExitDeepVerify();
    }
  };

  const handleSwitchSchemeAction = (nextSchemeId: string) => {
    lastDeepInitKeyRef.current = null;
    if (onSwitchVerifyScheme) {
      onSwitchVerifyScheme(nextSchemeId);
    } else {
      setInternalVerifySchemeId(nextSchemeId);
    }
  };

  const handleConfirmDocumentsReady = (schemeId: string, docNames: string[]) => {
    const existingOwned = Array.isArray(profile.documentsOwned) ? profile.documentsOwned : [];
    const mergedDocs = Array.from(new Set([...existingOwned, ...docNames]));
    const updated = mergeUserProfileData(profile, {
      documentsOwned: mergedDocs,
      isBankAadhaarSeeded: true,
      has_bank_account: true,
      schemeSpecificAnswers: {
        ...(profile.schemeSpecificAnswers || {}),
        [schemeId]: {
          ...((profile.schemeSpecificAnswers || {})[schemeId] || {}),
          documents_confirmed: true,
          bank_aadhaar_seeded: true,
        },
      },
    });
    setProfile(updated);
    saveCitizenProfile(updated);

    const targetObj =
      findSchemeInPool(schemeId, mergedSchemesPool) || targetDeepScheme || schemeId;
    const verifiedAudit = auditSchemeDeeply(targetObj, updated, mergedSchemesPool, language);
    setSuggestedChips([]);
    setExpectedField(null);
    setMessages((prev) => [
      ...prev,
      {
        role: "model",
        text: language === "hi" ? verifiedAudit.headline_hi : verifiedAudit.headline_en,
        deepAudit: verifiedAudit,
      },
    ]);
  };

  const handleResetSession = () => {
    sessionVersionRef.current += 1;
    inFlightRef.current = false;
    setIsProcessing(false);
    stop();
    clearCitizenProfile();
    setProfile({});
    setPreviousSavedProfile(null);
    setTargetSchemeId(null);
    setInternalVerifySchemeId(null);
    lastDeepInitKeyRef.current = null;
    setExpectedField(null);
    setNeedsDisambiguation(false);
    setPotentialCount(null);
    setPendingFields([
      "state",
      "age",
      "gender",
      "occupation",
      "annual_income_inr",
    ]);
    setTypedInput("");
    setMessages([{ role: "model", text: initialQuestion }]);
    setSuggestedChips(getDefaultChips(language));
    if (isDeepVerifyMode && onExitDeepVerify) {
      onExitDeepVerify();
    }
  };

  const handleLoadSavedProfile = async () => {
    if (!previousSavedProfile) return;
    setProfile(previousSavedProfile);
    setPreviousSavedProfile(null);
    setTargetSchemeId(null);
    handleUserSubmit(
      language === "hi"
        ? "पिछले विवरण के आधार पर योजनाएं दिखाएं"
        : "Show schemes for my saved profile",
      { customProfile: previousSavedProfile, forceComplete: true, targetSchemeIdOverride: null }
    );
  };

  const handleManualShowSchemes = () => {
    if (Object.keys(profile).length === 0 || isProcessing) return;
    setTargetSchemeId(null);
    handleUserSubmit(
      language === "hi" ? "सीधे योजनाएं दिखाएं" : "Show schemes now",
      { forceComplete: true, targetSchemeIdOverride: null }
    );
  };

  const processVoiceRecordingResult = async (result: VoiceRecordingResult | null | undefined) => {
    if (!result || transcribingRef.current) return;
    transcribingRef.current = true;
    const draft = (result.transcript || "").trim();
    const hasAudio = Boolean(result.audioBlob && result.audioBlob.size > 1000);
    const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;

    let finalTranscript = draft;

    try {
      // Gemini-app-grade accuracy: when audio is captured online, verify & refine speech via /api/voice-transcribe
      if (hasAudio && result.audioBlob && isOnline && typeof fetch === "function") {
        setIsTranscribing(true);
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 4200) : null;
        try {
          const audioDataUrl = await blobToDataUrl(result.audioBlob);
          const storedKey = getStoredApiKey();
          const res = await fetch("/api/voice-transcribe", {
            method: "POST",
            ...(controller ? { signal: controller.signal } : {}),
            headers: {
              "Content-Type": "application/json",
              ...(storedKey ? { "x-gemini-api-key": storedKey } : {}),
            },
            body: JSON.stringify({
              audio_base64: audioDataUrl,
              mime_type: result.mimeType || result.audioBlob.type || "audio/wav",
              language,
              draft_transcript: draft,
              ...(storedKey ? { user_api_key: storedKey } : {}),
            }),
          });
          if (res.ok) {
            const data = await res.json().catch(() => null);
            if (typeof data?.transcript === "string" && data.transcript.trim()) {
              finalTranscript = data.transcript.trim();
            }
          }
        } catch {
          // Fall back seamlessly to local Web Speech transcript draft
        } finally {
          if (timer) clearTimeout(timer);
          if (isMountedRef.current) setIsTranscribing(false);
        }
      }

      if (!isMountedRef.current) return;

      if (finalTranscript) {
        setTranscript("");
        if (voiceAutoSend) {
          void handleUserSubmit(finalTranscript);
        } else {
          setTypedInput((prev) => {
            const existing = prev.trim();
            return existing ? `${existing} ${finalTranscript}` : finalTranscript;
          });
          setTimeout(() => {
            inputRef.current?.focus();
          }, 20);
        }
        return;
      }

      if (hasAudio && result.audioBlob) {
        void handleAudioSubmit(result.audioBlob, result.mimeType);
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          role: "model",
          text:
            language === "hi"
              ? "• माइक बहुत जल्दी बंद हो गया या आवाज़ धीमी थी।\n• कृपया माइक दबाकर अपनी बात स्पष्ट बोलें।"
              : "• Recording ended too quickly or was silent.\n• Please tap the mic and speak clearly.",
        },
      ]);
    } finally {
      transcribingRef.current = false;
    }
  };

  autoStopHandlerRef.current = (res) => {
    void processVoiceRecordingResult(res);
  };

  const handleMicClick = async () => {
    if (isRecording) {
      const result = await stopRecording();
      await processVoiceRecordingResult(result);
    } else {
      stop();
      await startRecording();
    }
  };

  const cleanSpeechText = (text: string) => {
    return text.replace(/[•*#_~`]/g, "").replace(/\n+/g, " ").trim();
  };

  const processProfileResponse = async (data: any, userQueryText?: string) => {
    const updatedProfile: Partial<UserProfile> = data.merged_profile
      ? data.merged_profile
      : mergeUserProfileData(profile, data.extracted_profile_updates || {});

    setProfile(updatedProfile);
    if (Object.keys(updatedProfile).length > 0) {
      saveCitizenProfile(updatedProfile);
    }

    if (data.target_scheme?.id) {
      setTargetSchemeId(data.target_scheme.id);
    }
    if ("expected_field" in data) {
      setExpectedField(data.expected_field ?? null);
    }
    setNeedsDisambiguation(Boolean(data.needs_state_disambiguation));

    if (typeof data.potential_schemes_count === "number") {
      setPotentialCount(data.potential_schemes_count);
    }
    if (Array.isArray(data.pending_fields)) {
      setPendingFields(data.pending_fields);
    }

    // Cross-state voice sync: ensure client schemes pool loads target state pack seamlessly
    const updatedState = updatedProfile.state;
    let activePool = mergedSchemesPool;
    if (
      updatedState &&
      (STATE_JURISDICTION_IDS.includes(updatedState) || updatedState === "other") &&
      !hasStateSchemesInPool(activePool, updatedState) &&
      onEnsureSchemes
    ) {
      try {
        const ensured = await Promise.race<Scheme[]>([
          onEnsureSchemes(updatedState),
          new Promise<Scheme[]>((resolve) => setTimeout(() => resolve([]), 2500)),
        ]);
        if (Array.isArray(ensured) && ensured.length > 0) {
          activePool = ensured;
          setLocalSchemesPool(ensured);
        }
      } catch {}
    }

    // Update dynamic chips
    if (Array.isArray(data.suggested_chips)) {
      setSuggestedChips(data.suggested_chips);
    }

    const activeSchemeForDeep =
      isDeepVerifyMode && (targetDeepScheme || activeDeepSchemeId)
        ? targetDeepScheme || activeDeepSchemeId!
        : null;

    const computedDeepAudit: DeepAuditResult | undefined =
      data.deep_audit ||
      (activeSchemeForDeep
        ? auditSchemeDeeply(
            activeSchemeForDeep,
            updatedProfile,
            activePool,
            language
          )
        : undefined);

    const shouldRenderDeepVerdict = Boolean(
      computedDeepAudit &&
        (computedDeepAudit.shouldShortCircuit ||
          computedDeepAudit.status === "VERIFIED_ELIGIBLE" ||
          computedDeepAudit.status === "FIXABLE_GAP" ||
          computedDeepAudit.status === "REDIRECT_WARNING" ||
          !computedDeepAudit.nextCriterion)
    );

    const nextQuestion = shouldRenderDeepVerdict && computedDeepAudit
      ? data.next_question ||
        (language === "hi"
          ? computedDeepAudit.headline_hi
          : computedDeepAudit.headline_en)
      : data.next_question ||
        (language === "hi"
          ? "कृपया अपना अगला विवरण साझा करें:"
          : "Could you share your next detail?");

    const auditResult: EligibilityAuditResult | undefined =
      !isDeepVerifyMode && data.eligibility_audit ? data.eligibility_audit : undefined;
    const schemeRedirect: SchemeRedirectEntry | undefined =
      data.scheme_redirect || undefined;
    const unlistedScheme: UnlistedSchemeInfo | undefined =
      data.unlisted_scheme || undefined;

    if (shouldRenderDeepVerdict) {
      setExpectedField(null);
      setSuggestedChips([]);
    }

    // Append model message first so user always sees acknowledgement/verdict
    setMessages((prev) => [
      ...prev,
      {
        role: "model",
        text: nextQuestion,
        auditResult,
        ...(shouldRenderDeepVerdict && computedDeepAudit
          ? { deepAudit: computedDeepAudit }
          : {}),
        schemeRedirect,
        ...(unlistedScheme ? { unlistedScheme } : {}),
      },
    ]);

    // STRICT COMPLETENESS GUARD:
    // Never leave Deep-Verification mode automatically when a verdict renders in-chat;
    // in General Discovery mode, transition cleanly only when is_profile_complete === true.
    if (!isDeepVerifyMode && data.is_profile_complete === true) {
      let finalMatches: SchemeMatch[] = Array.isArray(data.matched_schemes)
        ? data.matched_schemes
        : [];

      if (finalMatches.length === 0) {
        try {
          const matchRes = await fetch("/api/scheme-match", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              user_profile: updatedProfile,
              language,
              query: userQueryText,
              target_scheme_id: data.target_scheme?.id || targetSchemeId,
            }),
          });
          if (matchRes.ok) {
            const matchData = await matchRes.json();
            if (Array.isArray(matchData.matched_schemes)) {
              finalMatches = matchData.matched_schemes;
            }
          }
        } catch (err) {
          console.warn("Scheme match fallback error:", err);
        }
      }

      onProfileComplete(updatedProfile as UserProfile, finalMatches);
    }
  };

  const fetchVoiceProcessWithTimeout = async (payload: Record<string, unknown>) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), VOICE_REQUEST_TIMEOUT_MS);
    try {
      const storedKey = getStoredApiKey();
      const res = await fetch("/api/voice-process", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...(storedKey ? { "x-gemini-api-key": storedKey } : {}),
        },
        body: JSON.stringify({
          ...payload,
          ...(storedKey ? { user_api_key: storedKey } : {}),
        }),
      });
      if (!res.ok) {
        throw new Error(`HTTP_${res.status}`);
      }
      return await res.json();
    } finally {
      clearTimeout(timeoutId);
    }
  };

  const runLocalDeterministicFallback = async (
    userText: string,
    customProfile?: Partial<UserProfile>,
    forceComplete = false,
    acknowledgmentOverride?: string,
    targetSchemeIdOverride?: string | null
  ) => {
    let schemesPool = mergedSchemesPool;
    const inferredState =
      customProfile?.state || profile.state || detectStateFromText(userText);
    const needsPackSync =
      schemesPool.length === 0 ||
      Boolean(inferredState && !hasStateSchemesInPool(schemesPool, inferredState));

    if (needsPackSync && onEnsureSchemes) {
      try {
        const ensured = await Promise.race<Scheme[]>([
          onEnsureSchemes(inferredState),
          new Promise<Scheme[]>((resolve) => setTimeout(() => resolve([]), 2500)),
        ]);
        if (Array.isArray(ensured) && ensured.length > 0) {
          schemesPool = ensured;
          setLocalSchemesPool(ensured);
        }
      } catch {}
    }

    const effectiveTargetId =
      targetSchemeIdOverride !== undefined
        ? targetSchemeIdOverride
        : activeDeepSchemeId || targetSchemeId;
    const stateOutput = runIntakeStateMachine({
      userMessage: userText,
      currentProfile: customProfile || profile,
      llmResult: acknowledgmentOverride
        ? { acknowledgment: acknowledgmentOverride, is_complete: false }
        : null,
      targetSchemeId: effectiveTargetId,
      forceComplete,
      allSchemes: schemesPool,
      language,
      expectedField: expectedField ?? undefined,
      auditMode: isDeepVerifyMode ? "deep_verify" : "general",
    });

    await processProfileResponse(
      {
        extracted_profile_updates: stateOutput.extracted_profile_updates,
        merged_profile: stateOutput.merged_profile,
        pending_fields: stateOutput.pending_fields,
        expected_field: stateOutput.expected_field ?? null,
        needs_state_disambiguation: stateOutput.needs_state_disambiguation,
        potential_schemes_count: stateOutput.potential_schemes_count,
        next_question: stateOutput.next_question,
        suggested_chips: stateOutput.suggested_chips,
        is_profile_complete: stateOutput.is_profile_complete,
        matched_schemes: stateOutput.is_profile_complete
          ? stateOutput.matched_schemes
          : [],
        target_scheme: stateOutput.target_scheme,
        scheme_redirect: stateOutput.scheme_redirect || null,
        unlisted_scheme: stateOutput.unlisted_scheme || null,
        eligibility_audit: stateOutput.eligibility_audit,
        deep_audit: stateOutput.deep_audit,
        adaptive_next: stateOutput.adaptive_next,
        tiered_summary: stateOutput.tiered_summary,
      },
      userText
    );
  };

  const handleAudioSubmit = async (audioBlob: Blob, mimeType: string) => {
    if (inFlightRef.current || isProcessing) return;
    const requestVersion = sessionVersionRef.current;
    inFlightRef.current = true;
    setIsProcessing(true);

    const placeholderText =
      language === "hi"
        ? "🎙️ आवाज इनपुट (प्रोसेस हो रहा है...)"
        : "🎙️ Voice audio (processing...)";

    setMessages((prev) => [...prev, { role: "user", text: placeholderText }]);

    const replaceAudioPlaceholder = (label: string) => {
      if (sessionVersionRef.current !== requestVersion) return;
      setMessages((prev) => {
        const copy = [...prev];
        const lastUserIdx = copy.map((m) => m.role).lastIndexOf("user");
        if (lastUserIdx !== -1) {
          copy[lastUserIdx] = { role: "user", text: label };
        }
        return copy;
      });
    };

    const audioRetryAck =
      language === "hi"
        ? "आवाज़ अभी स्पष्ट रूप से नहीं सुनी जा सकी — कोई बात नहीं! कृपया नीचे दिए गए विकल्प पर टैप करें या लिखकर आगे बढ़ें:"
        : "Voice could not be processed over this connection — no problem! Please tap a quick option below or type to continue:";

    try {
      const reader = new FileReader();
      reader.onloadend = async () => {
        if (sessionVersionRef.current !== requestVersion) return;
        try {
          const base64Audio = reader.result as string;
          const data = await fetchVoiceProcessWithTimeout({
            audio_base64: base64Audio,
            mime_type: mimeType || audioBlob.type || "audio/wav",
            conversation_history: messages,
            user_profile: profile,
            target_scheme_id: activeDeepSchemeId || targetSchemeId,
            expected_field: expectedField,
            audit_mode: isDeepVerifyMode ? "deep_verify" : "general",
            language,
          });
          if (sessionVersionRef.current !== requestVersion) return;

          const finalTranscript =
            data.transcript && data.transcript.trim()
              ? data.transcript.trim()
              : language === "hi"
              ? "🎙️ आवाज संदेश"
              : "🎙️ Voice message";

          replaceAudioPlaceholder(finalTranscript);
          await processProfileResponse(data, finalTranscript);
        } catch {
          if (sessionVersionRef.current !== requestVersion) return;
          console.warn("Audio intake fell back cleanly to guided deterministic chips.");
          replaceAudioPlaceholder(language === "hi" ? "🎙️ आवाज संदेश" : "🎙️ Voice message");
          await runLocalDeterministicFallback("", undefined, false, audioRetryAck);
        } finally {
          if (sessionVersionRef.current === requestVersion) {
            inFlightRef.current = false;
            setIsProcessing(false);
          }
        }
      };
      reader.readAsDataURL(audioBlob);
    } catch {
      if (sessionVersionRef.current !== requestVersion) return;
      console.warn("Audio read fell back cleanly to guided deterministic chips.");
      replaceAudioPlaceholder(language === "hi" ? "🎙️ आवाज संदेश" : "🎙️ Voice message");
      await runLocalDeterministicFallback("", undefined, false, audioRetryAck);
      if (sessionVersionRef.current === requestVersion) {
        inFlightRef.current = false;
        setIsProcessing(false);
      }
    }
  };

  const handleUserSubmit = async (
    text: string,
    options: {
      forceComplete?: boolean;
      customProfile?: Partial<UserProfile>;
      targetSchemeIdOverride?: string | null;
    } = {}
  ) => {
    const trimmed = text.trim();
    if (!trimmed || inFlightRef.current || isProcessing) return;
    const requestVersion = sessionVersionRef.current;
    inFlightRef.current = true;

    setPreviousSavedProfile(null);
    const newMessages: Message[] = [...messages, { role: "user", text: trimmed }];
    setMessages(newMessages);
    setTypedInput("");
    setIsProcessing(true);

    const resolvedTargetId =
      options.targetSchemeIdOverride !== undefined
        ? options.targetSchemeIdOverride
        : activeDeepSchemeId || targetSchemeId;

    try {
      const data = await fetchVoiceProcessWithTimeout({
        transcript: trimmed,
        conversation_history: messages,
        user_profile: options.customProfile || profile,
        target_scheme_id: resolvedTargetId,
        expected_field: expectedField,
        audit_mode: isDeepVerifyMode ? "deep_verify" : "general",
        force_complete: Boolean(options.forceComplete),
        language,
      });
      if (sessionVersionRef.current !== requestVersion) return;

      await processProfileResponse(data, trimmed);
    } catch {
      if (sessionVersionRef.current !== requestVersion) return;
      console.warn("Voice interview fell back cleanly to deterministic intake.");
      await runLocalDeterministicFallback(
        trimmed,
        options.customProfile,
        Boolean(options.forceComplete),
        undefined,
        options.targetSchemeIdOverride
      );
    } finally {
      if (sessionVersionRef.current === requestVersion) {
        inFlightRef.current = false;
        setIsProcessing(false);
      }
    }
  };

  const handleChipClick = (value: string) => {
    const cleanValue = value
      .replace(/^(?:📍|🏛️|🌾|📚|💼|👷|👩|👨|🛒|🔍|🎂|💰|🏷️|🔑|🇮🇳)\s*/u, "")
      .trim();
    if (
      cleanValue.includes("सभी उपयुक्त योजनाएं") ||
      cleanValue.toLowerCase().includes("discover all eligible")
    ) {
      setTargetSchemeId(null);
      handleUserSubmit(cleanValue, { forceComplete: true, targetSchemeIdOverride: null });
      return;
    }
    if (cleanValue.includes("नई जांच शुरू") || cleanValue.toLowerCase().includes("start fresh")) {
      handleResetSession();
      return;
    }
    handleUserSubmit(cleanValue);
  };

  const capturedCount = PROGRESS_STEPS.filter((step) => {
    const val = (profile as Record<string, any>)[step.key];
    return step.key === "occupation"
      ? Array.isArray(val) && val.length > 0
      : val !== undefined && val !== null;
  }).length;
  const progressPercent = Math.round((capturedCount / PROGRESS_STEPS.length) * 100);
  const corePendingCount = pendingFields.filter((f) => f !== "category").length;

  return (
    <div className="flex flex-col h-full max-w-2xl mx-auto w-full px-3 sm:px-4 py-2">
      {/* Sticky Deep-Audit Header Card when verifying a specific scheme */}
      {isDeepVerifyMode && activeDeepSchemeId && (
        <DeepVerifyHeaderCard
          audit={liveDeepAudit}
          targetSchemeId={activeDeepSchemeId}
          isLoadingScheme={verifyLoading || isLoadingVerifyScheme}
          verifyUnavailable={verifyUnavailable || internalVerifyUnavailable}
          onRetryLoad={() => {
            setInternalVerifyUnavailable(false);
            if (onRetryVerify) {
              onRetryVerify();
            } else if (onEnsureSchemes) {
              setIsLoadingVerifyScheme(true);
              void onEnsureSchemes()
                .then((loaded) => {
                  if (isMountedRef.current && Array.isArray(loaded) && loaded.length > 0) {
                    setLocalSchemesPool(loaded);
                  } else if (isMountedRef.current) {
                    setInternalVerifyUnavailable(true);
                  }
                })
                .catch(() => {
                  if (isMountedRef.current) setInternalVerifyUnavailable(true);
                })
                .finally(() => {
                  if (isMountedRef.current) setIsLoadingVerifyScheme(false);
                });
            }
          }}
          language={language}
          onExitAudit={handleExitDeepVerifyAction}
        />
      )}

      {/* Live Profile Progress Bar + Start Fresh Reset */}
      {!isDeepVerifyMode && (
      <div className="mb-3 p-3 bg-linear-to-r from-slate-50 via-blue-50/70 to-indigo-50/70 border border-blue-200/80 rounded-2xl shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-extrabold text-slate-900">
              {language === "hi" ? "प्रोफ़ाइल प्रगति" : "Profile Progress"}
            </span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
              {capturedCount} / {PROGRESS_STEPS.length}
            </span>
          </div>

          <button
            type="button"
            onClick={handleResetSession}
            aria-label={language === "hi" ? "नया शुरू करें" : "Start Fresh"}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-bold bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-200 hover:border-rose-200 transition-colors min-h-[44px] shadow-2xs cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>{language === "hi" ? "नया शुरू करें" : "Start Fresh"}</span>
          </button>
        </div>

        {/* Visual Progress Track */}
        <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
          <div
            className="h-full bg-blue-600 rounded-full transition-all duration-300"
            style={{ width: `${Math.max(progressPercent, 6)}%` }}
          />
        </div>

        {/* Step Status Badges */}
        <div className="flex flex-wrap items-center gap-1.5">
          {PROGRESS_STEPS.map((step) => {
            const val = (profile as Record<string, any>)[step.key];
            const isFilled =
              step.key === "occupation"
                ? Array.isArray(val) && val.length > 0
                : val !== undefined && val !== null;
            const isNcrPending = step.key === "state" && needsDisambiguation;

            let displayVal = "";
            if (isFilled) {
              displayVal = formatProfileStepValue(step.key, val, language);
            }

            return (
              <span
                key={step.key}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition-all ${
                  isNcrPending
                    ? "bg-amber-50 text-amber-900 border-amber-300"
                    : isFilled
                    ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                    : "bg-white/70 text-slate-500 border-dashed border-slate-300"
                }`}
              >
                {isFilled ? (
                  <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                ) : (
                  <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                )}
                <span>
                  {language === "hi" ? step.labelHi : step.labelEn}
                  {displayVal}
                </span>
              </span>
            );
          })}
        </div>

        {/* Live Potential Match Preview Banner + Optional Manual Skip */}
        {potentialCount !== null && Object.keys(profile).length > 0 && !needsDisambiguation && (
          <div className="pt-1.5 border-t border-blue-100 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-blue-900">
              {language === "hi"
                ? `🎯 ${totalSchemesCount} → ${potentialCount} संभावित योजनाएं — सटीक मिलान के लिए ${Math.max(1, corePendingCount)} सवाल शेष`
                : `🎯 ${totalSchemesCount} → ${potentialCount} potential schemes — answer ${Math.max(1, corePendingCount)} more detail(s) for exact results`}
            </span>
            <button
              type="button"
              onClick={handleManualShowSchemes}
              disabled={isProcessing}
              className="inline-flex items-center gap-1 font-bold text-blue-700 hover:text-blue-900 bg-white hover:bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-lg transition-colors shadow-2xs cursor-pointer"
            >
              <span>{language === "hi" ? "अभी योजनाएं दिखाएं" : "Show schemes now"}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
      )}

      {/* Optional Saved Profile Restore Prompt (only before first message is sent in general mode) */}
      {!isDeepVerifyMode && previousSavedProfile && messages.length === 1 && (
        <div className="mb-3 p-2.5 bg-amber-50/80 border border-amber-200 rounded-xl flex items-center justify-between gap-2 text-xs">
          <span className="text-amber-950 font-medium">
            {language === "hi"
              ? "इस डिवाइस पर आपका पिछला विवरण सहेजा हुआ है।"
              : "A previous profile is saved on this device."}
          </span>
          <button
            type="button"
            disabled={isProcessing}
            onClick={handleLoadSavedProfile}
            className="min-h-[44px] px-3 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-lg text-[11px] shrink-0 transition-colors cursor-pointer"
          >
            {language === "hi" ? "पिछला लोड करें" : "Load Saved"}
          </button>
        </div>
      )}

      {/* Chat Messages Log */}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="flex-1 overflow-y-auto space-y-4 mb-4 pr-1 min-h-[260px] max-h-[460px]"
      >
        {messages.map((msg, idx) => (
          <div
            key={idx}
            data-testid={msg.role === "model" ? "chat-model-message" : "chat-user-message"}
            className={`flex ${
              msg.role === "user" ? "justify-end" : "justify-start"
            }`}
          >
            <div
              className={`rounded-2xl px-4 py-3 max-w-[92%] sm:max-w-[88%] text-base shadow-sm transition-all ${
                msg.role === "user"
                  ? "bg-blue-600 text-white rounded-tr-none font-medium"
                  : "bg-white text-gray-900 border border-slate-200 rounded-tl-none font-normal"
              }`}
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="leading-relaxed whitespace-pre-line">
                  {renderFormattedChatText(msg.text)}
                </div>
                {msg.role === "model" && (
                  <button
                    type="button"
                    onClick={() =>
                      isPlaying ? stop() : speak(cleanSpeechText(msg.text), language)
                    }
                    aria-label={
                      isPlaying ? "रोकें (Stop audio)" : "सुनें (Listen to audio)"
                    }
                    className="p-2 rounded-full text-blue-600 hover:bg-blue-50 transition-colors shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center"
                    title={language === "hi" ? "आवाज में सुनें" : "Listen in voice"}
                  >
                    {isPlaying ? (
                      <Square className="w-4 h-4 fill-current text-red-500 animate-pulse" />
                    ) : (
                      <Volume2 className="w-4 h-4 text-blue-600 hover:scale-110 transition-transform" />
                    )}
                  </button>
                )}
              </div>

              {/* Inline Scheme Redirect / Fake Alert Card */}
              {msg.schemeRedirect && (
                <div className="mt-3 p-3.5 bg-amber-50 border border-amber-300 rounded-xl space-y-2 text-xs text-amber-950">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-amber-900">
                        {language === "hi"
                          ? msg.schemeRedirect.alert_title_hi
                          : msg.schemeRedirect.alert_title_en}
                      </p>
                      <p className="text-[11px] text-amber-800 mt-0.5 leading-relaxed">
                        {language === "hi"
                          ? msg.schemeRedirect.alert_message_hi
                          : msg.schemeRedirect.alert_message_en}
                      </p>
                    </div>
                  </div>
                  {msg.schemeRedirect.replacement_codes.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {msg.schemeRedirect.replacement_codes.map((code) => (
                        <Link
                          key={code}
                          href={`/schemes/${code}`}
                          className="inline-flex items-center gap-1 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 rounded-lg px-2.5 py-1 font-bold text-[11px] transition-colors"
                        >
                          <span>
                            {language === "hi" ? `सक्रिय योजना देखें: ${code}` : `View Active: ${code}`}
                          </span>
                          <ExternalLink className="w-3 h-3" />
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Dedicated Unlisted Scheme Fallback Card (Zero Hallucination) */}
              {msg.unlistedScheme && (
                <div
                  data-testid="unlisted-scheme-card"
                  aria-live="polite"
                  className="mt-3 p-4 bg-slate-50 border-2 border-indigo-200 rounded-2xl space-y-3 text-xs text-slate-800"
                >
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-950 border border-amber-300 font-bold text-[11px]">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span>
                        {language === "hi"
                          ? "सत्यापित सूची में नहीं"
                          : "Not in Verified Catalog"}
                      </span>
                    </span>
                    <h3 className="text-sm font-black text-slate-900 leading-snug">
                      {language === "hi"
                        ? "यह योजना अभी LokSaathi के वेरिफाइड डेटाबेस में शामिल नहीं है"
                        : "This scheme is not yet in LokSaathi's verified database"}
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {language === "hi"
                        ? `'${msg.unlistedScheme.queriedName}' के लिए कोई अनुमानित नियम नहीं दिखाए जा रहे हैं। सही व ताज़ा नियम आधिकारिक पोर्टल या नजदीकी जन सेवा केंद्र (CSC) / सरल केंद्र / CFC से जांचें।`
                        : `Zero unverified rules or payouts are guessed for '${msg.unlistedScheme.queriedName}'. Verify current official rules on myscheme.gov.in or at your nearest CSC / Jan Seva Kendra / Saral Kendra / CFC.`}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <a
                      href={ensureSafeHttpUrl(msg.unlistedScheme.officialPortalUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-2xs transition-colors"
                    >
                      <span>
                        {language === "hi"
                          ? "आधिकारिक पोर्टल पर जांचें (myscheme.gov.in)"
                          : "Verify on Official Portal (myscheme.gov.in)"}
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    </a>
                  </div>

                  {msg.unlistedScheme.alternatives.length > 0 && (
                    <div className="pt-2.5 border-t border-slate-200 space-y-2">
                      <p className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wide">
                        {language === "hi"
                          ? "नजदीकी सत्यापित सरकारी विकल्प (सीधे पात्रता जांचें):"
                          : "Closest Verified Schemes in LokSaathi:"}
                      </p>
                      <div className="space-y-2">
                        {msg.unlistedScheme.alternatives.map((alt) => {
                          const altTitle = stripVerificationTags(
                            language === "hi" ? alt.name.hi : alt.name.en
                          );
                          const altBenefit = stripVerificationTags(
                            language === "hi"
                              ? alt.benefit.summary_hi
                              : alt.benefit.summary_en
                          );
                          const jurLabel = alt.jurisdiction || alt.state || "central";
                          return (
                            <div
                              key={alt.id}
                              className="p-2.5 rounded-xl bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-bold text-slate-900 text-xs">
                                    {altTitle}
                                  </span>
                                  {alt.scheme_code && (
                                    <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                                      {alt.scheme_code}
                                    </span>
                                  )}
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                                    {getJurisdictionDisplayName(jurLabel, language)}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-600 line-clamp-2">
                                  {altBenefit}
                                </p>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  handleSwitchSchemeAction(alt.scheme_code || alt.id)
                                }
                                className="min-h-[44px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 shrink-0 transition-colors cursor-pointer"
                              >
                                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {language === "hi"
                                    ? "AI से 100% पात्रता जाँचें"
                                    : "Deep-Verify"}
                                </span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 leading-relaxed">
                    {language === "hi"
                      ? "🛡️ सुरक्षा नियम: आधिकारिक पोर्टल जांच ₹0 निःशुल्क है। किसी दलाल को पैसे या OTP न दें — शिकायत के लिए 1930 पर कॉल करें।"
                      : "🛡️ Safety Notice: Official checks cost ₹0. Never pay agents or share OTPs — report fraud on Helpline 1930."}
                  </p>
                </div>
              )}

              {/* Inline Eligibility Verdict Card */}
              {msg.auditResult && (
                <div className="mt-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs text-slate-800 animate-in fade-in duration-200">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
                    <div className="font-bold text-slate-900 text-sm">
                      {language === "hi"
                        ? msg.auditResult.schemeName.hi
                        : msg.auditResult.schemeName.en}
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded-full font-bold text-[11px] shrink-0 ${
                        msg.auditResult.verdict === "eligible"
                          ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                          : msg.auditResult.verdict === "not_eligible"
                          ? "bg-rose-100 text-rose-800 border border-rose-300"
                          : "bg-amber-100 text-amber-800 border border-amber-300"
                      }`}
                    >
                      {msg.auditResult.verdict === "eligible"
                        ? language === "hi"
                          ? "✅ आप पात्र हैं"
                          : "✅ Eligible"
                        : msg.auditResult.verdict === "not_eligible"
                        ? language === "hi"
                          ? "❌ अभी पात्र नहीं"
                          : "❌ Not Eligible"
                        : language === "hi"
                        ? "⏳ जानकारी अधूरी"
                        : "⏳ Needs Info"}
                    </span>
                  </div>

                  <p className="text-slate-600 leading-relaxed font-medium">
                    {language === "hi"
                      ? msg.auditResult.summary_hi
                      : msg.auditResult.summary_en}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {msg.auditResult.passedCriteria.length > 0 && (
                      <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-md font-semibold text-[11px]">
                        {msg.auditResult.passedCriteria.length}{" "}
                        {language === "hi" ? "शर्तें पूरी ✅" : "conditions met ✅"}
                      </span>
                    )}
                    {msg.auditResult.failedCriteria.length > 0 && (
                      <span className="bg-rose-50 text-rose-700 border border-rose-200 px-2 py-0.5 rounded-md font-semibold text-[11px]">
                        {msg.auditResult.failedCriteria.length}{" "}
                        {language === "hi" ? "शर्तें अधूरी ❌" : "gaps identified ❌"}
                      </span>
                    )}
                  </div>

                  {msg.auditResult.verdict === "not_eligible" &&
                    msg.auditResult.alternativeSchemes.length > 0 && (
                      <div className="pt-1.5 border-t border-slate-200/80">
                        <p className="text-[11px] font-bold text-slate-700 mb-1">
                          {language === "hi"
                            ? "💡 आपके लिए अन्य उपयुक्त योजनाएं:"
                            : "💡 Alternative options:"}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {msg.auditResult.alternativeSchemes.map((alt, aIdx) => (
                            <Link
                              key={aIdx}
                              href={`/schemes/${alt.scheme.id}`}
                              prefetch={false}
                              className="text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200 rounded-lg px-2 py-0.5 hover:bg-blue-100 transition-colors"
                            >
                              {language === "hi" ? alt.scheme.name.hi : alt.scheme.name.en} →
                            </Link>
                          ))}
                        </div>
                      </div>
                    )}

                  <div className="pt-2 flex items-center justify-between gap-2 border-t border-slate-200">
                    <Link
                      href={`/schemes/${msg.auditResult.schemeId}#eligibility-check`}
                      prefetch={false}
                      className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 hover:text-blue-800 hover:underline"
                    >
                      <span>
                        {language === "hi"
                          ? "विस्तृत रिपोर्ट व आवेदन देखें"
                          : "View Full Audit & Apply"}
                      </span>
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  </div>
                </div>
              )}

              {/* Institutional Pre-Verification Deep Verdict Card */}
              {msg.deepAudit && (
                <DeepVerdictCard
                  audit={msg.deepAudit}
                  language={language}
                  onVerifyAlternative={handleSwitchSchemeAction}
                  onConfirmDocumentsReady={handleConfirmDocumentsReady}
                />
              )}
            </div>
          </div>
        ))}

        {isProcessing && (
          <div className="flex justify-start animate-fade-in">
            <div className="bg-white border border-slate-200 text-slate-700 rounded-2xl rounded-tl-none px-4 py-3 text-sm shadow-xs flex items-center gap-3">
              <div className="flex items-center gap-1">
                <span
                  className="w-2 h-2 rounded-full bg-blue-600 animate-bounce"
                  style={{ animationDelay: "0ms" }}
                />
                <span
                  className="w-2 h-2 rounded-full bg-blue-600 animate-bounce"
                  style={{ animationDelay: "150ms" }}
                />
                <span
                  className="w-2 h-2 rounded-full bg-blue-600 animate-bounce"
                  style={{ animationDelay: "300ms" }}
                />
              </div>
              <span className="text-xs font-medium text-slate-600">
                {language === "hi"
                  ? "लोकसाथी विश्लेषण कर रहा है..."
                  : "LokSaathi is thinking..."}
              </span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Shared Accessible State Picker on Turn 1 when state is not yet chosen */}
      {!isDeepVerifyMode && !profile.state && !needsDisambiguation && (
        <div className="mb-3 p-3 bg-white border border-slate-200 rounded-2xl shadow-2xs space-y-2">
          <p className="text-xs font-bold text-slate-700">
            {language === "hi"
              ? "अपना राज्य चुनें (या नीचे अपनी बात बोलें/लिखें):"
              : "Choose your State (or speak/type below):"}
          </p>
          <StatePicker
            language={language}
            selectedState={profile.state}
            otherOrCentralId="other"
            includeOtherOrCentral={true}
            showAllStatesModalButton={true}
            disabled={isProcessing}
            testId="voice-state-picker"
            onSelectState={(_stateId, label) => {
              if (inFlightRef.current || isProcessing) return;
              void handleUserSubmit(language === "hi" ? label.hi : label.en);
            }}
          />
        </div>
      )}

      {/* Dynamic Contextual Suggestion Chips (suppressed on Turn 1 while StatePicker owns initial focus) */}
      {suggestedChips.length > 0 &&
        (!isDeepVerifyMode || Boolean(liveDeepAudit)) &&
        !(!isDeepVerifyMode && !profile.state && !needsDisambiguation && messages.length <= 1) && (
        <div className="mb-3" data-testid="quick-reply-chips">
          <div className="text-xs text-slate-500 font-medium mb-1.5 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-amber-500" />
            <span>
              {language === "hi"
                ? "त्वरित विकल्प (टैप करें):"
                : "Quick suggestions (tap to send):"}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {suggestedChips.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={isProcessing}
                onClick={() => handleChipClick(chip)}
                className="min-h-[44px] text-xs font-medium bg-white hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50 text-slate-800 border border-slate-300 hover:border-blue-400 rounded-full px-3.5 py-2 transition-all shadow-2xs active:scale-95 cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Notice if mic error */}
      {micError && (
        <div
          role="alert"
          className="mb-2 p-2.5 text-xs bg-amber-50 text-amber-900 border border-amber-200 rounded-xl"
        >
          {micError}
        </div>
      )}

      {/* Gemini-Style Live Voice Listening Sheet */}
      {(isRecording || isTranscribing) && (
        <div
          data-testid="gemini-voice-sheet"
          aria-live="polite"
          className="mb-2.5 p-3.5 rounded-2xl bg-linear-to-r from-blue-50 via-indigo-50 to-sky-50 border border-blue-200 shadow-sm space-y-2.5 animate-in fade-in duration-200"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-0.5 h-6 px-2 rounded-full bg-white border border-blue-200 shadow-2xs">
                {isTranscribing ? (
                  <Loader2 className="w-4 h-4 text-blue-600 animate-spin" aria-hidden="true" />
                ) : (
                  [0.45, 0.75, 1.0, 0.85, 0.55].map((weight, idx) => {
                    const barHeight = Math.round(
                      6 + Math.max(0.12, audioLevel || 0.25) * 16 * weight
                    );
                    return (
                      <span
                        key={idx}
                        className="w-1 rounded-full bg-blue-600 transition-all duration-75"
                        style={{ height: `${barHeight}px` }}
                      />
                    );
                  })
                )}
              </div>

              <span className="text-xs font-extrabold text-blue-950">
                {isTranscribing
                  ? language === "hi"
                    ? "आवाज़ को सटीक टेक्स्ट में बदला जा रहा है..."
                    : "Converting speech cleanly to text..."
                  : language === "hi"
                  ? "सुन रहा हूँ... बोलिए"
                  : "Listening... speak naturally"}
              </span>

              {isRecording && (
                <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[11px] font-bold tabular-nums">
                  {formatRecordingTimer(durationSec || 0)}
                </span>
              )}
            </div>

            {isRecording && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => cancelRecording?.()}
                  aria-label={language === "hi" ? "रद्द करें" : "Cancel"}
                  className="min-h-[44px] px-3 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-200 text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{language === "hi" ? "रद्द करें" : "Cancel"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleMicClick()}
                  aria-label={language === "hi" ? "रोकें व बदलें" : "Stop & Convert"}
                  className="min-h-[44px] px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold inline-flex items-center gap-1 shadow-2xs transition-colors cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{language === "hi" ? "रोकें" : "Stop & Convert"}</span>
                </button>
              </div>
            )}
          </div>

          <div className="px-3 py-2 rounded-xl bg-white/85 border border-blue-100 text-xs sm:text-sm text-slate-800 min-h-[36px] flex items-center">
            {interimTranscript || transcript ? (
              <span className="font-medium leading-relaxed">{interimTranscript || transcript}</span>
            ) : (
              <span className="text-slate-400 italic">
                {language === "hi"
                  ? "उदाहरण: 'पीएम किसान के दस्तावेज़ बताओ' या 'मैं यूपी का किसान हूँ'..."
                  : "Example: 'What documents are needed for PM-KISAN?' or 'How does offline mode work?'..."}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Voice Hero CTA Button + Typed Fallback Input */}
      <div className="bg-white p-3 rounded-2xl border border-slate-200 shadow-md space-y-2">
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
          <span>
            {language === "hi"
              ? "कोई भी सवाल पूछें — जवाब साफ बुलेट पॉइंट्स में मिलेगा"
              : "Ask anything about LokSaathi or schemes — crisp bullet answers"}
          </span>
          <button
            type="button"
            aria-pressed={voiceAutoSend}
            aria-label={language === "hi" ? "ऑटो-भेजें" : "Auto-send"}
            onClick={() => setVoiceAutoSend((prev) => !prev)}
            className={`min-h-[44px] px-2.5 py-1 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
              voiceAutoSend
                ? "bg-blue-50 text-blue-800 border-blue-300"
                : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
            }`}
          >
            <Zap className={`w-3 h-3 ${voiceAutoSend ? "text-blue-600" : "text-slate-400"}`} />
            <span>
              {language === "hi"
                ? voiceAutoSend
                  ? "ऑटो-भेजें: चालू"
                  : "ऑटो-भेजें: बंद"
                : voiceAutoSend
                ? "Auto-send: On"
                : "Auto-send: Off"}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={handleMicClick}
            disabled={isProcessing || isTranscribing}
            aria-label={
              isRecording
                ? "माइक बंद करें (Stop mic)"
                : "बोलें (Tap to speak into microphone)"
            }
            className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center shrink-0 transition-all shadow-md cursor-pointer ${
              isRecording
                ? "bg-red-500 text-white animate-pulse ring-4 ring-red-200 scale-105"
                : "bg-blue-600 hover:bg-blue-700 text-white active:scale-95"
            }`}
          >
            {isRecording ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleUserSubmit(typedInput);
            }}
            className="flex-1 flex flex-wrap items-center gap-2 min-w-0"
          >
            <input
              ref={inputRef}
              type="text"
              value={typedInput}
              onChange={(e) => setTypedInput(e.target.value)}
              disabled={isProcessing || isRecording || isTranscribing}
              placeholder={
                isRecording
                  ? language === "hi"
                    ? "सुन रहा हूँ... बोलिए"
                    : "Listening... speak now"
                  : isTranscribing
                  ? language === "hi"
                    ? "टेक्स्ट बन रहा है..."
                    : "Transcribing voice..."
                  : language === "hi"
                  ? "यहाँ टाइप करें... (या माइक दबाकर बोलें)"
                  : "Type here... (or tap mic to speak)"
              }
              className="flex-1 min-w-0 border border-slate-300 rounded-xl px-3.5 py-3 text-base text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50 focus:bg-white transition-colors"
            />
            <button
              type="submit"
              disabled={!typedInput.trim() || isProcessing || isTranscribing}
              aria-label="भेजें (Send message)"
              className="min-w-[44px] min-h-[44px] p-3 bg-blue-600 text-white rounded-xl hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer shrink-0 flex items-center justify-center"
            >
              <Send className="w-5 h-5" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
