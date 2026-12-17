/**
 * Words for patient prints in the patient's language (Hindi, Gujarati), user request 16 Dec 2026.
 *
 * DRAFTS: written by the software team, kept in the masters (CORE "Print words"), to be checked by a
 * native speaker. A clinic can correct any word in Settings > Print words (app_setting "print-words"),
 * which wins over the masters.
 * Medicine names, diagnoses and numbers stay as written; dose lines are turned into the language
 * only when every word in them is known, otherwise the English line is printed.
 */
export type PrintLang = 'en' | 'hi' | 'gu';
export const PRINT_LANGS: { code: PrintLang; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी (Hindi)' },
  { code: 'gu', label: 'ગુજરાતી (Gujarati)' },
];

/**
 * The draft words themselves live in the masters (CORE sheet "Print words", PWD-nnn: kind heading
 * refers to the English heading, kind option to an option code). The server sends them as a map
 * like the clinic corrections, with headings keyed "H:<heading>"; mergePrintWords puts the clinic's
 * corrections on top.
 */
const NUM_WORDS: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', once: '1', twice: '2' };

/** Phrase rules for dose lines; applied in order on the lower-cased line. */
const DOSE_RULES: { re: RegExp; hi: string; gu: string }[] = [
  { re: /\bsos \(as needed\)|\bsos\b|\bas needed\b/g, hi: 'ज़रूरत होने पर', gu: 'જરૂર પડે ત્યારે' },
  { re: /\btaper weekly\b/g, hi: 'हर हफ्ते कम करें', gu: 'દર અઠવાડિયે ઘટાડો' },
  { re: /\b(\d+) times? (?:in )?a day\b/g, hi: 'दिन में $1 बार', gu: 'દિવસમાં $1 વખત' },
  { re: /\beveryday (\d+) times?\b/g, hi: 'रोज़ $1 बार', gu: 'રોજ $1 વખત' },
  { re: /\b(\d+) times?\b/g, hi: '$1 बार', gu: '$1 વખત' },
  { re: /\bevery (\d+) hours?\b/g, hi: 'हर $1 घंटे में', gu: 'દર $1 કલાકે' },
  { re: /\b1 hourly\b/g, hi: 'हर घंटे', gu: 'દર કલાકે' },
  { re: /\b(\d+) hourly\b/g, hi: 'हर $1 घंटे में', gu: 'દર $1 કલાકે' },
  { re: /\bfor (\d+) days?\b/g, hi: '$1 दिन तक', gu: '$1 દિવસ સુધી' },
  { re: /\bfor (\d+) weeks?\b/g, hi: '$1 हफ्ते तक', gu: '$1 અઠવાડિયા સુધી' },
  { re: /\bfor (\d+) months?\b/g, hi: '$1 महीने तक', gu: '$1 મહિના સુધી' },
  { re: /\bin morning & evening\b|\bin morning and evening\b/g, hi: 'सुबह और शाम', gu: 'સવારે અને સાંજે' },
  { re: /\bin (?:the )?evening\b/g, hi: 'शाम को', gu: 'સાંજે' },
  { re: /\bin (?:the )?morning\b/g, hi: 'सुबह', gu: 'સવારે' },
  { re: /\bbefore sleep(?:ing)?(?: at night)?\b/g, hi: 'सोने से पहले', gu: 'સૂતા પહેલાં' },
  { re: /\bat bed ?time\b/g, hi: 'सोते समय', gu: 'સૂતી વખતે' },
  { re: /\bat night\b/g, hi: 'रात को', gu: 'રાત્રે' },
  { re: /\bafter food\b/g, hi: 'खाने के बाद', gu: 'જમ્યા પછી' },
  { re: /\bbefore food\b/g, hi: 'खाने से पहले', gu: 'જમ્યા પહેલાં' },
  { re: /\bwith milk\b/g, hi: 'दूध के साथ', gu: 'દૂધ સાથે' },
  { re: /\bin both eyes?\b/g, hi: 'दोनों आँखों में', gu: 'બંને આંખમાં' },
  // medicine lines written by rxSentence (17 Dec 2026)
  { re: /\bin right eye\b/g, hi: 'दाईं आँख में', gu: 'જમણી આંખમાં' },
  { re: /\bin left eye\b/g, hi: 'बाईं आँख में', gu: 'ડાબી આંખમાં' },
  { re: /\b1 a day\b/g, hi: 'दिन में 1 बार', gu: 'દિવસમાં 1 વખત' },
  { re: /\bevery hour\b/g, hi: 'हर घंटे', gu: 'દર કલાકે' },
  { re: /\bevery (\d+) minutes\b/g, hi: 'हर $1 मिनट में', gu: 'દર $1 મિનિટે' },
  { re: /\(while awake\)/g, hi: '(जागते समय)', gu: '(જાગતા હોય ત્યારે)' },
  { re: /\((\d+) days? each step\), then stop\b/g, hi: '(हर एक $1 दिन), फिर बंद', gu: '(દરેક $1 દિવસ), પછી બંધ' },
  { re: /\bin the afternoon\b/g, hi: 'दोपहर को', gu: 'બપોરે' },
  { re: /\bon alternate days\b/g, hi: 'एक दिन छोड़कर', gu: 'એકાંતરે દિવસે' },
  { re: /\b1 a week\b/g, hi: 'हफ्ते में एक बार', gu: 'અઠવાડિયે એક વાર' },
  { re: /\b2 a week\b/g, hi: 'हफ्ते में दो बार', gu: 'અઠવાડિયે બે વાર' },
  { re: /\bwhen needed\b/g, hi: 'ज़रूरत होने पर', gu: 'જરૂર પડે ત્યારે' },
  { re: /\b1 only\b/g, hi: 'सिर्फ एक बार', gu: 'ફક્ત એક વાર' },
  { re: /\btill next visit\b/g, hi: 'अगली जाँच तक', gu: 'આગલી તપાસ સુધી' },
  { re: /^ ?continue\b/g, hi: 'जारी रखें', gu: 'ચાલુ રાખો' },
  { re: /\bcontinue\b/g, hi: 'जारी रखें', gu: 'ચાલુ રાખો' },
  { re: /\bthen\b/g, hi: 'फिर', gu: 'પછી' },
  { re: /\band\b/g, hi: 'और', gu: 'અને' },
  { re: /\bapply\b/g, hi: 'लगाएँ', gu: 'લગાવો' },
  { re: /\bby mouth\b/g, hi: 'मुँह से', gu: 'મોં વાટે' },
  { re: /\bcapsules?\b/g, hi: 'कैप्सूल', gu: 'કેપ્સ્યુલ' },
  { re: /\bsachets?\b/g, hi: 'पाउच', gu: 'પાઉચ' },
  { re: /\bpuffs?\b/g, hi: 'पफ', gu: 'પફ' },
  { re: /\bsprays?\b/g, hi: 'स्प्रे', gu: 'સ્પ્રે' },
  { re: /\bin a day\b|\ba day\b|\bdaily\b/g, hi: 'रोज़', gu: 'રોજ' },
  { re: /\beveryday\b|\bevery day\b/g, hi: 'रोज़', gu: 'રોજ' },
  { re: /\bdrops?\b/g, hi: 'बूंद', gu: 'ટીપું' },
  { re: /\btab(?:let)?s?\b/g, hi: 'गोली', gu: 'ગોળી' },
  { re: /\bteaspoons?\b/g, hi: 'चम्मच', gu: 'ચમચી' },
  { re: /\bweekly\b/g, hi: 'हफ्ते में एक बार', gu: 'અઠવાડિયે એક વાર' },
  { re: /\bat\b/g, hi: '', gu: '' },
];

/**
 * A dose or instruction line in the patient's language, or null when a word is not known
 * (then the English line is printed).
 */
export function translateDose(text: string, lang: PrintLang): string | null {
  if (lang === 'en') return text;
  let s = ` ${text.toLowerCase().replace(/1\/2/g, '½').replace(/\s+/g, ' ').trim()} `;
  s = s.replace(/\b(one|two|three|four|five|six|once|twice)\b/g, (w) => NUM_WORDS[w]!);
  for (const r of DOSE_RULES) s = s.replace(r.re, r[lang]);
  s = s.replace(/[-–,]/g, ' ').replace(/\s+/g, ' ').trim();
  // anything still in English letters (other than ml / am / pm / times like 10:00) means a word we do not know
  const leftover = s.replace(/\b(ml|am|pm)\b/g, '').match(/[a-z]{2,}/);
  return leftover ? null : s;
}

/** Clinic corrections of print words: option code (or heading text) -> words per language. */
export type PrintWordOverrides = Record<string, { hi?: string; gu?: string }>;

/** Fields whose words are printed for the patient (the Print words screen lists these). */
export const PRINT_WORD_FIELDS = ['RX-02', 'RX-07', 'RX-09', 'RX-04', 'RX-05', 'ADV-01', 'ADV-02', 'ADV-04', 'ADV-06', 'SX-01', 'SX-02', 'DX-01'];

/** Masters drafts with the clinic's corrections on top (per language). */
export function mergePrintWords(drafts: PrintWordOverrides | undefined, own: PrintWordOverrides | undefined): PrintWordOverrides {
  const out: PrintWordOverrides = { ...(drafts ?? {}) };
  for (const [k, v] of Object.entries(own ?? {})) out[k] = { ...out[k], ...Object.fromEntries(Object.entries(v).filter(([, w]) => w)) };
  return out;
}

/**
 * Words for one option in a language: the words map (masters drafts with clinic corrections on top,
 * see mergePrintWords), then dose rules, then English.
 */
export function printWord(code: string | null, english: string, lang: PrintLang, words?: PrintWordOverrides, field?: string): string {
  if (lang === 'en' || !code) return english;
  const w = words?.[code]?.[lang];
  if (w) return w;
  if (field === 'RX-02' || field === 'RX-07') return translateDose(english, lang) ?? english;
  return english;
}

/** A heading in a language, from the words map (key "H:<heading>"), else English. */
export function printHeading(text: string, lang: PrintLang, words?: PrintWordOverrides): string {
  if (lang === 'en') return text;
  return words?.[`H:${text}`]?.[lang] || text;
}
