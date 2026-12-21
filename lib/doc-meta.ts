/**
 * Zero-JSON document holder/qualifier/family classifier.
 */
export type DocumentHolderId =
  | "self" | "parents" | "parents_child" | "both_spouses" | "spouse" | "mother_husband"
  | "bride" | "groom" | "child" | "family" | "nominee_heir" | "deceased" | "entity";

export interface DocumentMeta {
  key: string;
  baseFamily: string;
  holder: DocumentHolderId;
  qualifiers: string[];
}

const M: [string, RegExp][] = [
  ["aadhaar_self", /^(?:आधार कार्ड|aadhaar(?: card)?|(?:महिला|विद्यार्थी) का आधार कार्ड|(?:applicant woman's|student's) aadhaar card|(?:vendor|victim) aadhaar(?:\/id)?)$/],
  ["aadhaar_parents_child", /^(?:बच्ची और माता|पुत्री और|aadhaar cards of (?:girl|dau)|worker & child aadhaar)/],
  ["aadhaar_family", /^(?:परिवार के सभी सदस्यों|aadhaar cards of all|all family.*aadhaar|family aadhaar)/],
  ["aadhaar_60plus", /^(?:60\+ age.*aadhaar|aadhaar (?:\(60\+\)|& age proof \(60\+\)))$/],
  ["aadhaar_delhi_domicile", /^(?:beneficiary )?aadhaar & delhi (?:domicile|residence proof)$/],
  ["aadhaar_delhi_address", /^(?:consumer )?aadhaar & delhi address/],
  ["aadhaar_or_id", /^(?:आधार कार्ड या मतदाता|aadhaar (?:card or voter|\/ ?valid id|card \/ valid id|\/ id))$/],
  ["bank_self", /^(?:बैंक खाता पासबुक|बचत बैंक खाता विवरण|savings bank account|bank (?:account|passbook|account passbook|passbook \(where dbt used\)))$/],
  ["bank_npci_dbt", /^(?:बैंक पासबुक.*एनपीसीआई|bank passbook.*npci|aadhaar-seeded bank)/],
  ["domicile_self", /^(?:निवास प्रमाण पत्र|residence \/ domicile cert)/],
  ["domicile_delhi", /^delhi (?:residence(?:\/domicile)?|domicile|address) proof$/],
  ["domicile_punjab", /^(?:पंजाब (?:स्थायी )?निवास|punjab (?:permanent )?(?:residen|domicil))/],
  ["income_self", /^(?:आय प्रमाण पत्र|income certificate)$/],
  ["income_family", /^(?:पारिवारिक आय प्रमाण पत्र|family income (?:certificate|proof))$/],
  ["income_delhi", /^delhi income cert/],
  ["income_self_decl", /^(?:आय प्रमाण पत्र \/ स्व|income (?:certificate \/ self-)?decl)/],
  ["ration_family", /^(?:राशन कार्ड या परिवार|ration card (?:or family|\/ nfsa)|परिवार पहचान दस्त|family identity)/],
  ["ration_ppp", /^(?:परिवार पहचान|parivar pehchan) पत्र \(ppp|^parivar pehchan patra \(ppp/],
  ["ration_bpl", /^(?:बीपीएल राशन|bpl ration|राशन कार्ड \(बीपीएल|ration card \(bpl)/],
  ["caste_self", /^(?:जाति प्रमाण पत्र \(यदि लागू हो\)|caste certificate(?: \(if applicable\))?)$/],
  ["disability_40pct", /(?:सीएमओ|cmo|udid card \/ disab).*40%/],
  ["mobile_self", /^(?:मोबाइल नंबर|(?:active |registered )?mobile(?: number)?)$/],
  ["mobile_aadhaar_linked", /^(?:आधार से लिंक मोबाइल|aadhaar-linked mobile)/],
  ["photo_self", /^(?:पासपोर्ट साइज फोटो|(?:passport[- ]size )?photo(?:graph)?|passport photo)$/],
  ["age_self", /^(?:आयु प्रमाण पत्र(?: \/ वोटर कार्ड)?|age proof(?: certificate| \/ voter id card))$/],
  ["marriage_proof_spouses", /^(?:शादी का कार्ड|wedding inv|marriage invitation\/cert)/],
  ["death_husband", /^husband's death cert.*(?:divorce|income)/],
  ["death_deceased", /^(?:death cert|breadwinner's death|deceased's death)/],
  ["dbocwwb_deceased", /^deceased .*dbocwwb/],
  ["marksheet_prev", /^(?:पिछली कक्षा|previous class marksheet|educational marksheets)/],
  ["bonafide_self", /^(?:संस्थान का बोनाफाइड|bonafide|school (?:enrol|admission))/],
  ["dbocwwb_self", /^(?:active )?dbocwwb(?: reg.*)? card$/],
  ["land_records_self", /भूमि के|जमीन का मालिकाना|land (?:records|ownership)|khatauni|land cultivation/],
  ["project_dpr_self", /^(?:परियोजना रिपोर्ट|project report)/],
  ["mcp_card", /^(?:एमसीपी कार्ड|mcp )/],
  ["electricity_bill_self", /^(?:बिजली बिल|electricity (?:bill \/ home|ca number))/],
];

const CK = new Set(M.map(([k]) => k));
const H: [DocumentHolderId, RegExp][] = [
  ["both_spouses", /both spouses|पति-पत्नी|joint bank|marriage (?:reg|inv)|शादी का कार्ड/],
  ["mother_husband", /mother & husband|माता और पति/],
  ["parents_child", /(?:girl child|daughter|worker|बच्ची|पुत्री).*?(?:parent|father|guard|child|माता-पिता|पिता)/],
  ["parents", /parents?'|parent\/guard|mother's widow|माता-पिता|माता\/पिता|अभिभावक/],
  ["bride", /bride|दुल्हन|कन्या/],
  ["groom", /groom|वर का आयु/],
  ["spouse", /spouse|husband|पति का|जीवनसाथी/],
  ["nominee_heir", /nominee|next-of-kin|victim\/heir|नॉमिनी|वारिस/],
  ["deceased", /deceased|breadwinner|death certificate|मृतक/],
  ["entity", /founders'|promoters'/],
  ["family", /all family|\bfamily\b|परिवार|पारिवारिक|राशन|\bration\b|nfsa|bpl|बीपीएल|ppp|children|46,080/],
  ["child", /girl |daughters|child|birth certificate & aadhaar|पुत्रियों|बच्ची|छात्रा का आधार|\bmcp\b|एमसीपी/],
];
const Q: [string, RegExp][] = [
  ["npci_dbt", /npci|seeded|एनपीसीआई/],
  ["aadhaar_linked", /aadhaar[- ]linked|आधार से लिंक मोबाइल/],
  ["punjab_domicile", /punjab|पंजाब/],
  ["up_domicile", /uttar pradesh|उत्तर प्रदेश/],
  ["residency_3yr", /3[- ]?ye?a?r|3 वर्ष/],
  ["residency_5yr", /5[- ]?ye?a?rs?|5 वर्ष/],
  ["residency_10yr", /10[- ]?yr|10 वर्ष/],
  ["age_18plus", /18\+|18 years|18 वर्ष|bride's birth/],
  ["age_21plus", /21 (?:years|वर्ष)/],
  ["age_58plus", /58 (?:years|वर्ष)/],
  ["age_60plus", /60\+|60plus/],
  ["age_70plus", /70\+/],
  ["cmo_40pct", /40%|cmo|medical board|सीएमओ|40pct/],
  ["mla_gazetted", /mp\/mla|विधायक|राजपत्रित/],
  ["self_attested", /decl|affid|स्व-घोषणा|शपथ/],
  ["tehsildar", /tehsildar|तहसीलदार/],
  ["sdm", /\bsdm\b/],
  ["bpl_nfsa", /\b(?:bpl|nfsa)\b|अंत्योदय|बीपीएल/],
  ["ppp_verified", /\bppp\b|पीपीपी/],
  ["income_cap", /<=₹|< ₹60|46,080|3 lakh|अधिकतम ₹3/],
  ["six_months", /6 months|6 महीने/],
  ["original_copy", /original current/],
  ["delhi_board", /marksheets from delhi/],
  ["personal_account", /personal bank/],
  ["cbdc", /cbdc/],
  ["emergency_relaxed", /emergency/],
];
const F: [string, RegExp][] = [
  ["bank", /bank|passbook|बैंक|पासबुक/],
  ["domicile", /domicile|residen|निवास/],
  ["income", /income|आय(?!ु)/],
  ["ration", /\bration\b|ppp|राशन|परिवार पहचान/],
  ["caste", /caste|जाति/],
  ["disability", /disabil|udid|दिव्यांग/],
  ["mobile", /mobile|मोबाइल/],
];

export function inferDocumentMeta(rawDoc: string): DocumentMeta {
  const norm = (rawDoc || "").trim().toLowerCase();
  const s = norm.startsWith("doc::") ? norm.slice(5) : norm;
  const isC = CK.has(norm);
  let key = isC ? norm : `doc::${s}`;
  if (!isC) for (const [k, re] of M) if (re.test(s)) { key = k; break; }

  const p = isC ? norm.replace(/_/g, " ") : s;
  let holder: DocumentHolderId =
    key === "aadhaar_parents_child" ? "parents_child" :
    key === "marriage_proof_spouses" ? "both_spouses" :
    key === "death_husband" ? "spouse" :
    key.endsWith("_deceased") ? "deceased" : "self";
  if (holder === "self") for (const [h, re] of H) if (re.test(p)) { holder = h; break; }

  const qualifiers: string[] = [];
  if ((/delhi|दिल्ली/.test(p) && /domicile|residen|address|electricity|income|sc cert|sc\/st|victim\/heir/.test(p)) || key === "aadhaar_delhi_address") {
    qualifiers.push("delhi_domicile");
  }
  for (const [q, re] of Q) if (re.test(p)) qualifiers.push(q);

  let baseFamily = "other";
  if (/aadhaar|आधार/.test(p) && !/npci|seeded|एनपीसीआई|aadhaar[- ]linked|आधार से लिंक मोबाइल/.test(p)) baseFamily = "aadhaar";
  else for (const [f, re] of F) if (re.test(p)) { baseFamily = f; break; }

  return { key, baseFamily, holder, qualifiers };
}
