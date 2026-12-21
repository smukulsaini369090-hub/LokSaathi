import { formatStatesList, TOTAL_SCHEMES } from "@/lib/catalog-meta";
import { translateDocumentName } from "@/lib/document-labels";
import { detectTargetScheme, stripVerificationTags } from "@/lib/eligibility-core";
import { detectStateFromText, getJurisdictionDisplayName } from "@/lib/jurisdictions";
import { matchSchemes, type UserProfile } from "@/lib/scheme-matcher";
import { detectSchemeRedirect, type SchemeRedirectEntry } from "@/lib/scheme-redirects";
import type { Scheme } from "@/lib/scheme-types";
import { ensureSafeHttpUrl } from "@/lib/anti-dalal";
import { sanitizePlainTextOutput, scrubCitizenPII } from "@/lib/security";

export type ChatbotQuestionIntent = "app_qa" | "scheme_qa" | "eligibility_check" | "intake";

export interface UnlistedSchemeAlternative {
  id: string;
  scheme_code?: string;
  jurisdiction?: string;
  state?: string;
  name: { hi: string; en: string };
  benefit: { summary_hi: string; summary_en: string };
}

export interface UnlistedSchemeInfo {
  queriedName: string;
  officialPortalUrl: string;
  categoryTopicHint?: string;
  alternatives: UnlistedSchemeAlternative[];
}

export type AppQaTopic =
  | "about_free"
  | "privacy_dpdp"
  | "document_scanner"
  | "offline_pwa"
  | "voice_tts"
  | "deep_verify_catalog"
  | "anti_dalal_scam"
  | "api_key_help"
  | "csc_help"
  | "off_topic";

export interface ChatbotQaAnswer {
  intent: "app_qa" | "scheme_qa";
  topic?: AppQaTopic;
  answer: string;
  chips: string[];
  targetScheme: Scheme | null;
  schemeRedirect: SchemeRedirectEntry | null;
  unlistedScheme?: UnlistedSchemeInfo | null;
}

const QUESTION_CUE_RE =
  /[?？]|\b(?:what|how|where|when|which|why|who|does|is|are|can|could|tell|explain|list|guide|help|steps|benefits?|documents?|docs?|process|portal|helpline|cost|price|fee|fees|charges?|safe|safety|privacy|store|stored|saved?|delete|erase|work|works|available|rules?|criteria|details?|info|information|summary|ke\s*baare\s*mein)\b|क्या|कैसे|कहाँ|कहां|कब|कितना|कितने|कितनी|कौन|क्यों|बताओ|बताएं|बताइए|समझाओ|समझाइए|फ्री|मुफ़्त|मुफ्त|शुल्क|पैसे|पैसा|दस्तावेज़|कागज़|कागज|प्राइवेसी|सुरक्षित|सेव|हटाएं|डिलीट|मिलेगा|मिलते|मिलती|लगते|लगता|लिस्ट|सूची|योजनाएं|जानकारी|शर्तें|नियम|प्रक्रिया|के\s*बारे\s*में/i;

const PERSONAL_ELIGIBILITY_RE =
  /\b(?:am\s+i\s+eligible|check\s+my\s+eligibility|i\s+eligible|qualify\s+for|kya\s+(?:main|mai|ham|hum)\b.*\b(?:eligible|patra|yogya))\b|क्या\s+(?:मैं|हम).*(?:पात्र|eligible|योग्य)|मैं\s+पात्र\s+हूँ|मुझे\s+मिलेगी\s+क्या/i;

const PERSONAL_SELF_PROFILE_RE =
  /(?:\b(?:i\s+am|i'm|my\s+age|my\s+income|my\s+state)\b|मेरी\s*(?:उम्र|आयु|आय|कमाई)|मैं\s+\d{1,3}\s*(?:साल|वर्ष|saal|yrs?)|मैं\s+(?:किसान|छात्र|मज़दूर|महिला|वरिष्ठ)\s+(?:हूँ|हूं))/i;

const FILLER_PREFIX_RE =
  /^(?:नमस्ते[!।,\s]*|बिल्कुल[!।,\s]*|ज़रूर[!।,\s]*|जी हाँ[!।,\s]*|हामारा उत्तर[:\s]*|यहाँ जानकारी है[:\s]*|hello[!.,\s]*|namaste[!.,\s]*|sure[!.,\s]*|of course[!.,\s]*|certainly[!.,\s]*|great question[!.,\s]*|here (?:are|is)[^:\n]*[:\s]*)/i;

/**
 * Formats any response array or raw multiline LLM reply into clean bullet lines (`• ...`)
 * with zero greeting filler or redundant prose.
 */
export function formatBulletResponse(input: string | string[], maxBullets = 6): string {
  const rawLines = Array.isArray(input)
    ? input
    : String(input || "")
        .split(/\r?\n+/)
        .flatMap((line) => {
          const trimmed = line.trim();
          if (!trimmed) return [];
          // Keep bulleted lines intact; split run-on prose sentences gently only when unbulleted
          if (/^(?:[•\-\*]|\d+[.)])\s+/.test(trimmed)) return [trimmed];
          return trimmed
            .split(/(?<=[।.!?])\s+(?=[A-Z\u0900-\u097F])/u)
            .map((s) => s.trim())
            .filter(Boolean);
        });

  const bullets: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawLines) {
    let clean = scrubCitizenPII(String(raw || ""))
      .replace(/^(?:[•\-\*]|\d+[.)])\s+/, "")
      .replace(FILLER_PREFIX_RE, "")
      .replace(/\s+/g, " ")
      .trim();

    if (!clean || clean.length < 3) continue;
    // Skip empty transitional filler lines
    if (/^(?:जानिए|यहाँ देखें|नीचे देखें|here are the details)[:.]?$/i.test(clean)) continue;

    const dedupeKey = clean.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    bullets.push(`• ${clean}`);
    if (bullets.length >= maxBullets) break;
  }

  return bullets.join("\n");
}

function normalizeQuestionText(text: string): string {
  return (text || "").replace(/\s+/g, " ").trim();
}

export function detectAppQuestionTopic(text: string): AppQaTopic | null {
  const raw = normalizeQuestionText(text);
  if (!raw) return null;
  const lower = raw.toLowerCase();

  // Privacy / DPDP / Aadhaar / Delete local data
  if (
    /(?:privacy|dpdp|server\s*pe|store|stored|aadhaa?r\s*(?:save|safe|store|leak)|data\s*(?:safe|delete|erase|wipe|clear|hata|mita)|(?:delete|erase|wipe|hata|mita).*\b(?:data|history|profile)\b|प्राइवेसी|निजता|डेटा\s*(?:सेव|सुरक्षित|मिटा|हटा|डिलीट)|सर्वर|आधार\s*(?:सेव|कार्ड\s*सेव|स्टोर))/i.test(
      lower
    )
  ) {
    return "privacy_dpdp";
  }

  // Document scanner / Form guide / Photo upload / Redaction mask
  if (
    /(?:document\s*scanner|\bscanner\b|scan\s*doc|kagaz\s*scan|form\s*guide|form\s*kaise\s*bhar|redact|mask|blur|दस्तावेज़\s*स्कैन|स्कैनर|फोटो\s*(?:अपलोड|स्कैन|खींच)|फॉर्म\s*(?:गाइड|कैसे\s*भर)|नोटिस\s*समझ|काला\s*मास्क|हाइड)/i.test(
      lower
    )
  ) {
    return "document_scanner";
  }

  // Offline app mode / Saved Bookmarks / PWA Install (exclude "apply offline" scheme procedure questions)
  if (
    !/(?:apply\s+offline|offline\s+apply|ऑफ़लाइन\s*(?:आवेदन|फॉर्म|जमा)|ऑफलाइन\s*(?:आवेदन|फॉर्म|जमा))/i.test(lower) &&
    /(?:\boffline\b|bina\s*net|no\s*internet|airplane\s*mode|bookmark|saved?\s*(?:schemes?|kahan)|save\s*ki\s*hui|pwa|install\s*app|home\s*screen|ऑफ़लाइन|ऑफलाइन|बिना\s*इंटरनेट|सेव\s*कैसे|सहेजी\s*गई|बुकमार्क|ऐप\s*इंस्टॉल)/i.test(
      lower
    )
  ) {
    return "offline_pwa";
  }

  // Voice mic / Speech-to-text / Audio TTS (सुनें) / Language toggle
  if (
    /(?:voice\s*to\s*text|speech\s*to\s*text|voice\s*typing|mic\s*(?:kaise|kaam|nahi)|speech\s*recognition|\btts\b|hindi\s*(?:se\s*)?english|english\s*(?:to|se)\s*hindi|bhasha\s*badal|बोलकर\s*(?:कैसे|लिख)|माइक|सुनें\s*बटन|आवाज़\s*(?:से|में)|भाषा\s*बदल|language\s*switch)/i.test(
      lower
    )
  ) {
    return "voice_tts";
  }

  // Anti-dalal / Scam / Middleman / Helpline
  if (
    /(?:dalal|agent|middleman|broker|\bscam\b|\bfake\b|fraud|helpline|\b1930\b|upi\s*maang|otp\s*maang|दलाल|एजेंट|रिश्वत|फर्जी|नकली|धोखाधड़ी|हेल्पलाइन|पैसे\s*मांग)/i.test(
      lower
    )
  ) {
    return "anti_dalal_scam";
  }

  // BYOK / Gemini API Key / Help / Auto-Update / Troubleshooting
  if (
    /(?:api\s*key|byok|gemini\s*key|google\s*ai\s*studio|auto\s*update|release\s*notes|what'?s\s*new|troubleshoot|help\s*center|मदद\s*केंद्र|एपीआई\s*की|नया\s*अपडेट|अपडेट\s*कैसे)/i.test(
      lower
    )
  ) {
    return "api_key_help";
  }

  // CSC / Jan Seva Kendra / e-District
  if (/(?:\bcsc\b|common\s*service\s*cent|jan\s*seva|जन\s*सेवा\s*केंद्र|सीएससी|ई-डिस्ट्रिक्ट)/i.test(lower)) {
    return "csc_help";
  }

  // Deep Verify / Catalog Filters
  if (
    /(?:deep[\s-]*verify|eligibility\s*checker|gadbad|catalog|catalogue|गहन\s*(?:जांच|पात्रता)|गड़बड़|सभी\s*योजनाएं\s*पेज|फिल्टर\s*कैसे)/i.test(
      lower
    )
  ) {
    return "deep_verify_catalog";
  }

  // About LokSaathi / Free / Cost / States covered / How LokSaathi works
  if (
    /(?:loksaathi|lok\s*saathi|लोकसाथी|this\s*app|ye\s*app|यह\s*ऐप).*(?:kya|what|how|kaise|free|paid|charge|fee|cost|states|kitni|work|use|features|chalaye|मदद|क्या|कैसे|फ्री|मुफ्त|पैसे)/i.test(
      lower
    ) ||
    /(?:is\s+(?:it|this)\s+free|kitni\s*yojana|how\s+many\s+schemes|कौन[\s-]*कौन\s*से\s*राज्य|क्या\s*यह\s*फ्री|app\s*features|kaise\s*use\s*kare)/i.test(
      lower
    )
  ) {
    return "about_free";
  }

  // Clear non-LokSaathi general off-topic requests
  if (
    /(?:\b(?:weather|cricket|ipl|score|movie|song|recipe|joke|poem|horoscope|bitcoin|crypto|stock\s*market|python\s*code|javascript|html\s*code|love\s*shayari)\b|मौसम|क्रिकेट|मैच\s*स्कोर|गाना|मूवी|फिल्म|चुटकुला|शायरी|राशिफल|रेसिपी)/i.test(
      lower
    ) &&
    !/(?:scheme|yojana|योजना|govt|सरकार|लोकसाथी|loksaathi)/i.test(lower)
  ) {
    return "off_topic";
  }

  return null;
}

function getCategoryKeywords(text: string): { key: string; labelHi: string; labelEn: string } | null {
  const lower = text.toLowerCase();
  if (/(?:farmer|kisan|krishi|किसान|कृषि|खेती|फसल)/i.test(lower)) {
    return { key: "agriculture", labelHi: "किसान व कृषि", labelEn: "Farmer & Agriculture" };
  }
  if (/(?:student|scholarship|education|study|छात्र|छात्रवृत्ति|पढ़ाई|शिक्षा|स्कॉलरशिप)/i.test(lower)) {
    return { key: "education", labelHi: "छात्र व शिक्षा", labelEn: "Students & Education" };
  }
  if (/(?:woman|women|girl|mahila|widow|beti|महिला|बेटी|विधवा|लड़की|बहन)/i.test(lower)) {
    return { key: "women", labelHi: "महिला व बालिका", labelEn: "Women & Girl Child" };
  }
  if (/(?:pension|senior|old\s*age|elderly|पेंशन|बुजुर्ग|वृद्ध|वरिष्ठ)/i.test(lower)) {
    return { key: "pension", labelHi: "पेंशन व वरिष्ठ नागरिक", labelEn: "Pensions & Seniors" };
  }
  if (/(?:health|medical|hospital|ayushman|स्वास्थ्य|इलाज|अस्पताल|आयुष्मान|बीमा)/i.test(lower)) {
    return { key: "health", labelHi: "स्वास्थ्य व बीमा", labelEn: "Health & Medical" };
  }
  if (/(?:housing|house|awas|ghar|आवास|घर|मकान)/i.test(lower)) {
    return { key: "housing", labelHi: "आवास", labelEn: "Housing" };
  }
  if (/(?:business|loan|mudra|vendor|shop|msme|रोजगार|व्यापार|लोन|ऋण|दुकान|रेहड़ी)/i.test(lower)) {
    return { key: "employment", labelHi: "रोजगार व व्यापार", labelEn: "Employment & Business" };
  }
  if (/(?:labour|labor|worker|shramik|majdoor|श्रमिक|मज़दूर|मजदूर|कामगार)/i.test(lower)) {
    return { key: "labour", labelHi: "श्रमिक कल्याण", labelEn: "Labour Welfare" };
  }
  if (/(?:disabled|disability|divyang|दिव्यांग|विकलांग)/i.test(lower)) {
    return { key: "divyang", labelHi: "दिव्यांग कल्याण", labelEn: "Divyangjan Welfare" };
  }
  return null;
}

function getAppQaBullets(
  topic: AppQaTopic,
  language: "hi" | "en"
): { bullets: string[]; chips: string[] } {
  const totalCount = String(TOTAL_SCHEMES);
  const statesStr = formatStatesList(language);

  switch (topic) {
    case "about_free":
      return {
        bullets:
          language === "hi"
            ? [
                "**100% निःशुल्क (₹0):** LokSaathi पूरी तरह मुफ्त नागरिक ऐप है — कोई फीस या सब्सक्रिप्शन नहीं।",
                `**${totalCount} सत्यापित योजनाएं:** ${statesStr} की सरकारी योजनाओं की सही जानकारी।`,
                "**मुख्य सुविधाएँ:** बोलकर/लिखकर पात्रता जांच (`/schemes`), दस्तावेज़ स्कैनर (`/document`), और ऑफ़लाइन बुकमार्क (`/saved`)।",
                "**बिना लॉगिन व दलाल-मुक्त:** सिर्फ आधिकारिक `.gov.in` पोर्टल और `1930` सुरक्षा नियम।",
              ]
            : [
                "**100% Free (₹0):** LokSaathi is completely free for citizens with no hidden charges or subscriptions.",
                `**${totalCount} Verified Schemes:** Covers official schemes across ${statesStr}.`,
                "**Core Tools:** Voice & chat AI finder (`/schemes`), privacy-first Document Scanner (`/document`), and Offline Bookmarks (`/saved`).",
                "**No Login Needed:** Direct `.gov.in` official links only — zero middleman traps.",
              ],
        chips:
          language === "hi"
            ? ["पात्रता जांच शुरू करें", "दस्तावेज़ स्कैनर कैसे काम करता है?", "प्राइवेसी व आधार सुरक्षा"]
            : ["Start eligibility check", "How does Document Scanner work?", "How is privacy protected?"],
      };

    case "privacy_dpdp":
      return {
        bullets:
          language === "hi"
            ? [
                "**सर्वर पर कोई निजी डेटा नहीं:** आपका आधार, PAN, या बैंक खाता नंबर हमारे सर्वर पर कभी सेव नहीं होता।",
                "**ऑटो PII फ़ायरवॉल:** AI को भेजने से पहले 12-अंक आधार, मोबाइल, OTP, IFSC और UPI ID अपने-आप हट जाते हैं।",
                "**फोटो पर काला मास्क:** दस्तावेज़ स्कैनर में स्कैन से पहले ही आप उंगली से संवेदनशील नंबर छुपा सकते हैं।",
                "**1-टैप डेटा सफ़ाई:** गोपनीयता पेज (`/privacy`) पर जाकर आप सारा लोकल डेटा तुरंत मिटा सकते हैं।",
              ]
            : [
                "**Zero Server PII Storage:** LokSaathi never stores your Aadhaar, PAN, bank account, or document photos server-side.",
                "**Automatic PII Redaction:** Personal numbers (Aadhaar, mobile, PAN, IFSC, UPI) are scrubbed before any AI call (DPDP Act 2023).",
                "**Local Pixel Masking:** Draw black redaction masks over personal details on your phone before scanning documents.",
                "**One-Tap Wipe:** Delete all local profiles, saved schemes, and caches anytime from `/privacy`.",
              ],
        chips:
          language === "hi"
            ? ["दस्तावेज़ स्कैनर कैसे उपयोग करें?", "ऑफ़लाइन मोड कैसे काम करता है?", "पात्रता जांच शुरू करें"]
            : ["How to use Document Scanner?", "How does Offline Mode work?", "Check my schemes"],
      };

    case "document_scanner":
      return {
        bullets:
          language === "hi"
            ? [
                "**कहाँ खोलें:** ऊपर या नीचे मेन्यू से **'दस्तावेज़ स्कैन'** (`/document`) पेज खोलें।",
                "**फोटो चुनें व छुपाएं:** सरकारी पत्र, नोटिस या खाली फॉर्म की फोटो डालें और उंगली से आधार/फोन नंबर पर काला मास्क लगाएं।",
                "**दो आसान मोड:** सरकारी नोटिस समझने के लिए **'दस्तावेज़ समझें'** या खाली फॉर्म भरने हेतु **'फॉर्म भरने की गाइड'** चुनें।",
                "**तुरंत परिणाम:** मुख्य बातें, ज़रूरी तारीख, और अगला कदम सरल हिंदी/अंग्रेज़ी + आवाज़ (`🔊 सुनें`) में मिलता है।",
              ]
            : [
                "**Where to Open:** Go to **'Scan Document'** (`/document`) from the navigation bar.",
                "**Mask First:** Upload a notice, rejection letter, or blank form photo and mask sensitive Aadhaar/bank digits right on your screen.",
                "**Two Modes:** Choose **Explain Document** for official letters/notices or **Blank Form Guide** for box-by-box filling steps.",
                "**Clear Output:** Get plain action steps, deadlines, warnings, and **Listen (`🔊`)** audio readout.",
              ],
        chips:
          language === "hi"
            ? ["प्राइवेसी व आधार सुरक्षा", "ऑफ़लाइन मोड कैसे देखें?", "पात्रता जांच शुरू करें"]
            : ["How is my Aadhaar protected?", "How to save schemes offline?", "Find my schemes"],
      };

    case "offline_pwa":
      return {
        bullets:
          language === "hi"
            ? [
                "**बुकमार्क सेव करें:** किसी भी योजना कार्ड पर **Bookmark (सहेजें)** बटन दबाने पर पूरा विवरण फोन में सुरक्षित हो जाता है।",
                "**बिना इंटरनेट देखें:** इंटरनेट बंद होने पर भी होम (`/`), खोज (`/schemes`), और **सहेजी गई योजनाएं (`/saved`)** पेज खुलते हैं।",
                "**ऑफ़लाइन सारांश मोड:** अगर कोई राज्य पैक पूरा नहीं खुला हो, तो LokSaathi साफ ऑफ़लाइन सारांश व हेल्पलाइन दिखाता है।",
                "**होम स्क्रीन इंस्टॉल:** ब्राउज़र मेन्यू में **'Add to Home screen / ऐप इंस्टॉल करें'** चुनकर इसे ऐप की तरह चलाएं।",
              ]
            : [
                "**Bookmark Schemes:** Tap the **Save** icon on any scheme card or detail page to store it inside phone IndexedDB.",
                "**Works in Airplane Mode:** `/`, `/schemes`, and `/saved` open reliably offline using the built-in Service Worker.",
                "**Offline Summary Mode:** Cached schemes show a clear Offline Summary Mode guide even on disconnected 2G/3G networks.",
                "**Install App:** Tap your browser's **Install App / Add to Home Screen** option for instant offline access.",
              ],
        chips:
          language === "hi"
            ? ["लोकसाथी क्या है और क्या यह फ्री है?", "माइक व बोलकर लिखने का तरीका", "पात्रता जांच शुरू करें"]
            : ["What is LokSaathi & is it free?", "How does voice-to-text work?", "Find my schemes"],
      };

    case "voice_tts":
      return {
        bullets:
          language === "hi"
            ? [
                "**Gemini जैसा सटीक वॉइस-टू-टेक्स्ट:** नीला **माइक बटन** दबाएं — बोलते समय लाइव आवाज़ की तरंगें और शब्द दिखते हैं।",
                "**सटीक हिंदी/हिंग्लिश रूपांतरण:** रुकते ही आवाज़ साफ व सटीक टेक्स्ट में बदलकर नीचे बॉक्स में आ जाती है, जिसे जांचकर **भेजें** दबा सकते हैं।",
                "**ऑटो-भेजें विकल्प:** चाहें तो माइक बार में **'बोलकर तुरंत भेजें'** चालू करें ताकि एक टैप में सवाल चला जाए।",
                "**आवाज़ में सुनें (`🔊 सुनें`):** किसी भी जवाब या योजना कार्ड के पास **सुनें** बटन दबाकर पूरा उत्तर सुन सकते हैं।",
              ]
            : [
                "**Gemini-Style Voice Input:** Tap the blue **Mic** button to see live voice waveform bars and streaming words while you speak.",
                "**High-Accuracy Speech-to-Text:** When you stop (or pause briefly), speech converts into clean, accurate text inside the input box ready to edit or send.",
                "**1-Tap Auto-Send Toggle:** Enable **Auto-send after voice** right in the voice bar if you prefer hands-free sending.",
                "**Listen Aloud (`🔊 Listen`):** Tap **Listen** on any chat reply, home banner, or scheme card for voice playback.",
              ],
        chips:
          language === "hi"
            ? ["गहन पात्रता जांच (Deep Verify) क्या है?", "ऑफ़लाइन मोड कैसे काम करता है?", "पात्रता जांच शुरू करें"]
            : ["What is Deep Verify?", "How does Offline Mode work?", "Check eligible schemes"],
      };

    case "deep_verify_catalog":
      return {
        bullets:
          language === "hi"
            ? [
                "**राज्य + केंद्र स्मार्ट सूची:** `/schemes` में आपके राज्य व केंद्र की योजनाएं साथ दिखती हैं — भारी डेटा खर्च नहीं होता।",
                "**गहन पात्रता जांच (`AI से 100% पात्रता जाँचें`):** किसी भी योजना कार्ड पर टैप करें; चैटबॉट आयु, आय, निवास, राशन कार्ड व शर्तें 1-एक करके जांचता है।",
                "**सटीक कारण पहचान (शर्त पूरी नहीं):** यदि कोई शर्त पूरी नहीं होती, तो सटीक कारण बताकर तुरंत **अन्य उपयुक्त विकल्प** सुझाता है।",
                "**लाइव प्रोफ़ाइल सिंक:** एक जगह भरी गई जानकारी सभी योजना जांच पेजों पर तुरंत सिंक रहती है।",
              ]
            : [
                "**State + Central Catalog:** `/schemes` loads lightweight packs for your state plus Central schemes without wasting 2G/3G data.",
                "**Deep-Verify Mode:** Tap **Deep-Verify in AI Sahayak** on any scheme to audit exclusions, residency rules, ration card rules, and required documents one by one.",
                "**Pinpoints Blockers:** Shows the exact eligibility gap if disqualified and immediately suggests alternative schemes.",
                "**Live Profile Sync:** Updating your details updates eligibility badges across the entire app automatically.",
              ],
        chips:
          language === "hi"
            ? ["UP में किसानों की योजनाएं बताओ", "दस्तावेज़ स्कैनर कैसे काम करता है?", "दलाल से कैसे बचें?"]
            : ["Schemes for farmers in UP", "How does Document Scanner work?", "How to avoid middleman scams?"],
      };

    case "anti_dalal_scam":
      return {
        bullets:
          language === "hi"
            ? [
                "**सरकारी पोर्टल शुल्क ₹0:** अधिकतर कल्याणकारी योजनाओं का आधिकारिक आवेदन पूरी तरह मुफ्त होता है — एजेंट को कमीशन न दें।",
                "**UPI व OTP कभी न दें:** कोई भी असली सरकारी पोर्टल निजी UPI ID पर पैसे, प्रोसेसिंग फीस या बैंक OTP नहीं मांगता।",
                "**केवल `.gov.in` / `.nic.in`:** फर्जी नामों (`PM Free Laptop/Scooty`) व WhatsApp लिंक से बचें — LokSaathi पर फर्जी लिंक ब्लॉक रहते हैं।",
                "**हेल्पलाइन `1930`:** किसी साइबर धोखाधड़ी या पैसे मांगने वाले दलाल की तुरंत **1930** पर शिकायत करें।",
              ]
            : [
                "**Official Portals Are Free (₹0):** Never pay bribes or commission to agents claiming guaranteed scheme approval.",
                "**Never Share Private UPI / OTP:** Genuine government schemes never ask for private UPI transfers, registration fees, or OTPs.",
                "**Verify Official Domains Only:** Avoid WhatsApp/viral fake scheme traps (`PM Free Laptop/Scooty`); only trust `.gov.in` / `.nic.in` portals.",
                "**Cyber Crime Helpline `1930`:** Report middleman scams or phishing calls immediately at **1930**.",
              ],
        chips:
          language === "hi"
            ? ["CSC / जन सेवा केंद्र क्या है?", "पीएम किसान के दस्तावेज़ व लाभ बताएं", "प्राइवेसी व आधार सुरक्षा"]
            : ["What is CSC / Jan Seva Kendra?", "PM-KISAN benefits & documents", "How is my privacy protected?"],
      };

    case "csc_help":
      return {
        bullets:
          language === "hi"
            ? [
                "**CSC / जन सेवा केंद्र:** ऑनलाइन आवेदन में मदद के लिए अपने नजदीकी **CSC (कॉमन सर्विस सेंटर)** या राज्य **e-District / सुगम केंद्र** जाएं।",
                "**सिर्फ तय सरकारी शुल्क दें:** CSC पर फॉर्म जमा करने का केवल छोटा निर्धारित सेवा शुल्क लगता है — अतिरिक्त कमीशन न दें।",
                "**रसीद ज़रूर लें:** आवेदन के बाद प्रिंटेड **रसीद व रजिस्ट्रेशन नंबर** अवश्य प्राप्त करें ताकि स्थिति ट्रैक हो सके।",
                "**लोकसाथी से तैयारी:** जाने से पहले LokSaathi पर सभी ज़रूरी दस्तावेज़ व नियम जांचकर पूरा सेट तैयार रखें।",
              ]
            : [
                "**Visit Nearest CSC / e-District Center:** Authorized Common Service Centres help citizens submit applications if home internet is unavailable.",
                "**Pay Only Official Receipt Fee:** Only pay nominal statutory CSC charges — reject middlemen asking for percentages.",
                "**Collect Printed Receipt:** Always get your Application Reference Number & stamped acknowledgment slip.",
                "**Pre-Verify Here First:** Check eligibility and full document checklist on LokSaathi before visiting CSC.",
              ],
        chips:
          language === "hi"
            ? ["दलाल व फर्जी लिंक से कैसे बचें?", "दस्तावेज़ स्कैनर कैसे काम करता है?", "पात्रता जांच शुरू करें"]
            : ["How to avoid middleman scams?", "How does Document Scanner work?", "Find eligible schemes"],
      };

    case "api_key_help":
      return {
        bullets:
          language === "hi"
            ? [
                "**API Key ज़रूरी नहीं:** LokSaathi बिना किसी व्यक्तिगत API Key के भी पूरी तरह मुफ्त और ऑफ़लाइन चलता है।",
                "**BYOK विकल्प (`/help`):** चाहें तो मदद केंद्र (`/help`) में अपनी निःशुल्क Google AI Studio key सुरक्षित रूप से जोड़ सकते हैं।",
                "**फोन में सुरक्षित:** आपकी key केवल आपके डिवाइस में रहती है और तुरंत डिलीट या बदली जा सकती है।",
                "**ऑटो ऐप अपडेट:** जब भी नया सुधार आता है, ऐप खुद बुलेट पॉइंट्स वाले अपडेट पॉप-अप से सूचित कर देता है (`/help` में भी देखें)।",
              ]
            : [
                "**API Key Optional:** LokSaathi runs free out-of-the-box and falls back offline/deterministically even without any API key.",
                "**BYOK Setup (`/help`):** Power users can add their own free Google AI Studio Gemini key in the Help Center.",
                "**Device-Only Storage:** Your custom key stays strictly in your browser and never touches other users' quotas.",
                "**In-App Updates:** Whenever fixes ship, LokSaathi notifies you automatically via an in-app What's Fixed popup (also accessible in `/help`).",
              ],
        chips:
          language === "hi"
            ? ["लोकसाथी क्या है और क्या यह फ्री है?", "प्राइवेसी व डेटा डिलीट कैसे करें?", "पात्रता जांच शुरू करें"]
            : ["What is LokSaathi & is it free?", "How do I erase my local data?", "Check eligible schemes"],
      };

    case "off_topic":
    default:
      return {
        bullets:
          language === "hi"
            ? [
                "**लोकसाथी कार्यक्षेत्र:** मैं केवल सरकारी योजनाओं, पात्रता जांच, दस्तावेज़ गाइड, और लोकसाथी ऐप की मदद के लिए उपलब्ध हूँ।",
                "**योजना या पात्रता पूछें:** उदाहरण — *'PM-KISAN के दस्तावेज़ क्या हैं?'* या *'UP में किसानों की योजनाएं बताओ'*।",
                "**ऐप मदद पूछें:** उदाहरण — *'दस्तावेज़ स्कैनर कैसे उपयोग करें?'*, *'ऑफ़लाइन मोड'*, या *'प्राइवेसी सुरक्षा'*।",
              ]
            : [
                "**LokSaathi Scope:** I assist strictly with Indian government welfare schemes, eligibility audits, documents, and LokSaathi app features.",
                "**Ask About Schemes:** Example — *'What documents are required for PM-KISAN?'* or *'Farmer schemes in UP'*.",
                "**Ask About LokSaathi:** Example — *'How does Document Scanner work?'*, *'Offline mode'*, or *'Privacy safety'*.",
              ],
        chips:
          language === "hi"
            ? ["लोकसाथी क्या है और क्या यह फ्री है?", "पीएम किसान के लाभ व दस्तावेज़", "पात्रता जांच शुरू करें"]
            : ["What is LokSaathi & is it free?", "PM-KISAN benefits & documents", "Find schemes for me"],
      };
  }
}

function formatSingleSchemeBullets(scheme: Scheme, language: "hi" | "en"): string[] {
  const name = stripVerificationTags(language === "hi" ? scheme.name.hi : scheme.name.en);
  const benefit = stripVerificationTags(
    language === "hi" ? scheme.benefit.summary_hi : scheme.benefit.summary_en
  );
  const docs = (scheme.documents_required || [])
    .slice(0, 5)
    .map((doc) => translateDocumentName(doc, language))
    .join(", ");

  const onlineStep = scheme.application_steps?.online?.trim();
  const offlineStep = scheme.application_steps?.offline?.trim();
  const portalUrl = scheme.apply_url || scheme.source_url;
  let hostLabel = portalUrl;
  try {
    hostLabel = new URL(portalUrl).hostname;
  } catch {}

  const helpline = scheme.anti_dalal?.helpline || "1930";

  if (language === "hi") {
    const out: string[] = [
      `**${name}${scheme.scheme_code ? ` (${scheme.scheme_code})` : ""}:** ${benefit}`,
    ];
    if (docs) {
      out.push(`**ज़रूरी दस्तावेज़:** ${docs}`);
    }
    if (onlineStep || offlineStep) {
      out.push(`**आवेदन प्रक्रिया:** ${onlineStep || offlineStep}`);
    }
    if (portalUrl) {
      out.push(`**आधिकारिक पोर्टल:** ${portalUrl} (${hostLabel})`);
    }
    out.push(`**शुल्क व सुरक्षा:** सरकारी पोर्टल आवेदन निःशुल्क है — किसी दलाल को पैसे न दें (हेल्पलाइन: ${helpline})।`);
    return out;
  }

  const out: string[] = [
    `**${name}${scheme.scheme_code ? ` (${scheme.scheme_code})` : ""}:** ${benefit}`,
  ];
  if (docs) {
    out.push(`**Required Documents:** ${docs}`);
  }
  if (onlineStep || offlineStep) {
    out.push(`**How to Apply:** ${onlineStep || offlineStep}`);
  }
  if (portalUrl) {
    out.push(`**Official Portal:** ${portalUrl} (${hostLabel})`);
  }
  out.push(`**Fee & Safety:** Official portal application is free unless statutorily notified — avoid middlemen (Helpline: ${helpline}).`);
  return out;
}

function buildDiscoverySchemeBullets(
  text: string,
  allSchemes: Scheme[],
  language: "hi" | "en"
): { bullets: string[]; chips: string[] } | null {
  const detectedState = detectStateFromText(text);
  const category = getCategoryKeywords(text);
  if (!detectedState && !category) return null;

  const syntheticProfile: Partial<UserProfile> = {
    ...(detectedState ? { state: detectedState } : {}),
    ...(category?.key === "agriculture" ? { occupation: ["farmer"] } : {}),
    ...(category?.key === "education" ? { occupation: ["student"] } : {}),
    ...(category?.key === "labour" ? { occupation: ["laborer"] } : {}),
    ...(category?.key === "women" ? { gender: "female" } : {}),
    ...(category?.key === "pension" ? { age: 65 } : {}),
    ...(category?.key === "divyang" ? { is_disabled: true } : {}),
  };

  let pool = allSchemes;
  if (category) {
    const catLower = category.key;
    const catMatched = allSchemes.filter((s) => {
      const hay = `${s.category || ""} ${s.name.en} ${s.name.hi} ${s.benefit.summary_en} ${s.benefit.summary_hi}`.toLowerCase();
      if (catLower === "agriculture") return /agricult|farmer|kisan|कृषि|किसान|crop|fasal/.test(hay);
      if (catLower === "education") return /educat|scholar|student|विद्यार्थी|छात्र|पढ़ाई/.test(hay);
      if (catLower === "women") return /women|girl|mahila|widow|ladli|kanya|महिला|बेटी|बालिका/.test(hay);
      if (catLower === "pension") return /pension|senior|old age|vridha|पेंशन|वृद्ध|वरिष्ठ/.test(hay);
      if (catLower === "health") return /health|medical|hospital|ayushman|स्वास्थ्य|आयुष्मान/.test(hay);
      if (catLower === "housing") return /housing|shelter|awas|आवास/.test(hay);
      if (catLower === "employment") return /employ|skill|msme|loan|mudra|vendor|svanidhi|व्यापार|रोजगार/.test(hay);
      if (catLower === "labour") return /labour|labor|bocw|shram|worker|श्रमिक|मज़दूर/.test(hay);
      if (catLower === "divyang") return /divyang|disab|दिव्यांग/.test(hay);
      return true;
    });
    if (catMatched.length > 0) pool = catMatched;
  }

  const matched = matchSchemes(syntheticProfile, pool).slice(0, 4);
  if (matched.length === 0) return null;

  const stateName = detectedState ? getJurisdictionDisplayName(detectedState, language) : null;
  const topicTitle = [stateName, category ? (language === "hi" ? category.labelHi : category.labelEn) : null]
    .filter(Boolean)
    .join(" — ");

  const bullets: string[] = [
    language === "hi"
      ? `**${topicTitle || "प्रमुख योजनाएं"} (${matched.length} शीर्ष परिणाम):**`
      : `**${topicTitle || "Key Schemes"} (Top ${matched.length} matches):**`,
    ...matched.map((m) => {
      const s = m.scheme;
      const nm = stripVerificationTags(language === "hi" ? s.name.hi : s.name.en);
      const ben = stripVerificationTags(language === "hi" ? s.benefit.summary_hi : s.benefit.summary_en);
      const code = s.scheme_code ? ` (${s.scheme_code})` : "";
      return `**${nm}${code}:** ${ben}`;
    }),
    language === "hi"
      ? "**अगला कदम:** किसी भी योजना का नाम लिखें या नीचे टैप करके अपनी पात्रता जांचें।"
      : "**Next Step:** Tap below or name any scheme above to check exact eligibility & documents.",
  ];

  const chips = [
    ...matched.slice(0, 2).map((m) => {
      const code = m.scheme.scheme_code || m.scheme.id;
      return language === "hi" ? `${code} के दस्तावेज़ व लाभ बताएं` : `Details & docs for ${code}`;
    }),
    language === "hi" ? "मेरी पूरी पात्रता जांचें" : "Check my full eligibility",
  ];

  return { bullets, chips };
}

const EXTERNAL_INDIAN_STATES_RE =
  /\b(?:maharashtra|odisha|orissa|jharkhand|karnataka|bihar|rajasthan|madhya\s+pradesh|gujarat|west\s+bengal|tamil\s+nadu|telangana|andhra\s+pradesh|kerala|assam|chhattisgarh|himachal\s*pradesh|uttarakhand|goa|tripura|manipur|meghalaya|mizoram|nagaland|sikkim|arunachal)\b|महाराष्ट्र|उड़ीसा|ओडिशा|झारखंड|कर्नाटक|बिहार|राजस्थान|मध्य\s*प्रदेश|गुजरात|पश्चिम\s*बंगाल|तमिलनाडु|तेलंगाना|आंध्र\s*प्रदेश|केरल|असम|छत्तीसगढ़|हिमाचल|उत्तराखंड/i;

const KNOWN_UNLISTED_SCHEME_PHRASES_RE =
  /(?:\b(?:majhi\s+)?ladki\s*bahin\b|\bkalia\b|\bsubhadra\b|\bmaiya\s*samman\b|\bgruha\s*lakshmi\b|\bgriha\s*lakshmi\b|\bgruha\s*jyothi\b|\byuva\s*nidhi\b|\blakshmir\s*bhandar\b|\brythu\s*(?:bandhu|bharosa)\b|\bamma\s*vodi\b|\bmahatari\s*vandana\b|\bkanyashree\b|\brupashree\b|\byuvashree\b|\bchiranjeevi\b|\bkalaignar\s*magalir\b|\babua\s*awas\b|\bbhamashah\b|लड़की\s*बहिन|माझी\s*लड़की|कालिया\s*योजना|सुभद्रा\s*योजना|मइया\s*सम्मान|मैया\s*सम्मान|गृह\s*लक्ष्मी|लक्ष्मी\s*भंडार|महतारी\s*वंदना|रायथु\s*बंधु|अबुआ\s*आवास)/i;

const UNLISTED_SCHEME_SUFFIX_RE =
  /(?:\byojana\b|\byojna\b|\bscheme\b|\bsamman\b|\babhiyan\b|\bmission\b|\bbandhu\b|\bbhandar\b|\bniwas\b|योजना|सम्मान|अभियान|वंदना|भंडार|बंधु)/i;

const UNLISTED_STOP_TOKENS = new Set([
  "pm", "cm", "pradhan", "mantri", "pradhanmantri", "mukhyamantri", "chief", "minister",
  "govt", "government", "sarkar", "sarkari", "सरकार", "सरकारी", "yojana", "yojna",
  "yojanayein", "yojnaon", "scheme", "schemes", "योजना", "योजनाएं", "योजनाओं",
  "ke", "baare", "bare", "mein", "me", "ka", "ki", "ko", "se", "hai", "hain", "ho", "h",
  "kya", "batao", "bataiye", "bataen", "samjhao", "details", "detail", "info", "information",
  "about", "tell", "show", "give", "list", "check", "eligible", "eligibility", "qualify",
  "for", "of", "in", "on", "the", "this", "that", "am", "i", "my", "please", "plz",
  "new", "all", "best", "top", "available", "what", "which", "how", "where", "when", "can",
  "farmer", "farmers", "kisan", "kisanon", "किसान", "किसानों", "कृषि", "agriculture",
  "student", "students", "chhatra", "छात्र", "छात्रों", "विद्यार्थी", "scholarship", "छात्रवृत्ति",
  "woman", "women", "girl", "girls", "mahila", "mahilaon", "महिला", "महिलाओं", "बालिका", "बेटी",
  "senior", "seniors", "citizen", "citizens", "elderly", "old", "age", "bujurg", "बुजुर्ग", "वरिष्ठ",
  "labour", "labor", "laborer", "worker", "workers", "shramik", "श्रमिक", "मजदूर", "मज़दूर",
  "disabled", "divyang", "दिव्यांग", "pension", "पेंशन", "loan", "लोन", "ऋण", "health", "स्वास्थ्य",
  "housing", "awas", "आवास", "benefits", "benefit", "लाभ", "documents", "docs", "दस्तावेज़", "कागज़",
  "delhi", "दिल्ली", "haryana", "हरियाणा", "up", "uttar", "pradesh", "उत्तर", "प्रदेश",
  "punjab", "पंजाब", "central", "केंद्र", "india", "भारत", "state", "राज्य", "other", "अन्य",
  "maharashtra", "महाराष्ट्र", "odisha", "orissa", "उड़ीसा", "ओडिशा", "jharkhand", "झारखंड",
  "karnataka", "कर्नाटक", "bihar", "बिहार", "rajasthan", "राजस्थान", "madhya", "gujarat", "गुजरात",
  "west", "bengal", "बंगाल", "tamil", "nadu", "telangana", "andhra", "kerala", "assam",
  "chhattisgarh", "himachal", "uttarakhand", "goa", "पात्र", "हूँ", "हूं", "मुझे", "मिलेगी",
  "के", "लिए", "बारे", "में", "बताओ", "बताएं", "बताइए", "क्या", "कौन", "सी", "सभी", "नई", "कोई",
]);

function inferUnlistedTopicCategory(text: string): {
  key: string;
  labelHi: string;
  labelEn: string;
} | null {
  const existing = getCategoryKeywords(text);
  if (existing) return existing;
  const lower = text.toLowerCase();
  if (/(?:ladki|bahin|behna|maiya|subhadra|lakshmi|vandana|mahatari|magalir|kanyashree|rupashree|bhandar|nari|लड़की|बहिन|मइया|मैया|सुभद्रा|लक्ष्मी|वंदना)/i.test(lower)) {
    return { key: "women", labelHi: "महिला व परिवार कल्याण", labelEn: "Women & Family Welfare" };
  }
  if (/(?:kalia|rythu|krishak|कालिया|रायथु)/i.test(lower)) {
    return { key: "agriculture", labelHi: "किसान व कृषि", labelEn: "Farmer & Agriculture" };
  }
  if (/(?:chiranjeevi|swasthya|arogya|चिरंजीवी)/i.test(lower)) {
    return { key: "health", labelHi: "स्वास्थ्य व बीमा", labelEn: "Health & Medical" };
  }
  if (/(?:abua|indiram|gruha\s*jyothi|अबुआ)/i.test(lower)) {
    return { key: "housing", labelHi: "आवास व घरेलू सहायता", labelEn: "Housing & Household" };
  }
  if (/(?:yuva|yuvashree|shiksha|vidya|युवा)/i.test(lower)) {
    return { key: "education", labelHi: "युवा व शिक्षा", labelEn: "Youth & Education" };
  }
  return null;
}

function extractCleanUnlistedSchemeName(raw: string): string {
  let clean = scrubCitizenPII(sanitizePlainTextOutput(raw))
    .replace(/[?？!।]+$/g, "")
    .replace(
      /\b(?:ke\s+baare\s+mein(?:\s+batao|\s+bataiye)?|kya\s+hai|kaise\s+(?:apply|milta|bhare)|batao|bataiye|tell\s+me\s+about|am\s+i\s+eligible\s+for|qualify\s+for|eligibility\s+for|details\s+of|information\s+on)\b/gi,
      " "
    )
    .replace(
      /के\s+बारे\s+में(?:\s+बताओ|\s+बताएं|\s+बताइए)?|क्या\s+मैं.*(?:के\s+लिए\s+पात्र|eligible)\s*(?:हूँ|हूं)?|पात्र\s*(?:हूँ|हूं)|बताओ|बताएं|बताइए/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();

  if (clean.length > 72) clean = clean.slice(0, 72).trim();
  return clean || "यह योजना / Requested Scheme";
}

/**
 * Detects queries about named welfare schemes outside the curated 519-scheme catalog
 * and 31 redirect traps without misfiring on routine intake turns or generic category Q&A.
 */
export function detectUnlistedSchemeQuery(
  text: string,
  allSchemes: Scheme[]
): { queriedName: string; isExternalState: boolean; topicKey?: string } | null {
  const clean = normalizeQuestionText(text);
  if (!clean || clean.length < 4) return null;

  // Routine greetings / confirmations / direct action triggers
  if (/^(?:hi|hello|namaste|नमस्ते|हाँ|हा|yes|ok|no|नहीं|skip|show\s+schemes)$/i.test(clean)) {
    return null;
  }
  if (PERSONAL_SELF_PROFILE_RE.test(clean)) return null;
  if (detectAppQuestionTopic(clean)) return null;
  if (detectSchemeRedirect(clean)) return null;
  if (detectTargetScheme(clean, allSchemes)) return null;

  const isKnownUnlistedPhrase = KNOWN_UNLISTED_SCHEME_PHRASES_RE.test(clean);
  const hasSchemeNamingSuffix = UNLISTED_SCHEME_SUFFIX_RE.test(clean);
  const asksAboutNamedThing =
    /(?:tell\s+me\s+about|am\s+i\s+eligible\s+for|qualify\s+for|details\s+(?:of|for)|ke\s+baare\s+mein|के\s+बारे\s+में)\s+[a-z\u0900-\u097F]/i.test(
      clean
    );

  if (!isKnownUnlistedPhrase && !hasSchemeNamingSuffix && !asksAboutNamedThing) {
    return null;
  }

  const normalizedWords = clean
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

  const distinctiveTokens = normalizedWords.filter(
    (tok) => tok.length >= 3 && !UNLISTED_STOP_TOKENS.has(tok)
  );

  // Generic discovery like "UP में किसानों की योजनाएं बताओ" or "Schemes for women" yields 0 distinctive tokens
  if (!isKnownUnlistedPhrase && distinctiveTokens.length === 0) {
    return null;
  }

  const isExternalState = EXTERNAL_INDIAN_STATES_RE.test(clean);
  const topic = inferUnlistedTopicCategory(clean);

  return {
    queriedName: extractCleanUnlistedSchemeName(clean),
    isExternalState,
    topicKey: topic?.key,
  };
}

function matchesTopicKeywords(scheme: Scheme, topicKey: string): boolean {
  const hay = `${scheme.category || ""} ${scheme.name.en} ${scheme.name.hi} ${scheme.benefit.summary_en} ${scheme.benefit.summary_hi}`.toLowerCase();
  if (topicKey === "agriculture") return /agricult|farmer|kisan|कृषि|किसान|crop|fasal/.test(hay);
  if (topicKey === "education") return /educat|scholar|student|विद्यार्थी|छात्र|पढ़ाई|youth|yuva/.test(hay);
  if (topicKey === "women") return /women|girl|mahila|widow|ladli|kanya|sukanya|matru|महिला|बेटी|बालिका|मातृ|सुकन्या/.test(hay);
  if (topicKey === "pension") return /pension|senior|old age|vridha|पेंशन|वृद्ध|वरिष्ठ/.test(hay);
  if (topicKey === "health") return /health|medical|hospital|ayushman|स्वास्थ्य|आयुष्मान/.test(hay);
  if (topicKey === "housing") return /housing|shelter|awas|आवास/.test(hay);
  if (topicKey === "employment") return /employ|skill|msme|loan|mudra|vendor|svanidhi|व्यापार|रोजगार/.test(hay);
  if (topicKey === "labour") return /labour|labor|bocw|shram|worker|श्रमिक|मज़दूर/.test(hay);
  if (topicKey === "divyang") return /divyang|disab|दिव्यांग/.test(hay);
  return false;
}

export function buildUnlistedSchemeFallback(input: {
  message: string;
  language: "hi" | "en";
  allSchemes: Scheme[];
  currentProfile?: Partial<UserProfile> | null;
}): ChatbotQaAnswer | null {
  const detected = detectUnlistedSchemeQuery(input.message, input.allSchemes);
  if (!detected) return null;

  const { language, allSchemes, currentProfile } = input;
  const userState = currentProfile?.state?.toLowerCase();
  const isCoveredUserState = Boolean(
    userState && userState !== "other" && userState !== "central"
  );

  // For external-state schemes (e.g. Maharashtra/Odisha), prefer Pan-India Central alternatives
  // unless user explicitly selected a covered state in profile.
  let pool = allSchemes;
  if (detected.isExternalState && !isCoveredUserState) {
    const centralOnly = allSchemes.filter(
      (s) => (s.jurisdiction || s.state || "central").toLowerCase() === "central"
    );
    if (centralOnly.length >= 2) pool = centralOnly;
  } else if (isCoveredUserState && userState) {
    const statePlusCentral = allSchemes.filter((s) => {
      const jur = (s.jurisdiction || s.state || "central").toLowerCase();
      return jur === userState || jur === "central";
    });
    if (statePlusCentral.length >= 2) pool = statePlusCentral;
  }

  const msgTokens = input.message
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !UNLISTED_STOP_TOKENS.has(w));

  const scored = pool
    .map((scheme) => {
      let score = 0;
      const jur = (scheme.jurisdiction || scheme.state || "central").toLowerCase();
      if (detected.topicKey && matchesTopicKeywords(scheme, detected.topicKey)) {
        score += 6;
      }
      if (isCoveredUserState && jur === userState) score += 4;
      else if (jur === "central") score += 3;
      if (scheme.scale === "Major") score += 2;
      if (scheme.confidence === "verified") score += 1;

      const hay = `${scheme.name.en} ${scheme.name.hi} ${scheme.benefit.summary_en}`.toLowerCase();
      for (const tok of msgTokens) {
        if (hay.includes(tok)) score += 1;
      }
      return { scheme, score };
    })
    .sort((a, b) => b.score - a.score);

  const selected: UnlistedSchemeAlternative[] = [];
  const seenIds = new Set<string>();
  for (const item of scored) {
    if (seenIds.has(item.scheme.id)) continue;
    seenIds.add(item.scheme.id);
    selected.push({
      id: item.scheme.id,
      ...(item.scheme.scheme_code ? { scheme_code: item.scheme.scheme_code } : {}),
      ...(item.scheme.jurisdiction ? { jurisdiction: item.scheme.jurisdiction } : {}),
      ...(item.scheme.state ? { state: item.scheme.state } : {}),
      name: { hi: item.scheme.name.hi, en: item.scheme.name.en },
      benefit: {
        summary_hi: item.scheme.benefit.summary_hi,
        summary_en: item.scheme.benefit.summary_en,
      },
    });
    if (selected.length >= 3) break;
  }

  const officialPortalUrl = ensureSafeHttpUrl("https://www.myscheme.gov.in/");
  const bullets =
    language === "hi"
      ? [
          `**सत्यापित डेटाबेस सूचना:** '${detected.queriedName}' अभी LokSaathi के वेरिफाइड डेटाबेस में शामिल नहीं है — इसलिए हम कोई अनुमानित नियम या राशि नहीं दिखा रहे हैं।`,
          `**आधिकारिक सरकारी पोर्टल:** केंद्र व राज्यों की सभी योजनाओं की पुष्टि केवल ${officialPortalUrl} या नजदीकी जन सेवा केंद्र (CSC) / सरल केंद्र / CFC पर करें।`,
          `**दलाल-मुक्त सुरक्षा:** आधिकारिक जांच ₹0 निःशुल्क है — किसी अनजान एजेंट को पैसे या OTP न दें (हेल्पलाइन: 1930)।`,
        ]
      : [
          `**Catalog Notice:** '${detected.queriedName}' is not yet in LokSaathi's verified database — zero unverified rules or amounts are guessed.`,
          `**Verify Officially:** Check genuine status strictly on ${officialPortalUrl} or at your nearest CSC / Jan Seva Kendra / Saral Kendra / CFC.`,
          `**Zero-Middleman Reminder:** Official verification costs ₹0 — never pay agents or share OTPs (Helpline: 1930).`,
        ];

  const chips = [
    ...(selected[0]
      ? [
          language === "hi"
            ? `${selected[0].scheme_code || selected[0].id} के दस्तावेज़ व लाभ बताएं`
            : `Details for ${selected[0].scheme_code || selected[0].id}`,
        ]
      : []),
    language === "hi" ? "सभी उपयुक्त योजनाएं खोजें" : "Discover all eligible schemes",
    language === "hi" ? "नया शुरू करें" : "Start Fresh",
  ];

  return {
    intent: "scheme_qa",
    answer: formatBulletResponse(bullets),
    chips,
    targetScheme: null,
    schemeRedirect: null,
    unlistedScheme: {
      queriedName: detected.queriedName,
      officialPortalUrl,
      ...(detected.topicKey ? { categoryTopicHint: detected.topicKey } : {}),
      alternatives: selected,
    },
  };
}

/**
 * Classifies whether the citizen is asking an App Q&A, an informational Scheme Q&A,
 * a personal eligibility check ("Am I eligible for PM-KISAN?"), or continuing progressive intake.
 */
export function classifyChatbotMessageIntent(input: {
  message: string;
  currentProfile?: Partial<UserProfile>;
  expectedField?: string;
  auditMode?: "general" | "deep_verify";
  allSchemes: Scheme[];
}): ChatbotQuestionIntent {
  const { message, expectedField, auditMode, allSchemes } = input;
  const trimmed = normalizeQuestionText(message);
  if (!trimmed) return "intake";

  // 1. Discontinued / viral fake scheme redirect traps supersede form/app guesses unless strictly LokSaathi app query
  if (detectSchemeRedirect(trimmed)) {
    return "scheme_qa";
  }

  // 2. Explicit App feature / privacy / scanner / offline / help / off-topic question
  const appTopic = detectAppQuestionTopic(trimmed);
  if (appTopic) return "app_qa";

  // 3. Preserve active Deep-Verification answer turns unless user asked an explicit app/redirect Q&A above
  if (auditMode === "deep_verify" && expectedField) {
    return "eligibility_check";
  }

  const hasQuestionCue = QUESTION_CUE_RE.test(trimmed);
  const asksPersonalEligibility = PERSONAL_ELIGIBILITY_RE.test(trimmed);
  const givesSelfDemographics = PERSONAL_SELF_PROFILE_RE.test(trimmed);

  // 4. Explicit unlisted scheme name query (works even without trailing '?' e.g. "Ladki Bahin Yojana महाराष्ट्र")
  if (detectUnlistedSchemeQuery(trimmed, allSchemes)) {
    return "scheme_qa";
  }

  // Preserve Test Case D: "क्या मैं पीएम किसान योजना के लिए पात्र हूँ?" / "Kya main PM-Kisan ke liye eligible hoon?"
  if (asksPersonalEligibility) {
    return "eligibility_check";
  }

  // Never hijack routine single-field demographic replies ("22", "Male", "OBC", "उत्तर प्रदेश", "छात्र")
  if (!hasQuestionCue && !/[?？]$/.test(trimmed)) {
    return "intake";
  }

  // If citizen gave self-demographics ("Main 22 saal ka kisan hu, kya yojana milegi?") -> intake/matching
  if (givesSelfDemographics) {
    return "intake";
  }

  // Check if they asked an informational question about a specific scheme OR state+category schemes
  const targetScheme = detectTargetScheme(trimmed, allSchemes);
  if (targetScheme && hasQuestionCue) {
    return "scheme_qa";
  }

  const stateHit = detectStateFromText(trimmed);
  const catHit = getCategoryKeywords(trimmed);
  if (hasQuestionCue && (stateHit || catHit || /yojana|scheme|योजना|सरकारी/i.test(trimmed))) {
    return "scheme_qa";
  }

  return "intake";
}

/**
 * Generates deterministic, bullet-only bilingual answers for ANY LokSaathi app or scheme question.
 * Can also reformat verified LLM bullet points cleanly when online.
 */
export function answerLokSaathiQuestion(input: {
  message: string;
  language: "hi" | "en";
  allSchemes: Scheme[];
  llmAnswerText?: string;
  currentProfile?: Partial<UserProfile> | null;
}): ChatbotQaAnswer | null {
  const { message, language, allSchemes, llmAnswerText, currentProfile } = input;
  const cleanMsg = normalizeQuestionText(message);
  if (!cleanMsg) return null;

  // 1. Check discontinued / fake viral trap BEFORE app topic so fake-scheme queries never miss their warning
  const redirectHit = detectSchemeRedirect(cleanMsg);
  if (redirectHit) {
    const title = language === "hi" ? redirectHit.alert_title_hi : redirectHit.alert_title_en;
    const msg = language === "hi" ? redirectHit.alert_message_hi : redirectHit.alert_message_en;
    const replacementNames = redirectHit.replacement_codes.slice(0, 3);
    let resolvedReplacement: Scheme | null = null;
    for (const code of redirectHit.replacement_codes) {
      const hit = allSchemes.find(
        (s) =>
          s.scheme_code?.toLowerCase() === code.toLowerCase() ||
          s.id.toLowerCase() === code.toLowerCase()
      );
      if (hit) {
        resolvedReplacement = hit;
        break;
      }
    }
    const replacementLine = resolvedReplacement
      ? language === "hi"
        ? `**सक्रिय सरकारी योजना (${resolvedReplacement.scheme_code || resolvedReplacement.id}):** ${stripVerificationTags(resolvedReplacement.name.hi)} — ${stripVerificationTags(resolvedReplacement.benefit.summary_hi)}`
        : `**Active Official Scheme (${resolvedReplacement.scheme_code || resolvedReplacement.id}):** ${stripVerificationTags(resolvedReplacement.name.en)} — ${stripVerificationTags(resolvedReplacement.benefit.summary_en)}`
      : replacementNames.length > 0
      ? language === "hi"
        ? `**सक्रिय सरकारी विकल्प:** ${replacementNames.join(", ")}`
        : `**Active Official Alternatives:** ${replacementNames.join(", ")}`
      : "";

    const bullets = [
      `**${title}**`,
      msg,
      ...(replacementLine ? [replacementLine] : []),
      language === "hi"
        ? "**सुरक्षा सलाह:** फर्जी लिंक पर OTP या UPI भुगतान कभी न करें (हेल्पलाइन: 1930)।"
        : "**Safety Tip:** Never share OTP or send UPI payments on viral links (Helpline: 1930).",
    ];
    return {
      intent: "scheme_qa",
      answer: formatBulletResponse(bullets),
      chips:
        replacementNames.length > 0
          ? replacementNames.map((code) =>
              language === "hi" ? `${code} की जानकारी व दस्तावेज़` : `Details for ${code}`
            )
          : language === "hi"
          ? ["सभी उपयुक्त योजनाएं खोजें"]
          : ["Discover eligible schemes"],
      targetScheme: resolvedReplacement,
      schemeRedirect: redirectHit,
    };
  }

  const appTopic = detectAppQuestionTopic(cleanMsg);
  if (appTopic) {
    const { bullets, chips } = getAppQaBullets(appTopic, language);
    return {
      intent: "app_qa",
      topic: appTopic,
      answer: formatBulletResponse(bullets),
      chips,
      targetScheme: null,
      schemeRedirect: null,
    };
  }

  // 2. Single target scheme informational query
  const targetScheme = detectTargetScheme(cleanMsg, allSchemes);
  if (targetScheme) {
    const bullets = formatSingleSchemeBullets(targetScheme, language);
    const codeOrId = targetScheme.scheme_code || targetScheme.id;
    return {
      intent: "scheme_qa",
      answer: formatBulletResponse(bullets),
      chips:
        language === "hi"
          ? [
              `क्या मैं ${codeOrId} के लिए पात्र हूँ?`,
              "दस्तावेज़ स्कैनर कैसे काम करता है?",
              "ऑफ़लाइन सेव कैसे करें?",
            ]
          : [
              `Am I eligible for ${codeOrId}?`,
              "How does Document Scanner work?",
              "How to save offline?",
            ],
      targetScheme,
      schemeRedirect: null,
    };
  }

  // 3. Dedicated Unlisted Scheme Fallback (when citizen names a scheme not in our 519 catalog or 31 redirects)
  const unlisted = buildUnlistedSchemeFallback({
    message: cleanMsg,
    language,
    allSchemes,
    currentProfile,
  });
  if (unlisted) {
    return unlisted;
  }

  // 4. State / category discovery question
  const discovery = buildDiscoverySchemeBullets(cleanMsg, allSchemes, language);
  if (discovery) {
    return {
      intent: "scheme_qa",
      answer: formatBulletResponse(discovery.bullets),
      chips: discovery.chips,
      targetScheme: null,
      schemeRedirect: null,
    };
  }

  // 4. Online LLM grounded bullet fallback for nuanced LokSaathi/welfare Q&A
  if (llmAnswerText && llmAnswerText.trim().length > 10) {
    const formattedLlm = formatBulletResponse(llmAnswerText);
    if (formattedLlm) {
      return {
        intent: "scheme_qa",
        answer: formattedLlm,
        chips:
          language === "hi"
            ? ["पात्रता जांच शुरू करें", "दस्तावेज़ स्कैनर कैसे काम करता है?", "प्राइवेसी व सुरक्षा"]
            : ["Start eligibility check", "How does Document Scanner work?", "Privacy & safety"],
        targetScheme: null,
        schemeRedirect: null,
      };
    }
  }

  // 5. General civic/app help fallback (never leave user unanswered!)
  const genericBullets =
    language === "hi"
      ? [
          `**LokSaathi सहायता (${TOTAL_SCHEMES} योजनाएं):** मैं ${formatStatesList("hi")} की सरकारी योजनाओं की पूरी जानकारी व पात्रता जांच कर सकता हूँ।`,
          "**ऐप के सभी हिस्से:** योजना खोज (`/schemes`), दस्तावेज़ स्कैनर (`/document`), ऑफ़लाइन सेव (`/saved`), गोपनीयता (`/privacy`) और मदद (`/help`)।",
          "**स्पष्ट पूछें:** किसी भी योजना का नाम, राज्य/वर्ग, या ऐप सुविधा पूछें — तुरंत साफ बुलेट पॉइंट्स में जवाब मिलेगा।",
        ]
      : [
          `**LokSaathi Support (${TOTAL_SCHEMES} schemes):** I answer questions on verified schemes across ${formatStatesList("en")}.`,
          "**App Sections:** Scheme Finder (`/schemes`), Document Scanner (`/document`), Offline Saved (`/saved`), Privacy (`/privacy`), and Help (`/help`).",
          "**Try Asking:** Ask about any scheme's benefits/documents, state schemes, offline saving, or privacy for a crisp bullet answer.",
        ];

  return {
    intent: "app_qa",
    answer: formatBulletResponse(genericBullets),
    chips:
      language === "hi"
        ? ["लोकसाथी क्या है और क्या यह फ्री है?", "PM-KISAN के लाभ व दस्तावेज़", "पात्रता जांच शुरू करें"]
        : ["What is LokSaathi & is it free?", "PM-KISAN benefits & documents", "Start eligibility check"],
    targetScheme: null,
    schemeRedirect: null,
  };
}

/**
 * Compact verified LokSaathi & scheme grounding snippet for LLM prompts on Q&A turns.
 * Keeps token footprint tiny while preventing hallucinated URLs, fees, or scheme names.
 */
export function buildCompactLlmGroundingContext(
  message: string,
  allSchemes: Scheme[],
  language: "hi" | "en"
): string {
  const trimmed = normalizeQuestionText(message);
  if (!trimmed || !QUESTION_CUE_RE.test(trimmed)) return "";

  const target = detectTargetScheme(trimmed, allSchemes);
  const schemeFact = target
    ? `Matched Scheme: ${target.name.en} (${target.scheme_code || target.id}) | Benefit: ${
        language === "hi" ? target.benefit.summary_hi : target.benefit.summary_en
      } | Docs: ${(target.documents_required || []).slice(0, 5).join(", ")} | Portal: ${
        target.apply_url || target.source_url
      }`
    : "";

  return [
    `LokSaathi Ground Truth: ${TOTAL_SCHEMES} verified schemes across ${formatStatesList("en")}, 100% free (₹0), zero server storage of Aadhaar/PAN/bank (DPDP 2023 + scrubCitizenPII), routes: / (Home), /schemes (Finder + Catalog), /document (Scanner + Form Guide), /saved (Offline IndexedDB), /privacy (1-tap Wipe), /help (FAQ + BYOK Gemini key + What's New), Cyber Helpline 1930.`,
    schemeFact,
  ]
    .filter(Boolean)
    .join("\n");
}
