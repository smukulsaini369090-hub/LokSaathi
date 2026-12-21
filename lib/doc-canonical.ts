/**
 * Canonical document grouping & bilingual holder/qualifier formatters for `/saved`.
 */
import rawDocumentLabels from "@/data/document-labels.json";
import { translateDocumentName } from "@/lib/document-labels";
import { inferDocumentMeta, type DocumentHolderId } from "@/lib/doc-meta";

export type { DocumentHolderId };

export interface CanonicalDocument {
  key: string;
  baseFamily: string;
  holder: DocumentHolderId;
  qualifiers: string[];
  label_hi: string;
  label_en: string;
}

export interface ConsolidatedDocumentItem extends CanonicalDocument {
  rawVariants: string[];
  schemes: Array<{ id: string; scheme_code?: string; name_hi: string; name_en: string }>;
}

const C = (rawDocumentLabels as unknown as {
  canonical?: { holders?: Record<string, string[]>; qualifiers?: Record<string, string | string[]>; labels?: Record<string, string> };
}).canonical;

export const getHolderLabel = (h: DocumentHolderId, lang: "hi" | "en") =>
  (C?.holders?.[h] || C?.holders?.self || ["आवेदक / स्वयं", "Applicant"])[+(lang !== "hi")];

export const getQualifierLabel = (id: string, lang: "hi" | "en") => {
  const p = C?.qualifiers?.[id];
  return Array.isArray(p) ? p[+(lang !== "hi")] : p || id;
};

export function resolveCanonicalDocument(doc: string): CanonicalDocument {
  const clean = (doc || "").trim();
  const meta = inferDocumentMeta(clean);
  const rep = C?.labels?.[meta.key] || clean;
  return { ...meta, label_hi: translateDocumentName(rep, "hi"), label_en: translateDocumentName(rep, "en") };
}

export function consolidateSavedDocuments(
  entries: Array<{ scheme: { id: string; scheme_code?: string; name: { hi: string; en: string }; documents_required?: string[] } }>
): ConsolidatedDocumentItem[] {
  const byKey = new Map<string, ConsolidatedDocumentItem>();
  for (const { scheme } of entries) {
    if (!scheme?.id || !scheme.documents_required) continue;
    const ref = { id: scheme.id, scheme_code: scheme.scheme_code, name_hi: scheme.name?.hi || scheme.id, name_en: scheme.name?.en || scheme.id };
    for (const rawDoc of scheme.documents_required) {
      const clean = (rawDoc || "").trim();
      if (!clean) continue;
      const canon = resolveCanonicalDocument(clean);
      const ex = byKey.get(canon.key);
      if (ex) {
        if (!ex.rawVariants.includes(clean)) ex.rawVariants.push(clean);
        if (!ex.schemes.some((s) => s.id === scheme.id)) ex.schemes.push(ref);
      } else {
        byKey.set(canon.key, { ...canon, rawVariants: [clean], schemes: [ref] });
      }
    }
  }
  return Array.from(byKey.values());
}
