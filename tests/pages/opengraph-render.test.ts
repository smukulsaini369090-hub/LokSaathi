// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import RenderOgImage from "@/app/schemes/[id]/opengraph-image";
import { getBundledDevanagariFonts, prepareOgCardCopy } from "@/lib/og-card";

describe("OpenGraph Devanagari PNG Rendering (Node runtime)", () => {
  it("loads bundled local Noto Sans Devanagari fonts without external font requests", () => {
    const ogSrc = readFileSync(join(process.cwd(), "app/schemes/[id]/opengraph-image.tsx"), "utf-8");
    const ogLibSrc = readFileSync(join(process.cwd(), "lib/og-card.ts"), "utf-8");
    expect(`${ogSrc}\n${ogLibSrc}`).toContain("NotoSansDevanagari");
    expect(ogSrc).not.toContain("https://fonts.googleapis.com");
    expect(ogSrc).not.toContain("https://fonts.gstatic.com");

    const fonts = getBundledDevanagariFonts();
    expect(fonts.length).toBeGreaterThanOrEqual(2);
    expect(fonts.some((f) => f.weight === 400)).toBe(true);
    expect(fonts.some((f) => f.weight === 700)).toBe(true);
  });

  it("renders 1200x630 Devanagari + English WhatsApp OpenGraph PNG cards cleanly for active and redirect slugs", async () => {
    const dlCopy = prepareOgCardCopy("DL-001", true);
    expect(dlCopy.titlePrimary).toMatch(/[\u0900-\u097F]/);
    expect(dlCopy.titleSecondary).toMatch(/[A-Za-z]/);

    for (const slug of ["DL-001", "IN-001", "delhi-ladli-scheme"]) {
      const resp = await RenderOgImage({ params: Promise.resolve({ id: slug }) });
      expect(resp.status).toBe(200);
      expect(resp.headers.get("content-type")).toContain("image/png");
      const pngBuf = Buffer.from(await resp.arrayBuffer());
      expect(pngBuf.length).toBeGreaterThan(5000);
      expect(pngBuf.subarray(1, 4).toString("ascii")).toBe("PNG");
      expect(pngBuf.readUInt32BE(16)).toBe(1200);
      expect(pngBuf.readUInt32BE(20)).toBe(630);
    }

    const fallbackCopy = prepareOgCardCopy("DL-001", false);
    expect(fallbackCopy.titlePrimary).not.toMatch(/[\u0900-\u097F]/);
    expect(fallbackCopy.titlePrimary.length).toBeGreaterThan(3);
  });
});
