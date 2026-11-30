/**
 * Scheduled tasks from the chat (CHAT_PARITY 17.2): does this message ask for something to be done again and
 * again ("chaque lundi à 8 h, résume…", "tous les jours", "every Friday")? Rules only, like `images/intent.ts`:
 * regular expressions on the text, no model, nothing sent anywhere. A match is an offer (the "Planifier" card),
 * never an action: the person reads the time, the request, the model and where the result goes, then decides.
 *
 * What it understands maps to the schedule trigger (`nodes.ts` `trigger.schedule`): every hour, every day, from
 * Monday to Friday, every week on a day, with a time ("à 8 h", "à 17 h 30", "at 9am"; "le matin" 08:00, "le soir"
 * 18:00). A recurrence without a request ("Tous les jours fériés sont chômés", "le lundi de Pâques") or a question
 * about how to do it ("comment envoyer un rapport chaque lundi ?") is not a scheduled task.
 */

export type ScheduleFrequency = "hourly" | "daily" | "weekdays" | "weekly";

export type ScheduleIntent = {
  frequency: ScheduleFrequency;
  /** "HH:MM", in the company's time zone (none for every hour). */
  time: string | null;
  /** 0 (Sunday) … 6, for a weekly schedule. */
  weekday: number | null;
  /** What to do each time: the message without its recurrence and time. */
  request: string;
};

/** Lower case, accents removed: the same length as the text, so positions stay valid. */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .normalize("NFC")
    .toLowerCase();

const DAYS: Record<string, number> = {
  dimanche: 0,
  lundi: 1,
  mardi: 2,
  mercredi: 3,
  jeudi: 4,
  vendredi: 5,
  samedi: 6,
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};
const DAY = "(dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi|sunday|monday|tuesday|wednesday|thursday|friday|saturday)";

/** Each recurrence and what it means. Order matters: the most specific first. */
const RULES: { re: RegExp; frequency: ScheduleFrequency; time?: string }[] = [
  { re: /\b(?:toutes les heures|chaque heure|every hour|each hour|hourly)\b/, frequency: "hourly" },
  {
    re: /\b(?:du lundi au vendredi|en semaine|(?:chaque|tous les|les) jours? (?:ouvres?|ouvrables?)|every weekday|each weekday|on weekdays|weekdays|monday (?:to|through) friday)\b/,
    frequency: "weekdays",
  },
  // "Chaque lundi", "every Friday"; plural for "tous les lundis", "on Fridays" ("on Friday" alone is one Friday).
  { re: new RegExp(`\\b(?:chaque|every|each)\\s+${DAY}\\b|\\b(?:tous les|on)\\s+${DAY}s\\b`), frequency: "weekly" },
  { re: /\b(?:chaque matin|tous les matins|every morning|each morning)\b/, frequency: "daily", time: "08:00" },
  { re: /\b(?:chaque soir|tous les soirs|every evening|each evening|every night)\b/, frequency: "daily", time: "18:00" },
  // "Tous les jours fériés" is a fact about holidays, not a wish.
  { re: /\b(?:chaque jour|tous les jours(?! feries?)|quotidiennement|every day|each day|daily)\b/, frequency: "daily" },
  { re: /\b(?:chaque semaine|toutes les semaines|hebdomadairement|every week|each week|weekly)\b/, frequency: "weekly" },
];

/** A time: "à 8 h", "à 8h30", "à 17 h 30", "à 08:00", "vers 9 heures", "at 9", "at 5:30 pm", "9am", "à midi". */
const TIME_FR = /\b(?:a|vers|des)\s+(\d{1,2})\s*(?:h|heures?|:)\s*(\d{2})?\b/;
const TIME_EN = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?=\W|$)|\bat\s+(\d{1,2})(?::(\d{2}))?\b/;
const NOON = /\b(?:a midi|at noon|at midday)\b/;
/** Asking how to do it, or a habit described: not a wish to schedule. */
const HOW_TO = /\b(?:comment|pourquoi|explique|how (?:to|do|can i)|why|is it possible to|est-il possible de|chaque fois|a chaque fois|every time|each time)\b/;
/** A request: an instruction, or a polite ask ("peux-tu", "can you"). */
const REQUEST =
  /\b(?:envoie|envoyer|resume|resumer|prepare|preparer|fais|faire|donne|donner|rappelle|rappeler|genere|generer|ecris|ecrire|redige|rediger|liste|lister|propose|proposer|verifie|verifier|cherche|chercher|analyse|analyser|compile|dresse|trouve|calcule|cree|creer|publie|partage|montre|recapitule|synthetise|surveille|fais-moi|envoie-moi|donne-moi|rappelle-moi|j'aimerais|je voudrais|je veux|peux-tu|pourrais-tu|tu peux|merci de|send|summari[sz]e|prepare|give|remind|generate|write|draft|list|propose|check|find|analy[sz]e|compile|create|make|post|share|show|track|monitor|tell|update|report|i want|i'd like|i would like|can you|could you|please)\b/;

function clock(hours: number, minutes: number): string | null {
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function findTime(t: string): { time: string; start: number; end: number } | null {
  const noon = NOON.exec(t);
  if (noon) return { time: "12:00", start: noon.index, end: noon.index + noon[0].length };
  const fr = TIME_FR.exec(t);
  if (fr) {
    const time = clock(Number(fr[1]), Number(fr[2] ?? 0));
    if (time) return { time, start: fr.index, end: fr.index + fr[0].length };
  }
  const en = TIME_EN.exec(t);
  if (en) {
    let hours = Number(en[1] ?? en[4]);
    const minutes = Number(en[2] ?? en[5] ?? 0);
    const meridiem = en[3]?.replace(/\./g, "");
    if (meridiem === "pm" && hours < 12) hours += 12;
    if (meridiem === "am" && hours === 12) hours = 0;
    const time = clock(hours, minutes);
    if (time) return { time, start: en.index, end: en.index + en[0].length };
  }
  return null;
}

/** "Chaque lundi à 8 h, résume les ventes." → weekly, Monday, 08:00, "Résume les ventes." */
export function scheduleIntent(text: string): ScheduleIntent | null {
  // Composed first: folding then keeps every position of the text (an "é" stays one character).
  const raw = text.normalize("NFC").trim();
  if (!raw || raw.length > 2000) return null;
  const t = fold(raw);
  if (HOW_TO.test(t) || !REQUEST.test(t)) return null;
  let found: { frequency: ScheduleFrequency; time?: string; weekday: number | null; start: number; end: number } | null = null;
  for (const rule of RULES) {
    const m = rule.re.exec(t);
    if (!m) continue;
    const day = m[1] ?? m[2];
    found = { frequency: rule.frequency, time: rule.time, weekday: rule.frequency === "weekly" ? (day ? DAYS[day] : 1) : null, start: m.index, end: m.index + m[0].length };
    break;
  }
  if (!found) return null;
  const at = found.frequency === "hourly" ? null : findTime(t);
  const cut = [{ start: found.start, end: found.end }, ...(at ? [at] : [])].sort((a, b) => b.start - a.start);
  let request = raw;
  for (const c of cut) request = `${request.slice(0, c.start)} ${request.slice(c.end)}`;
  request = request
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^[\s,.;:–—-]+|[\s,;:–—-]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (request.length < 3) request = raw;
  return {
    frequency: found.frequency,
    time: found.frequency === "hourly" ? null : (at?.time ?? found.time ?? "08:00"),
    weekday: found.weekday,
    request: request.charAt(0).toUpperCase() + request.slice(1),
  };
}
