import { RESULT_KEY } from "./result";

/**
 * What the JSON answer blocks share (quiz and flashcards in `study.ts`, 15.2; form, calculator, timeline and compare,
 * 15.3): the block's JSON read with a size cap, bounded texts, a key for the block in the conversation and a short
 * fingerprint of its text. Pure and light: these readers run in the chat's first load for every answer.
 */

/** A block's text, at most (its JSON). */
export const JSON_BLOCK_MAX = 30_000;

/** A short, stable fingerprint of a block's text (FNV-1a, 32 bits): a result is shown again only on the block it answers. */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A trimmed text of at most `max` characters; "" for a missing optional one; null when it is not one. */
export const text = (value: unknown, max: number, required = true): string | null => {
  if (value === undefined || value === null) return required ? null : "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if ((required && !trimmed) || trimmed.length > max) return null;
  return trimmed;
};

/** A block's inside as a JSON object (null: empty, too long, not JSON, not an object). */
export function parseJsonBlock(inner: string, max: number = JSON_BLOCK_MAX): Record<string, unknown> | null {
  if (!inner.trim() || inner.length > max || !/^\s*\{/.test(inner)) return null;
  try {
    const value: unknown = JSON.parse(inner);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

/** A list of 1 to `max` items (null otherwise). */
export const list = (value: unknown, max: number, min = 1): unknown[] | null => (Array.isArray(value) && value.length >= min && value.length <= max ? value : null);

/**
 * A JSON block whose full check runs in its view and in our server's exports (15.3: a form, a calculator, a timeline),
 * so that check stays out of the chat's first load: its text, and how many items its lists hold (for the shape that
 * holds its place). Null when it is not JSON or a list is missing or empty: the block stays code.
 */
export type JsonBlock = { text: string; items: number };

export function jsonBlock(inner: string, lists: readonly string[]): JsonBlock | null {
  const value = parseJsonBlock(inner);
  let items = 0;
  for (const key of lists) {
    const found = value && list(value[key], 100);
    if (!found) return null;
    items += found.length;
  }
  return { text: inner, items };
}

/** The block's key in the conversation: its own `id`, or one made from its text (`<of>-<fingerprint>`). */
export function blockKey(value: unknown, of: string, print: string): string | null {
  if (value === undefined || value === null || value === "") return `${of}-${print}`;
  return typeof value === "string" && RESULT_KEY.test(value) ? value : null;
}
