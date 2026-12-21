import { stripVerificationTags } from "@/lib/eligibility-core";

export { stripVerificationTags };

const CATEGORY_HI_MAP: Record<string, string> = {
  Health: "स्वास्थ्य व इलाज",
  "Labour & BOCW": "श्रम व निर्माण श्रमिक (BOCW)",
  Education: "शिक्षा व छात्रवृत्ति",
  "Women & Girl Child": "महिला व बालिका कल्याण",
  "Pensions & Seniors": "पेंशन व वरिष्ठ नागरिक",
  "Agriculture & Animal Husbandry": "कृषि व पशुपालन",
  "Housing & Shelter": "आवास व आश्रय",
  "Employment, Skill & MSME": "रोज़गार, कौशल व व्यापार (MSME)",
  "SC/ST/OBC/Minority Welfare": "SC / ST / OBC / अल्पसंख्यक कल्याण",
  "Divyangjan Welfare": "दिव्यांगजन कल्याण",
  "Utility Subsidies & Food": "राशन, बिजली व पानी सब्सिडी",
  "Sports, Legal & Niche": "खेल, कानूनी मदद व अन्य",
};

const EXACT_DEPARTMENT_HI: Record<string, string> = {
  "Dept of Agriculture & Farmers Welfare": "कृषि एवं किसान कल्याण विभाग",
  "Department of Agriculture & Farmers Welfare": "कृषि एवं किसान कल्याण विभाग",
  "Ministry of Agriculture & Farmers Welfare": "कृषि एवं किसान कल्याण मंत्रालय",
  "National Health Authority (NHA), MoHFW": "राष्ट्रीय स्वास्थ्य प्राधिकरण (NHA), स्वास्थ्य मंत्रालय",
  "National Health Authority (NHA)": "राष्ट्रीय स्वास्थ्य प्राधिकरण (NHA)",
  "Ministry of Health & Family Welfare": "स्वास्थ्य एवं परिवार कल्याण मंत्रालय",
  "Ministry of Health & Family Welfare (NHM)": "स्वास्थ्य एवं परिवार कल्याण मंत्रालय (NHM)",
  MoHFW: "स्वास्थ्य एवं परिवार कल्याण मंत्रालय",
  "Ministry of Labour & Employment": "श्रम एवं रोज़गार मंत्रालय",
  "Dept of Higher Education, MoE": "उच्च शिक्षा विभाग, शिक्षा मंत्रालय",
  "Dept of Higher Education, MoE (Central)": "उच्च शिक्षा विभाग, केंद्रीय शिक्षा मंत्रालय",
  "Dept of Higher Education, MoE (NSP)": "उच्च शिक्षा विभाग (NSP), शिक्षा मंत्रालय",
  "Dept of School Education & Literacy, MoE": "स्कूली शिक्षा और साक्षरता विभाग, शिक्षा मंत्रालय",
  "Ministry of Social Justice & Empowerment": "सामाजिक न्याय एवं अधिकारिता मंत्रालय",
  "Ministry of Tribal Affairs": "जनजातीय कार्य मंत्रालय",
  "Ministry of Women & Child Development": "महिला एवं बाल विकास मंत्रालय",
  "Ministry of Rural Development (DAY-NRLM)": "ग्रामीण विकास मंत्रालय (DAY-NRLM)",
  "Ministry of Rural Development": "ग्रामीण विकास मंत्रालय",
  "Department of Financial Services, MoF (JanSamarth)": "वित्तीय सेवा विभाग, वित्त मंत्रालय (जनसमर्थ)",
  "Ministry of MSME": "सूक्ष्म, लघु एवं मध्यम उद्यम (MSME) मंत्रालय",
  "Ministry of Housing & Urban Affairs": "आवास एवं शहरी कार्य मंत्रालय",
};

const PHRASE_REPLACEMENTS_HI: Array<[RegExp, string]> = [
  [/\bDept\.?\s+of\s+Agriculture\s*(?:&|and)\s*Farmers\s+Welfare\b/gi, "कृषि एवं किसान कल्याण विभाग"],
  [/\bDepartment\s+of\s+Social\s+Welfare\b/gi, "समाज कल्याण विभाग"],
  [/\bDepartment\s+of\s+Women\s*(?:&|and)\s*Child\s+Development\b/gi, "महिला एवं बाल विकास विभाग"],
  [/\bDepartment\s+of\s+Higher\s+Education\b/gi, "उच्च शिक्षा विभाग"],
  [/\bDepartment\s+of\s+School\s+Education(?:\s*(?:&|and)\s*Literacy)?\b/gi, "स्कूली शिक्षा विभाग"],
  [/\bDirectorate\s+of\s+Education\s*\(DoE\)/gi, "शिक्षा निदेशालय (DoE)"],
  [/\bDirectorate\s+of\s+Education\b/gi, "शिक्षा निदेशालय"],
  [/\bDepartment\s+of\s+Labour\b|\bLabour\s+Department\b/gi, "श्रम विभाग"],
  [/\bLabour\s+Welfare\s+Board\b/gi, "श्रम कल्याण बोर्ड"],
  [/\bBuilding\s*(?:&|and)\s*Other\s+Construction\s+Workers\b/gi, "भवन एवं अन्य निर्माण श्रमिक कल्याण"],
  [/\bDepartment\s+of\s+Revenue\b|\bRevenue\s+Department\b/gi, "राजस्व विभाग"],
  [/\bDepartment\s+of\s+Food\s*(?:&|and)\s*(?:Civil\s+)?Supplies\b/gi, "खाद्य एवं रसद आपूर्ति विभाग"],
  [/\bMinistry\s+of\s+Education\b|\bMoE\b/g, "शिक्षा मंत्रालय"],
  [/\bMinistry\s+of\s+Health\s*(?:&|and)\s*Family\s+Welfare\b|\bMoHFW\b/g, "स्वास्थ्य मंत्रालय"],
  [/\bMinistry\s+of\s+Social\s+Justice\s*(?:&|and)\s*Empowerment\b|\bMoSJE\b/g, "सामाजिक न्याय मंत्रालय"],
  [/\bMinistry\s+of\s+Tribal\s+Affairs\b|\bMoTA\b/g, "जनजातीय कार्य मंत्रालय"],
  [/\bMinistry\s+of\s+Women\s*(?:&|and)\s*Child\s+Development\b|\bMWCD\b/g, "महिला एवं बाल विकास मंत्रालय"],
  [/\bMinistry\s+of\s+Labour\s*(?:&|and)\s*Employment\b/gi, "श्रम एवं रोज़गार मंत्रालय"],
  [/\bDepartment\s+of\s+SC\/ST\/OBC\s+Welfare\b|\bSC\/ST\/OBC\s+Welfare\b/gi, "SC/ST/OBC कल्याण विभाग"],
  [/\bDepartment\s+of\s+/gi, "विभाग — "],
  [/\bMinistry\s+of\s+/gi, "मंत्रालय — "],
  [/\bDirectorate\s+of\s+/gi, "निदेशालय — "],
];

export function localizeCategory(category: string, language: "hi" | "en"): string {
  const clean = stripVerificationTags(category);
  if (language === "en") return clean;
  return CATEGORY_HI_MAP[clean] || clean;
}

export function localizeDepartment(department: string, language: "hi" | "en"): string {
  const clean = stripVerificationTags(department);
  if (!clean || language === "en") return clean;
  if (EXACT_DEPARTMENT_HI[clean]) return EXACT_DEPARTMENT_HI[clean];

  let out = clean;
  for (const [pattern, replacement] of PHRASE_REPLACEMENTS_HI) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

export function localizeDomicileRule(rule: string, language: "hi" | "en"): string {
  const clean = stripVerificationTags(rule);
  if (!clean || language === "en") return clean;

  if (/^All India/i.test(clean)) {
    return "संपूर्ण भारत (सभी राज्यों और केंद्र शासित प्रदेशों में लागू केंद्रीय योजना — पात्रता शर्तों के अधीन)।";
  }

  let out = clean;
  const domicileRules: Array<[RegExp, string]> = [
    [/\bDelhi\s*\(NCT\)\s*resident\/domicile\b|\bDelhi\s*\(NCT\)\s*domicile\b/gi, "दिल्ली (NCT) के स्थायी निवासी"],
    [/\bDelhi\s*\(NCT\)\s*resident\b/gi, "दिल्ली (NCT) निवासी"],
    [/\bSenior citizen\s*\(60\+\)\s*residing in Delhi\s*\(NCT\)/gi, "दिल्ली (NCT) में रहने वाले वरिष्ठ नागरिक (60+ वर्ष)"],
    [/\bHaryana\s+resident\/domicile\b|\bHaryana\s+resident\b/gi, "हरियाणा निवासी"],
    [/\bUttar\s+Pradesh\s*(?:\(UP\))?\s*resident(?:\/domicile)?\b|\bUP\s+resident(?:\/domicile)?\b/gi, "उत्तर प्रदेश निवासी"],
    [/\bPunjab\s+resident(?:\/domicile)?\b/gi, "पंजाब निवासी"],
    [/\bHaryana\/UP\s+NCR\s+excluded\b/gi, "हरियाणा/यूपी NCR क्षेत्र शामिल नहीं"],
    [/\bnon-NCT\s+NCR\s*(?:schools\s*)?excluded\b|\boutside\s+Delhi\s+NCT\s+excluded\b/gi, "दिल्ली NCT के बाहर के क्षेत्र शामिल नहीं"],
    [/\bGurugram\/Faridabad\/Noida\/Ghaziabad\s+excluded\b/gi, "गुरुग्राम/फरीदाबाद/नोएडा/गाजियाबाद शामिल नहीं"],
    [/\bstudying\s+in\s+recognised\s+Delhi\s+school\b/gi, "मान्यता प्राप्त दिल्ली स्कूल में अध्ययनरत"],
    [/\bGirl\s+student\s+enrolled\s+in\b/gi, "में नामांकित छात्रा"],
    [/\bper\s+scheme\s+terms\b/gi, "योजना शर्तों के अनुसार"],
  ];

  for (const [pattern, replacement] of domicileRules) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

export function localizeIncomeCap(incomeCap: string, language: "hi" | "en"): string {
  const clean = stripVerificationTags(incomeCap);
  if (!clean || language === "en") return clean;

  if (/^Universal\s*\/\s*Free$/i.test(clean)) {
    return "सभी पात्र नागरिकों के लिए निःशुल्क (कोई आय सीमा नहीं)";
  }
  if (/^Free\s+for\s+screened\s+patients$/i.test(clean)) {
    return "जांच किए गए मरीजों के लिए निःशुल्क";
  }

  let out = clean;
  const incomeRules: Array<[RegExp, string]> = [
    [/\bPer\s+official\s+category\s*\/\s*scheme\s+notification\s+criteria\b/gi, "आधिकारिक वर्ग व योजना अधिसूचना के अनुसार"],
    [/\bPer\s+official\s+department\s+notification\s*\/\s*income\s+slab\s+criteria\b/gi, "विभागीय अधिसूचना व आय स्लैब के अनुसार"],
    [/\bPer\s+(?:notified\s+)?scheme\s+notification\b/gi, "नवीनतम योजना अधिसूचना के अनुसार"],
    [/\bper\s+notified\s+scheme\s+norms\b/gi, "(अधिसूचित नियमों के अनुसार)"],
    [/\bNo\s+income\s+limit(?:\s+under\s+70\+\s+framework)?\b/gi, "कोई आय सीमा नहीं"],
    [/\bUp\s+to\s+(₹[\d,]+)\s*\/\s*year\b/gi, "सालाना $1 तक"],
    [/\bAnnual\s+family\s+income\s*(?:up\s+to|<=|<)\s*(₹[\d,]+)\b/gi, "परिवार की वार्षिक आय $1 तक"],
    [/\bFamily\s+(?:annual\s+)?income\s*(?:up\s+to|<=|<)\s*(₹[\d,]+)\s*\/\s*year\b/gi, "परिवार की सालाना आय $1 तक"],
    [/\bFamily\s+(?:annual\s+)?income\s+within\s+notified\s+(?:poverty\s+)?cap\b/gi, "अधिसूचित पारिवारिक आय सीमा के भीतर"],
    [/\bNotified\s+income\s+limit\b/gi, "अधिसूचित आय सीमा"],
    [/\bLow-income\s*\/\s*BPL\s+(?:family\s+)?norms\b|\bBPL\s*\/\s*NFSA\s*\/\s*low-income\s+norms\b/gi, "कम आय / BPL व राशन कार्ड (NFSA) नियम"],
    [/\bAs\s+notified\s+by\s+category\s+and\s+course\s+slab\b/gi, "वर्ग और पाठ्यक्रम के अनुसार अधिसूचित सीमा"],
  ];

  for (const [pattern, replacement] of incomeRules) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

export function localizeFacilitationCenter(center: string, language: "hi" | "en"): string {
  const clean = stripVerificationTags(center);
  if (!clean || language === "en") return clean;

  let out = clean;
  const centerRules: Array<[RegExp, string]> = [
    [/\bCSC\s+Common\s+Service\s+Centre\b/gi, "कॉमन सर्विस सेंटर (CSC)"],
    [/\bCitizen\s+Facilitation\s+Centre\s*\(CFC\)/gi, "नागरिक सुविधा केंद्र (CFC)"],
    [/\bCitizen\s+Facilitation\s+Centre\b/gi, "नागरिक सुविधा केंद्र (CFC)"],
    [/\bCommon\s+Service\s+Centre\b/gi, "कॉमन सर्विस सेंटर (CSC)"],
    [/\bSDM\s+Office\b/gi, "एसडीएम कार्यालय (SDM)"],
    [/\bTehsil\s+Office\b|\bTehsil\b/gi, "तहसील कार्यालय"],
    [/\bGram\s+Panchayat\b/gi, "ग्राम पंचायत"],
    [/\bSchool\s+Nodal\s+Desk\b/gi, "स्कूल नोडल डेस्क"],
    [/\bSchool\s+Office\b/gi, "स्कूल कार्यालय"],
    [/\bCollege\s+Nodal\s+Verification\s+Desk\b/gi, "कॉलेज सत्यापन डेस्क"],
    [/\bUniversity\s+Endorsement\s+Desk\b/gi, "विश्वविद्यालय सत्यापन डेस्क"],
    [/\bEmpanelled\s+Hospital\s+Ayushman\s+Desk\b/gi, "सूचीबद्ध अस्पताल का आयुष्मान डेस्क"],
    [/\bEmpanelled\s+Hospital\s+Kiosk\b/gi, "सूचीबद्ध अस्पताल सहायता केंद्र"],
    [/\bmyScheme\s*\(([^)]+)\)/gi, "myScheme पोर्टल ($1)"],
  ];

  for (const [pattern, replacement] of centerRules) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s{2,}/g, " ").trim();
}
