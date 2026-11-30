import type { Block, Inline } from "@/modules/exports/blocks";

/**
 * Read aloud (docs/CHAT_PARITY.md 17.1, CP-38), the pure part: an answer as the sentences a voice reads, from the same
 * blocks as its downloads (`exports/blocks.ts` `markdownToBlocks`, run by the caller: that module is in the chat's first
 * load, and importing it from the player's own chunk made the bundler split it, +4.4 KB gzip measured):
 * headings, paragraphs, list items and quotes are read; a table and a
 * code block are announced, not read; citation marks ([S1], [W2], [A1]) are left out. Which language the answer is in,
 * and which of the device's own voices reads it (`localService` only: a voice that is not on the device may send the
 * text to the browser's maker). No browser API here: `ui/read-aloud.tsx` speaks; `tests/unit/read-aloud.test.ts`.
 */

export type SpeechLabels = { table: (rows: number, columns: number) => string; code: string };

const CITATIONS = /\s?\[(?:S|W|A)\d{1,3}\]/g;
const clean = (text: string) => text.replace(CITATIONS, "").replace(/\s+/g, " ").trim();
const plain = (parts: Inline[]) => parts.map((p) => p.text).join("");

/** The answer's text as a voice reads it: one entry per heading, paragraph, list item or quote; tables and code announced. */
export function speechText(blocks: Block[], labels: SpeechLabels): string[] {
  return blocks
    .flatMap((block) => {
      switch (block.type) {
        case "heading":
        case "paragraph":
        case "quote":
          return [plain(block.inlines)];
        case "list":
          return block.items.map(plain);
        case "table":
          return [labels.table(block.rows.length, block.header.length)];
        case "code":
          return [labels.code];
        default:
          return [];
      }
    })
    .map(clean)
    .filter(Boolean);
}

/** Words ending with a dot that do not end a sentence ("M. Dupont", "etc. et", "p. ex."). */
const ABBREVIATION = /(?:^|[\s(])(?:\p{L}|M|Mme|Mlle|MM|Dr|Pr|Me|St|Ste|etc|cf|ex|env|p|pp|vol|art|no|n°|e\.g|i\.e|vs|Mr|Mrs|Ms|Prof|Inc|Ltd|Jr|Sr)\.$/u;

/**
 * A text cut into sentences of at most `max` characters: at a sentence's end (not after an abbreviation or inside a
 * number), then a long sentence at its commas, colons and semicolons, then at a space.
 */
export function sentences(text: string, max = 220): string[] {
  const pieces = text.split(/(?<=[.!?…]["»”’)]?)\s+(?=["«“(¡¿]?\s?[\p{Lu}\p{N}])/u);
  const merged: string[] = [];
  for (const piece of pieces) {
    const previous = merged.at(-1);
    if (previous !== undefined && ABBREVIATION.test(previous)) merged[merged.length - 1] = `${previous} ${piece}`;
    else merged.push(piece);
  }
  return merged.flatMap((sentence) => split(sentence.trim(), max)).filter(Boolean);
}

function split(sentence: string, max: number): string[] {
  if (sentence.length <= max) return [sentence];
  const out: string[] = [];
  let current = "";
  for (const part of sentence.split(/(?<=[,;:])\s+/)) {
    if (current && current.length + 1 + part.length > max) {
      out.push(current);
      current = part;
    } else current = current ? `${current} ${part}` : part;
  }
  if (current) out.push(current);
  return out.flatMap((piece) => (piece.length <= max ? [piece] : atSpaces(piece, max)));
}

function atSpaces(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const cut = rest.lastIndexOf(" ", max);
    const at = cut > max / 2 ? cut : max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Everything a voice reads for an answer, sentence by sentence. */
export function speechChunks(blocks: Block[], labels: SpeechLabels, max = 220): string[] {
  return speechText(blocks, labels).flatMap((text) => sentences(text, max));
}

const FRENCH = new Set(["le", "la", "les", "des", "du", "un", "une", "est", "et", "pour", "que", "qui", "dans", "vous", "nous", "pas", "sur", "avec", "au", "aux", "ce", "cette", "il", "elle", "sont", "par", "plus", "mais", "ou", "votre", "vos"]);
const ENGLISH = new Set(["the", "and", "is", "of", "to", "you", "for", "that", "with", "are", "this", "it", "on", "be", "as", "by", "your", "we", "from", "or", "an", "can", "will", "not", "have", "has", "which", "their", "was", "at"]);

/** The language an answer is written in (French or English), from its common words; `fallback` when it cannot tell. */
export function answerLanguage(text: string, fallback: "fr" | "en"): "fr" | "en" {
  let fr = 0;
  let en = 0;
  for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    if (FRENCH.has(word)) fr += 1;
    else if (ENGLISH.has(word)) en += 1;
    if (/[éèêàçùœ]/.test(word)) fr += 0.5;
  }
  return fr === en ? fallback : fr > en ? "fr" : "en";
}

export type VoiceLike = { lang: string; localService: boolean; default: boolean };

/**
 * A voice of the device for `lang` (never one that is not on the device): the person's own region first ("fr-CA" for
 * someone in Quebec), then the system's default voice, then the first one. Null when the device has none.
 */
export function localVoice<V extends VoiceLike>(voices: readonly V[], lang: "fr" | "en", region?: string | null): V | null {
  const base = (value: string) => value.toLowerCase().replace("_", "-");
  const own = voices.filter((v) => v.localService === true && base(v.lang).split("-")[0] === lang);
  const wanted = region ? base(region) : null;
  return own.find((v) => wanted && base(v.lang) === wanted) ?? own.find((v) => v.default) ?? own[0] ?? null;
}
