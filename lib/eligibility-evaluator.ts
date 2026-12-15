/**
 * 100% Deterministic Specific-Scheme Eligibility Evaluator (Full Server & Detail Page Wrapper).
 * Wraps `evaluateSchemeEligibilityCore` from `lib/eligibility-core.ts` and enriches
 * `documentReadiness` with step-by-step document acquisition guides (`lib/document-guides.ts`)
 * for `/schemes/[id]` and `/api/scheme-match`.
 */

import type { Scheme } from "@/lib/scheme-types";
import type { UserProfile } from "@/lib/scheme-matcher";
import { getDocumentGuide, type DocumentAcquisitionGuide } from "@/lib/document-guides";
import {
  evaluateSchemeEligibilityCore,
  selectCandidateAlternatives,
  detectTargetScheme,
  stripVerificationTags,
  type CriterionGapType,
  type EvaluatedCriterion,
  type CoreEligibilityAuditResult,
} from "@/lib/eligibility-core";

export {
  selectCandidateAlternatives,
  detectTargetScheme,
  stripVerificationTags,
  type CriterionGapType,
  type EvaluatedCriterion,
  type CoreEligibilityAuditResult,
};

export interface DocumentReadinessItem {
  documentName: string;
  guide: DocumentAcquisitionGuide;
}

export interface EligibilityAuditResult extends CoreEligibilityAuditResult {
  documentReadiness: DocumentReadinessItem[];
}

export function evaluateSchemeEligibility(
  profile: Partial<UserProfile> | null | undefined,
  scheme: Scheme,
  allSchemes: Scheme[] = []
): EligibilityAuditResult {
  const safeProfile: Partial<UserProfile> = profile && typeof profile === "object" ? profile : {};
  const core = evaluateSchemeEligibilityCore(safeProfile, scheme, allSchemes);

  const documentReadiness: DocumentReadinessItem[] = (scheme.documents_required || []).map((doc) => ({
    documentName: doc,
    guide: getDocumentGuide(doc, safeProfile.state || scheme.state),
  }));

  return {
    ...core,
    documentReadiness,
  };
}
