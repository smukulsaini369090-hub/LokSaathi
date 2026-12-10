---
trigger: always_on
description: "LokSaathi repo-specific rules merged from ARCHITECTURE.md and archived SDD ledger: ₹0 runtime cap, DPDP Act 2023 privacy, deterministic eligibility authority, and webpack Serwist build."
---

# LokSaathi Project Guardrails

1. **Zero-Hallucination Eligibility Authority:** AI parses citizen language/documents only. `lib/scheme-matcher.ts` and `lib/eligibility-evaluator.ts` remain the sole deterministic eligibility authority over the `519` curated schemes in `data/schemes/`.
2. **DPDP Act 2023 & Secret Isolation:** Never store citizen Aadhaar, PAN, bank account numbers, or raw document images server-side. Scrub PII via `scrubCitizenPII()` before outbound LLM calls and preserve strict BYOK isolation (`isValidByokGeminiKeyFormat` never falls back to server keys).
3. **₹0 Infrastructure & Official SDK:** Use `@google/genai` (never `@google/generative-ai`) with `CLOUDFLARE -> GROQ -> GEMINI -> deterministic` fallback. Keep `next build --webpack` so `@serwist/next` emits `public/sw.js` cleanly, and preserve the `🔊 सुनें` (`lib/tts.ts`) readout control.
