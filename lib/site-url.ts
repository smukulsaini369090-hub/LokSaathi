export const DEFAULT_SITE_URL = "https://lok-saathi.vercel.app";

/**
 * Resolves the normalized base origin URL from `NEXT_PUBLIC_SITE_URL`
 * with a safe default and no trailing slash.
 */
export function getSiteUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_SITE_URL || "").trim();
  if (!raw) return DEFAULT_SITE_URL;

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return DEFAULT_SITE_URL;
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return DEFAULT_SITE_URL;
  }
}
