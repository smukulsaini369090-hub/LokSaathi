# LokSaathi — System Architecture (v1.0)

> **₹0 Infrastructure · Bilingual (`hi` / `en`) · Offline-First PWA · Deterministic Statutory Engine**

## 1. Product Purpose & Core Principles

**LokSaathi ("People's Helper")** is a privacy-first Progressive Web App for Indian citizens (especially elderly, rural, and first-time smartphone users) to discover government welfare eligibility, perform criterion-by-criterion Deep Verification against scheme rules, understand official notices/forms cleanly, and avoid middleman (`dalal`) fraud.

- **Zero-Hallucination Statutory Authority:** LLMs only parse citizen natural language and summarize document photos. Eligibility rules, exclusions, financial amounts, and official URLs come strictly from curated JSON datasets (`data/schemes/`) and deterministic rule engines (`lib/scheme-matcher.ts`, `lib/eligibility-core.ts`, `lib/scheme-verifier.ts`).
- **₹0 Operational Ceiling:** No SQL database, no paid analytics, no user accounts/login, and optional BYOK + zero-card free-tier AI fallback cascade.
- **DPDP Act 2023 Isolation:** Zero server storage of Aadhaar, PAN, Voter ID, bank account numbers, or raw document photos. Client-side Canvas pixel masking + server `scrubCitizenPII()` + 1-tap `eraseAllLocalUserData()`.

---

## 2. Tech Stack

| Layer | Technology | Role |
|---|---|---|
| **Framework** | Next.js `16.4.6` (`App Router`, TypeScript `^5`) | SSR, Route Handlers, RSC + `next build --webpack` lock for Serwist |
| **UI & Icons** | React `19.3.0`, Tailwind CSS v4, Lucide Icons | Accessible `min-h-[44px/48px]` high-contrast bilingual UI |
| **Localization** | `components/LanguageContext.tsx`, `lib/i18n.ts`, `lib/legal-content.ts` | Client-instant Hindi (`hi`) / English (`en`) switching |
| **AI SDK & Cascade** | `@google/genai` (`^3.9.0`), Cloudflare Workers AI, Groq Free Plan | `Cloudflare -> Groq -> Gemini (gemini-3.5-flash-lite) -> Deterministic` |
| **Voice I/O** | `SpeechRecognition` + `16 kHz` WAV recorder (`useVoiceRecorder`), `Whisper` + Gemini ASR (`/api/voice-transcribe`), `speechSynthesis` (`lib/tts.ts`) | Dual browser + server ASR and Hindi/English audio readout (`सुनें`) |
| **Search & Offline** | `@orama/orama`, `idb`, `@serwist/next` (`app/sw.ts`) | Partitioned client packs, offline bookmarking (`loksaathi-db`), CacheStorage |
| **Cache & Rate Limit** | Optional Upstash Redis (`@upstash/redis`, `@upstash/ratelimit`) + bounded in-memory sliding window fallback | IP quotas (`60/hr` default, `240/hr` validated BYOK) & 24h doc cache |
| **Validation & QA** | Zod v4, Vitest, Testing Library, Playwright, Biome (`npm run lint`) | Unit/integration, security/red-team, link hygiene, dual-viewport E2E |

---

## 3. Data & Partitioned Pack Architecture

```text
Source Truth: data/schemes/ (519 verified schemes across 5 jurisdictions)
  ├── central/        (103 schemes: IN-001..)
  ├── state/delhi/    ( 95 schemes: DL-001..)
  ├── state/haryana/  (119 schemes: HR-001..)
  ├── state/up/       (112 schemes: UP-001..)
  └── state/punjab/   ( 90 schemes: PB-001..)

Canonical Registries: data/*.json
  ├── jurisdictions.json      # Jurisdictions, Delhi-NCR disambiguation rules, Anti-Dalal defaults
  ├── document-labels.json    # Lightweight Hindi/English document label dictionaries
  ├── domain-allowlist.json   # Verified .gov.in / .nic.in / civic host allowlist
  ├── catalog-meta.json       # Auto-generated total & per-jurisdiction scheme counts
  └── releases.json           # Curated bilingual in-app release notes

Compiled Outputs (scripts/build-scheme-packs.mjs):
  ├── data/packs/*.json       # Server-only index + per-jurisdiction packs (traced via next.config.ts)
  └── public/packs/*.<h8>.json # Hashed slim client packs + lookup-slugs.<h8>.json + manifest.json
```

- **Server Bundle Discipline:** Server routes load targeted packs via `lib/schemes-loader.ts` (`findSchemeFast`, `loadSchemeDetailBundle`, `loadSchemesForCitizenState`) so Vercel Serverless Lambdas avoid recursive 519-file directory scans.
- **Client 2G Payload Discipline:** `/schemes` loads `central` + the citizen's selected state pack (`lib/client-packs.ts`) rather than downloading all 519 schemes on boot. Heavy acquisition prose (`lib/document-guides.ts`) and AI clients (`lib/gemini.ts`) stay isolated from catalog bundles.

---

## 4. Intelligence, Deep Verification & Fallback Flow

1. **Voice & Chat Assistant (`components/VoiceInterview.tsx` -> `POST /api/voice-process`):**
   - `VOICE_REQUEST_TIMEOUT_MS = 4500` ms `AbortController` guarantees every turn completes deterministically offline or over stalled 2G via `runIntakeStateMachine()` on loaded client packs.
   - **Audio-to-Text (`POST /api/voice-transcribe`):** Refines SpeechRecognition drafts using `16 kHz` WAV clips through `Groq whisper-large-v3-turbo -> Cloudflare Whisper -> Gemini Multimodal` with domain vocabulary normalization.
   - **Universal App & Scheme Q&A (`lib/chatbot-qa.ts`):** Answers any app question or factual scheme query in crisp bullet points (`• ...`). If a citizen asks about an unlisted scheme outside the 519-scheme database and 31 `SCHEME_REDIRECTS`, LokSaathi renders a verified `myscheme.gov.in` guidance fallback card with 2–3 closest catalog alternatives (zero hallucinated eligibility rules).
   - **Deep Scheme Verification (`?verify=<id>`, `lib/scheme-verifier.ts`):** Audits criterion-by-criterion rules, residency, income/govt-employee/taxpayer exclusions, and document readiness (`VERIFIED_ELIGIBLE`, `FIXABLE_GAP`, `BLOCKED_DISQUALIFIED` with `"Gadbad"` diagnosis and alternative scheme recovery).
   - **Adaptive Discovery (`lib/adaptive-questioner.ts`):** Ranks candidate schemes into 3 live-synced tiers (`Ready to Verify`, `Needs Deep Check`, `Not Eligible`) via `lib/citizen-profile-store.ts`.

---

## 5. Privacy, Security & Freshness Safeguards

- **HTTP Headers (`next.config.ts` & `vercel.json`):** Strict CSP (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `worker-src 'self'`), HSTS, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(self), microphone=(self), geolocation=(self)`. Private `/api/*` endpoints enforce `Cache-Control: no-store, private, max-age=0`; read-only `/api/schemes` aligns explicitly for Service Worker offline hydration.
- **Input/Output Firewall (`lib/security.ts`):** Same-origin POST enforcement (`Sec-Fetch-Site` + `Origin`), Devanagari-aware `scrubCitizenPII()` (masking Aadhaar, PAN, IFSC, Voter ID, ABHA, UPI, emails, mobiles while preserving `1930` and `1800`/`1860` civic helplines), homoglyph/Base64 prompt-injection detection, and unverified/scam URL filtering.
- **BYOK Isolation:** Custom Google AI Studio keys (`AIzaSy...`) run in a dedicated `240/hr` limiter bucket (`lib/byok-rate-limit.ts`) and strictly never fall back to server free-tier quotas.
- **Weekly Freshness Audit (`scripts/check-scheme-links.mjs` & `.github/workflows/scheme-freshness.yml`):** Hop-by-hop manual redirect follower validating DNS resolution and CIDR IP ranges before/after every hop (blocking loopback/private/link-local `169.254.0.0/16` SSRF and off-gov redirects), updating a single `github-actions[bot]` issue.
