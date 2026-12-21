/**
 * Toggleable boolean document checklist store (`loksaathi_doc_checklist_v1`).
 */
import { inferDocumentMeta } from "@/lib/doc-meta";
import type { UserProfile } from "@/lib/scheme-matcher";
import { sanitizePlainTextOutput, scrubCitizenPII } from "@/lib/security";
import { PROFILE_UPDATED_EVENT, USER_PROFILE_STORAGE_KEY, getStoredUserProfile } from "@/lib/storage";

export const DOC_CHECKLIST_STORAGE_KEY = "loksaathi_doc_checklist_v1";
export const DOC_CHECKLIST_UPDATED_EVENT = "loksaathi_doc_checklist_updated";

export type DocChecklistMap = Record<string, boolean>;

export function getDocChecklistMap(): DocChecklistMap {
  if (typeof window === "undefined") return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(DOC_CHECKLIST_STORAGE_KEY) || "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: DocChecklistMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (Object.keys(out).length >= 150) break;
      if (typeof v !== "boolean") continue;
      const safe = scrubCitizenPII(sanitizePlainTextOutput(String(k))).slice(0, 140).trim();
      if (safe) out[safe] = v;
    }
    return out;
  } catch { return {}; }
}

export function clearDocChecklist(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(DOC_CHECKLIST_STORAGE_KEY);
    window.dispatchEvent?.(new CustomEvent(DOC_CHECKLIST_UPDATED_EVENT, { detail: {} }));
  } catch {}
}

export function isDocumentSatisfied(docOrKey: string, profile?: Partial<UserProfile> | null, checklistMap?: DocChecklistMap): boolean {
  const map = checklistMap ?? getDocChecklistMap();
  const target = inferDocumentMeta(docOrKey);
  const raw = (docOrKey || "").trim();
  if (map[target.key] === false || (raw && map[raw] === false)) return false;
  if (map[target.key] === true || (raw && map[raw] === true)) return true;
  const ok = (cand: string) => {
    const owned = inferDocumentMeta(cand);
    return map[owned.key] !== false && (
      owned.key === target.key ||
      (target.baseFamily !== "other" && owned.holder === target.holder && owned.baseFamily === target.baseFamily && target.qualifiers.every((q) => owned.qualifiers.includes(q)))
    );
  };
  return Object.entries(map).some(([k, v]) => v && ok(k)) || (profile?.documentsOwned || []).some(ok);
}

export function setDocChecklistItem(docOrKey: string, checked: boolean): DocChecklistMap {
  const { key } = inferDocumentMeta(docOrKey);
  if (typeof window === "undefined") return { [key]: checked };
  const prev = getDocChecklistMap();
  const next: DocChecklistMap = Object.keys(prev).length >= 150 && !(key in prev) ? Object.fromEntries(Object.entries(prev).slice(1)) : { ...prev };
  next[key] = Boolean(checked);
  try {
    localStorage.setItem(DOC_CHECKLIST_STORAGE_KEY, JSON.stringify(next));
    if (localStorage.getItem(USER_PROFILE_STORAGE_KEY) || checked) {
      const p = getStoredUserProfile();
      const filtered = (p.documentsOwned || []).filter((e) => inferDocumentMeta(e).key !== key);
      const updated = { ...p, documentsOwned: checked ? [...filtered, key].slice(-30) : filtered };
      localStorage.setItem(USER_PROFILE_STORAGE_KEY, JSON.stringify({ _v: 2, updatedAt: Date.now(), ...updated }));
      window.dispatchEvent?.(new CustomEvent(PROFILE_UPDATED_EVENT, { detail: updated }));
    }
    window.dispatchEvent?.(new CustomEvent(DOC_CHECKLIST_UPDATED_EVENT, { detail: next }));
  } catch {}
  return next;
}

export function subscribeDocChecklist(listener: (nextMap: DocChecklistMap) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onDoc = (e: Event) => {
    const d = (e as CustomEvent<DocChecklistMap>).detail;
    listener(d && typeof d === "object" ? d : getDocChecklistMap());
  };
  const onProf = () => listener(getDocChecklistMap());
  const onStor = (e: StorageEvent) => {
    if (!e.key || e.key === DOC_CHECKLIST_STORAGE_KEY || e.key === USER_PROFILE_STORAGE_KEY) onProf();
  };
  window.addEventListener(DOC_CHECKLIST_UPDATED_EVENT, onDoc);
  window.addEventListener(PROFILE_UPDATED_EVENT, onProf);
  window.addEventListener("storage", onStor);
  return () => {
    window.removeEventListener(DOC_CHECKLIST_UPDATED_EVENT, onDoc);
    window.removeEventListener(PROFILE_UPDATED_EVENT, onProf);
    window.removeEventListener("storage", onStor);
  };
}
