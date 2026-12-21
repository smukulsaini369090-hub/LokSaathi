import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { describe, it, expect } from "vitest";
import {
  DOCUMENT_TRANSLATIONS_EN,
  translateDocumentName,
} from "@/lib/document-labels";
import {
  resolveCanonicalDocument,
  consolidateSavedDocuments,
} from "@/lib/doc-canonical";
import { inferDocumentMeta } from "@/lib/doc-meta";
import {
  DOCUMENT_TRANSLATIONS_EN as GUIDE_TRANSLATIONS_EN,
  translateDocumentName as guideTranslateDocumentName,
} from "@/lib/document-guides";

describe("Lightweight Document Labels Module (lib/document-labels.ts)", () => {
  it("translates Hindi and English document names identically to lib/document-guides re-exports", () => {
    const samples = [
      "आधार कार्ड",
      "आय प्रमाण पत्र",
      "भूमि के दस्तावेज (खतौनी/जमाबंदी)",
      "Aadhaar Card",
      "Income Certificate",
      "बैंक खाता पासबुक",
    ];

    for (const s of samples) {
      expect(translateDocumentName(s, "hi")).toBe(guideTranslateDocumentName(s, "hi"));
      expect(translateDocumentName(s, "en")).toBe(guideTranslateDocumentName(s, "en"));
    }
    expect(translateDocumentName("आधार कार्ड", "en")).toBe("Aadhaar Card");
    expect(DOCUMENT_TRANSLATIONS_EN).toEqual(GUIDE_TRANSLATIONS_EN);
  });

  it("preserves distinct family holders and legal qualifiers when resolving canonical document groups", () => {
    const selfHi = resolveCanonicalDocument("आधार कार्ड");
    const selfEn = resolveCanonicalDocument("Aadhaar Card");
    const selfShort = resolveCanonicalDocument("Aadhaar");
    expect(selfHi.key).toBe(selfEn.key);
    expect(selfEn.key).toBe(selfShort.key);
    expect(selfHi.holder).toBe("self");

    const parents = resolveCanonicalDocument("माता-पिता / अभिभावक का आधार कार्ड");
    const parentsDelhi = resolveCanonicalDocument("Parents' Aadhaar & Delhi Residence/Domicile");
    const bothSpouses = resolveCanonicalDocument("Both Spouses' Aadhaar & Delhi Domicile");
    const bride = resolveCanonicalDocument("दुल्हन का आधार कार्ड");
    const childAndParents = resolveCanonicalDocument("बच्ची और माता-पिता का आधार कार्ड");

    expect(new Set([selfHi.key, parents.key, parentsDelhi.key, bothSpouses.key, bride.key, childAndParents.key]).size).toBe(6);
    expect(parents.holder).toBe("parents");
    expect(bothSpouses.holder).toBe("both_spouses");
    expect(bothSpouses.qualifiers).toContain("delhi_domicile");
    expect(bride.holder).toBe("bride");
    expect(childAndParents.holder).toBe("parents_child");

    const plainBank = resolveCanonicalDocument("बैंक खाता पासबुक");
    const npciBankHi = resolveCanonicalDocument("बैंक पासबुक (आधार एनपीसीआई लिंक)");
    const npciBankEn = resolveCanonicalDocument("Aadhaar-seeded Bank Passbook");
    expect(npciBankHi.key).toBe(npciBankEn.key);
    expect(npciBankHi.key).not.toBe(plainBank.key);
    expect(npciBankHi.qualifiers).toContain("npci_dbt");

    const genericDomicile = resolveCanonicalDocument("निवास प्रमाण पत्र");
    const fiveYrDelhi = resolveCanonicalDocument("5-Year Delhi Residence Proof");
    expect(fiveYrDelhi.key).not.toBe(genericDomicile.key);
    expect(fiveYrDelhi.qualifiers).toContain("residency_5yr");
  });

  it("audits all 295 unique documents across 519 curated schemes without missing holder/qualifier separation", () => {
    function walk(dir: string): string[] {
      let out: string[] = [];
      for (const e of readdirSync(dir)) {
        const p = join(dir, e);
        if (statSync(p).isDirectory()) out = out.concat(walk(p));
        else if (e.endsWith(".json")) out.push(p);
      }
      return out;
    }

    const docs = new Set<string>();
    for (const f of walk(join(process.cwd(), "data/schemes"))) {
      const raw = JSON.parse(readFileSync(f, "utf-8"));
      const items = Array.isArray(raw) ? raw : Array.isArray(raw.schemes) ? raw.schemes : [raw];
      for (const s of items) {
        if (!s?.id) continue;
        for (const d of s.documents_required || []) {
          docs.add(String(d).trim());
        }
      }
    }

    expect(docs.size).toBeGreaterThanOrEqual(290);
    for (const d of docs) {
      const res = resolveCanonicalDocument(d);
      const meta = inferDocumentMeta(d);
      expect(res.key).toBeTruthy();
      expect(res.label_hi).toBeTruthy();
      expect(res.label_en).toBeTruthy();
      // Keep zero-JSON inferDocumentMeta 100% aligned with canonical labels dictionary on holder & qualifiers!
      expect(meta.holder).toBe(res.holder);
      expect([...meta.qualifiers].sort()).toEqual([...res.qualifiers].sort());
      expect(meta.key).toBe(res.key);
      if (/both spouses|पति-पत्नी दोनों/i.test(d)) expect(res.holder).toBe("both_spouses");
      if (/parents?'|माता-पिता|माता\/पिता/i.test(d) && !/बच्ची|पुत्री/i.test(d)) {
        expect(["parents", "parents_child"]).toContain(res.holder);
      }
    }

    const consolidated = consolidateSavedDocuments([
      { scheme: { id: "s1", scheme_code: "DL-001", name: { hi: "योजना 1", en: "S1" }, documents_required: ["Aadhaar", "बैंक पासबुक (आधार एनपीसीआई लिंक)"] } as any },
      { scheme: { id: "s2", scheme_code: "UP-001", name: { hi: "योजना 2", en: "S2" }, documents_required: ["आधार कार्ड", "माता-पिता / अभिभावक का आधार कार्ड", "Bank Account"] } as any },
    ]);
    // 4 distinct items: aadhaar_self (merged S1+S2), bank_npci_dbt (S1), aadhaar_parents (S2), bank_self (S2)
    expect(consolidated).toHaveLength(4);
    expect(consolidated[0].schemes).toHaveLength(2);
  });

  it("stays free of heavy step-by-step guide registries and is used by SchemeCard", () => {
    const labelsSrc = readFileSync(join(process.cwd(), "lib/document-labels.ts"), "utf-8");
    expect(labelsSrc).not.toContain("INCOME_GUIDES");
    expect(labelsSrc).not.toContain("getDocumentGuide");
    expect(labelsSrc.length).toBeLessThan(35_000);

    const schemeCardSrc = readFileSync(join(process.cwd(), "components/SchemeCard.tsx"), "utf-8");
    expect(schemeCardSrc).toContain("@/lib/document-labels");
    expect(schemeCardSrc).not.toContain("@/lib/document-guides");
  });
});
