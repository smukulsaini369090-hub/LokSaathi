# LokSaathi (लोकसाथी) 🇮🇳

**Zero-Guesswork, Anti-Dalal Civic Welfare & Government Scheme Assistant for Bharat — Built at ₹0 Infrastructure Cost.**

[![Live App](https://img.shields.io/badge/Live-lok--saathi.vercel.app-0F766E?style=for-the-badge)](https://lok-saathi.vercel.app)
[![Schemes Indexed](https://img.shields.io/badge/Verified_Index-519_Schemes-1D4ED8?style=for-the-badge)](#jurisdiction--scheme-coverage)
[![Cost](https://img.shields.io/badge/Operating_Cost-%E2%82%B90-15803D?style=for-the-badge)](#architecture--zero-cost-engineering)
[![Security Hardened](https://img.shields.io/badge/Security-CSP_%7C_PII_Scrub_%7C_Red--Teamed-B91C1C?style=for-the-badge)](#security--privacy-architecture)

---

## Why LokSaathi?

Millions of eligible citizens lose welfare benefits or fall prey to middlemen (*dalals*) because government scheme rules are scattered across portals, confused across NCR state borders, or mixed up with discontinued and viral fake schemes.

**LokSaathi** replaces generic LLM guesswork with a **deterministic, bilingual (Hindi + English), offline-first civic assistant**:

- **0% AI Hallucination on Rules:** Statutory eligibility (`Pass / Fail / Missing`), `hard_disqualifier` vs. `fixable_gap` classification, and top alternatives run on a deterministic rules engine over verified structured data.
- **Delhi NCR Jurisdiction Disambiguation:** Prevents cross-border rejection by separating **Delhi (NCT)** (`CFC / e-District`), **Haryana NCR** (`Antyodaya Saral Kendra + PPP`), and **Uttar Pradesh NCR** (`Jan Seva Kendra / e-Sathi + Family ID`).
- **Discontinued & Viral Fake-Scheme Redirect Shield:** Detects outdated or misleading queries (e.g., *"Delhi Ladli Behna Yojana"*, *Ladli 2008 → Lakhpati Bitiya*, *FAME-II → PM E-DRIVE*, *PMVVY vs. Ayushman Vaya Vandana*) and redirects citizens to active official schemes.
- **Anti-Dalal Citizen Shield:** Displays official portal fee (`₹0` / statutory fee), nominal kiosk facilitation norms, expected SLA timelines, official helplines, and a 3-point acknowledgement receipt checklist on every scheme.
- **Bilingual Document Acquisition Guides:** Interactive readiness checklist with step-by-step `"How to Get It?" / "कैसे बनवाएं?"` portals and local center guidance.
- **Client-Side Finger-Blur Privacy Redaction (`/document`):** Citizens can redact sensitive ID numbers on document photos directly in the browser before sharing—zero server upload.
- **Bring Your Own Key (BYOK) + Offline Deterministic Fallback:** Works offline or without a paid key using the built-in deterministic rules engine, while letting citizens optionally supply their own Gemini API key locally in browser `localStorage`.

---

## Jurisdiction & Scheme Coverage

LokSaathi indexes **519 schemes across 12 welfare categories** (including **95 full deep-dive specifications for Delhi NCT**):

| Jurisdiction | Schemes Indexed | Local Facilitation Ecosystem |
| :--- | :---: | :--- |
| **Delhi (NCT)** | **95** (`DL-001` – `DL-095`, Deep-Dive Complete) | Citizen Facilitation Centre (CFC) / e-District Delhi |
| **Haryana** *(incl. Haryana NCR)* | **119** (`HR-001` – `HR-119`) | Antyodaya Saral Kendra + Parivar Pehchan Patra (PPP) |
| **Uttar Pradesh** *(incl. UP NCR)* | **112** (`UP-001` – `UP-112`) | Jan Seva Kendra / e-Sathi + UP Family ID |
| **Punjab** | **90** (`PB-001` – `PB-090`) | Sewa Kendra / Connect Punjab + 1076 Doorstep |
| **Central Government (All India)** | **103** (`IN-001` – `IN-103`) | Common Service Centre (CSC) / myScheme / UMANG |
| **Total** | **519 Schemes** | **12 Categories • 32 Discontinued/Fake Redirect Rules** |

---

## Architecture & Zero-Cost Engineering

- **Framework:** Next.js `16.4.6` (App Router) + React `19.3.0` + TypeScript + Tailwind CSS v4 with native `system-ui` font stacks (zero external font blocking, fast on low-bandwidth mobile connections).
- **Deterministic Core (`lib/`):**
  - `schemes-loader.ts` — Cached, deduplicated index loader for all 519 Central & State schemes.
  - `intake-state-machine.ts` — Multi-turn guided intake with NCR disambiguation.
  - `eligibility-evaluator.ts` & `scheme-matcher.ts` — Rule-based statutory audit and gap remediation.
  - `scheme-redirects.ts` — Discontinued, merged, and viral fake-scheme interception (32 rules).
  - `document-guides.ts` & `anti-dalal.ts` — Bilingual document acquisition steps and transparency metadata.
- **PWA / Offline Support:** Serwist service worker (`app/sw.ts`), `/offline` fallback, `/saved` offline bookmarking via IndexedDB, and 1-tap Home Screen install on Android, iOS, and desktop browsers.

### Directory Tree

See [`llms.txt`](llms.txt) for the structured `llmstxt.org` AI-crawler specification and symbol index.

```text
LokSaathi/
├── app/
│   ├── api/                  # Route handlers: scheme-match, schemes, doc-explain, voice-process, verify-key, health
│   ├── schemes/[id]/         # Dynamic scheme eligibility detail pages & OpenGraph images
│   ├── document/             # 100% client-side Canvas finger-blur PII redaction tool
│   ├── offline/ & saved/     # Offline PWA fallback & IndexedDB saved schemes views
│   ├── privacy/, terms/, help/ # DPDP privacy controls, terms & citizen help pages
│   ├── sw.ts                 # Serwist offline service worker source
│   └── page.tsx & layout.tsx # Root landing page, layout & i18n shell
├── components/               # UI components (AntiDalalShield, EligibilityChecker, VoiceInterview, DocumentScanner, ApiKeyModal)
├── data/schemes/             # Verified JSON datasets: central (103) + delhi (95), haryana (119), up (112), punjab (90)
├── hooks/                    # Client hooks: usePwaInstall, useSpeechSynthesis, useVoiceRecorder
├── i18n/ & messages/         # next-intl bilingual Hindi/English routing & message catalogs
├── lib/                      # Deterministic engine (eligibility-evaluator, scheme-matcher, intake-state-machine, scheme-redirects, security, anti-dalal)
├── scripts/                  # Scheme URL integrity verification (check-scheme-links.ts) & icon generator
├── tests/                    # 28 Vitest suites (139 tests) + Playwright end-to-end specs
├── next.config.ts            # Serwist webpack integration & locked CSP/HSTS/XFO HTTP headers
├── Dockerfile & docker-compose.yml # Node 22 Alpine multi-stage production container
├── .env.local.example        # Safe optional environment variable template (never commit .env.local)
├── llms.txt                  # llmstxt.org AI specification and TypeScript symbol index
└── package.json              # Node >=22.0.0 scripts (dev, build --webpack, test, lint)
```

---

## Security & Privacy Architecture

- **Zero PII Server Storage:** LokSaathi never asks for or stores Aadhaar, PAN, or bank account numbers on any backend.
- **Hardened HTTP Headers (`next.config.ts`):** Strict Content-Security-Policy (CSP), HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and strict `Referrer-Policy`.
- **Input & Prompt Defense (`lib/security.ts` & `tests/security/`):** Prompt-injection filtering, homoglyph normalization, PII log scrubbing, and automated Vitest security & prompt red-team tests.

---

## Prerequisites & OS Setup Guide

### Prerequisites
- **Node.js `22+`** (required by `package.json` `engines.node >= 22.0.0`, CI, and `Dockerfile`) + `npm`
- **Docker (optional):** Docker Engine + Compose for containerized production runs
- **API Keys:** **None required** for core scheme search, deterministic eligibility audits, 32 fake-scheme redirects, or client-side PII blur. Optional **Gemini API key** (via `.env.local` or browser BYOK modal) enables server/client AI document & voice explanations.

### Windows (PowerShell)
```powershell
git clone https://github.com/smukulsaini369090-hub/LokSaathi.git
cd LokSaathi

# Install dependencies cleanly with React 19 peer alignment
npm ci --legacy-peer-deps

# Optional: Copy env template for server-side Gemini Vision/Voice features
Copy-Item .env.local.example .env.local

# Start development server
npm run dev
```

### Linux / macOS (Bash / Zsh)
```bash
git clone https://github.com/smukulsaini369090-hub/LokSaathi.git
cd LokSaathi

npm ci --legacy-peer-deps
cp .env.local.example .env.local   # Optional: edit GEMINI_API_KEY
npm run dev
```
Open **[http://localhost:3000](http://localhost:3000)** in your browser.

---

## Configuration, Docker & Mobile PWA

- **Environment Variables (`.env.local` — optional, never commit secrets):**
  - `GEMINI_API_KEY`: Optional server-side key for `/api/doc-explain` and `/api/voice-process` (users can alternatively enter their own BYOK key inside the browser `ApiKeyModal`).
  - `GEMINI_MODEL`: Optional Gemini model override (defaults cleanly if unset).
  - `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN`: Optional Upstash Redis distributed rate limiting (`lib/rate-limit.ts` falls back automatically to in-memory limiting locally).
- **Self-Host with Docker:**
  ```bash
  docker compose up -d --build
  ```
- **Mobile Installation (PWA):**
  - **Android (Chrome / Brave / Edge):** Open browser menu (`⋮`) → **Install app** / **Add to Home Screen**.
  - **iPhone / iPad (Safari):** Tap **Share** (`⎋`) → **Add to Home Screen** (`+`).
  - **Desktop (Chrome / Edge):** Click the install icon in the address bar (`⊕`).

---

## Testing & Verification

LokSaathi is verified by a **139-test automated suite across 28 test files** (including 519-scheme schema validation, redirect tests, multi-turn intake state-machine integration tests, and security red-team tests):

```bash
# Run TypeScript type verification
npx tsc --noEmit

# Run Biome lint & formatting check
npm run lint

# Run all 139 unit, integration & security tests
npm test

# Build production bundle (uses --webpack for @serwist/next service worker compilation)
npm run build
```

---

## Troubleshooting

- **Service worker (`sw.js`) not registering during `npm run dev`:** Expected by design — `next.config.ts` disables Serwist generation in `development` to avoid stale dev caching. Run `npm run build` followed by `npm start` to test full offline PWA caching.
- **Direct `next build` fails without `--webpack`:** Always run `npm run build` (which executes `next build --webpack`) so `@serwist/next` compiles `app/sw.ts` cleanly.
- **npm peer dependency warning on install:** Use `npm ci --legacy-peer-deps` (matching `Dockerfile` and GitHub CI) for clean deterministic installation.
- **API routes return missing-key prompt in Voice/Doc Explain:** Configure `GEMINI_API_KEY` in `.env.local` or paste a key inside the UI **API Key** settings modal (`ApiKeyModal`); deterministic eligibility checking works with zero API keys.
