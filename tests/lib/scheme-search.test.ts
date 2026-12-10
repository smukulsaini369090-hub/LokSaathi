import { describe, it, expect } from "vitest";
import { loadAllSchemes } from "@/lib/schemes-loader";
import { searchSchemesCatalog } from "@/lib/scheme-search";

describe("Offline Orama Bilingual & Typo-Tolerant Catalog Search (lib/scheme-search.ts)", () => {
  const allSchemes = loadAllSchemes();

  it("matches exact scheme codes (DL-001, IN-001) at top rank", () => {
    const res1 = searchSchemesCatalog(allSchemes, "IN-001");
    expect(res1.length).toBeGreaterThan(0);
    expect(res1[0].scheme_code).toBe("IN-001");

    const res2 = searchSchemesCatalog(allSchemes, "DL-001");
    expect(res2.length).toBeGreaterThan(0);
    expect(res2[0].scheme_code).toBe("DL-001");
  });

  it("handles Hinglish & English typos offline via Orama tolerance + bilingual aliases", () => {
    const kisanTypo = searchSchemesCatalog(allSchemes, "kishan");
    expect(kisanTypo.some((s) => s.id === "pm-kisan")).toBe(true);

    const pensionTypo = searchSchemesCatalog(allSchemes, "penshon");
    expect(pensionTypo.length).toBeGreaterThan(0);
    expect(
      pensionTypo.some((s) =>
        `${s.name.en} ${s.category || ""}`.toLowerCase().includes("pension")
      )
    ).toBe(true);

    const scholarTypo = searchSchemesCatalog(allSchemes, "scolarship");
    expect(scholarTypo.length).toBeGreaterThan(0);
  });

  it("matches Hindi Devanagari queries cleanly across all 519 schemes", () => {
    const hiKisan = searchSchemesCatalog(allSchemes, "किसान");
    expect(hiKisan.some((s) => s.id === "pm-kisan")).toBe(true);

    const hiRation = searchSchemesCatalog(allSchemes, "राशन");
    expect(hiRation.length).toBeGreaterThan(0);
  });

  it("enforces state and category filters strictly alongside Orama queries", () => {
    const delhiOnly = searchSchemesCatalog(allSchemes, "pension", "delhi", "all");
    expect(delhiOnly.length).toBeGreaterThan(0);
    expect(delhiOnly.every((s) => s.state === "delhi")).toBe(true);

    const centralOnly = searchSchemesCatalog(allSchemes, "kishan", "central", "all");
    expect(centralOnly.length).toBeGreaterThan(0);
    expect(centralOnly.every((s) => !s.state)).toBe(true);
  });
});
