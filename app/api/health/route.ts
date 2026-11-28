import { NextResponse } from "next/server";
import { getConfiguredZeroCardStatus } from "@/lib/ai-providers";

export async function GET() {
  const rawKey = (process.env.GEMINI_API_KEY || "").replace(/^["']|["']$/g, "").trim();
  const hasKey = !!rawKey && rawKey !== "dummy-key-for-test" && rawKey.startsWith("AIzaSy");
  const zeroCard = getConfiguredZeroCardStatus();

  const anyReady = zeroCard.cloudflare || zeroCard.groq || hasKey;

  return NextResponse.json({
    status: anyReady ? "healthy" : "degraded",
    probe_mode: "static",
    providers: {
      cloudflare: zeroCard.cloudflare,
      groq: zeroCard.groq,
      gemini: hasKey,
      deterministic_fallback: true,
    },
    gemini: {
      has_key: hasKey,
      status: hasKey ? "configured" : "missing_api_key",
    },
    timestamp: new Date().toISOString(),
  });
}
