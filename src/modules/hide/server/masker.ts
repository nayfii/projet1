import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { readPages } from "@/lib/supabase/pages";
import {
  AUTO_CATEGORIES,
  DEFAULT_AUTO_CATEGORIES,
  DEFAULT_MODES,
  HIDE_MODES,
  isAutoCategory,
  PLACEHOLDER_PATTERN,
  placeholderPrefix,
  type HideCategory,
  type HideCounts,
  type HideSettings,
  type Span,
} from "../categories";
import { detectSensitive, type DetectionLists } from "../detect";
import { applyPlaceholders, canonicalValue, protectValues, restorePlaceholders, StreamRestorer } from "../mask";
import { decryptValue, encryptValue, valueHash } from "./crypto";
import { assignPlaceholders, loadCompanyLists } from "./store";

/** The company's defaults (members can read them: the mode control starts from them). SQL `hide_settings`. */
export async function getHideSettings(supabase: UserClient, companyId: string): Promise<HideSettings> {
  const { data } = await supabase.rpc("hide_settings", { p_company: companyId });
  return hideSettingsFrom(data);
}

/** A row of `hide_settings` (also read inside the chat screen's `chat_page_data`) as the settings; the defaults without one. */
export function hideSettingsFrom(value: Json | null | undefined): HideSettings {
  const row = value as { default_modes: string[]; auto_categories: string[] } | null | undefined;
  if (!row) return { defaultModes: DEFAULT_MODES, autoCategories: DEFAULT_AUTO_CATEGORIES };
  return {
    defaultModes: HIDE_MODES.filter((m) => row.default_modes.includes(m)),
    autoCategories: row.auto_categories.filter(isAutoCategory).sort((a, b) => AUTO_CATEGORIES.indexOf(a) - AUTO_CATEGORIES.indexOf(b)),
  };
}

/** Lists used for detection, for this person: clients they cannot access are masked as plain terms. */
export async function loadDetectionLists(supabase: UserClient, ctx: MemberContext): Promise<DetectionLists> {
  const accessible = await readPages((from, to) => supabase.from("clients").select("id").eq("company_id", ctx.active.companyId).order("id").range(from, to));
  return loadCompanyLists(ctx.active.companyId, new Set(accessible.map((c) => c.id)));
}

export type MaskItem = { text: string; spans: Span[] };

export type Masker = {
  detect(text: string): Span[];
  /** Masks several texts at once; new values get the next placeholders of their category. */
  mask(items: MaskItem[]): Promise<{ masked: string; counts: HideCounts }[]>;
  restore(text: string): string;
  /** Replaces every value already protected in this conversation by its placeholder (facts, passages). */
  protect(text: string): string;
  /** `only`: restore just these placeholders (group conversations: those the model was shown); others are made inert. */
  restorer(only?: ReadonlySet<string>): StreamRestorer;
};

/** A client's short name stands for the client: "Atlas" and "Atlas Conseil" are one placeholder, one value. */
function wholeNames(lists: DetectionLists): (category: HideCategory, value: string) => string {
  const names = new Map(lists.terms.flatMap((t) => (t.short && t.aliasOf ? [[canonicalValue(t.category, t.term), t.aliasOf] as const] : [])));
  return (category, value) => (category === "client" ? (names.get(canonicalValue(category, value)) ?? value) : value);
}

/**
 * Masker for a conversation: placeholders are stable for the whole conversation and stored
 * (encrypted) on the server, so later turns, other models and regenerated answers stay consistent.
 * Throws HideUnavailableError when HIDE_ENCRYPTION_KEY is missing.
 */
export async function createConversationMasker(conversationId: string, lists: DetectionLists): Promise<Masker> {
  const placeholders = new Map<string, string>(); // value hash → placeholder
  const values = new Map<string, string>(); // placeholder → real value
  const absorb = (rows: Awaited<ReturnType<typeof assignPlaceholders>>) => {
    for (const r of rows) {
      placeholders.set(r.valueHash, r.placeholder);
      if (!values.has(r.placeholder)) values.set(r.placeholder, decryptValue(r.ciphertext));
    }
  };
  absorb(await assignPlaceholders(conversationId, []));
  const whole = wholeNames(lists);
  const hashOf = (category: HideCategory, value: string) => valueHash(conversationId, category, canonicalValue(category, whole(category, value)));

  return {
    detect: (text) => detectSensitive(text, lists),
    async mask(items) {
      const missing = new Map<string, { category: HideCategory; value: string }>();
      for (const item of items) {
        for (const s of item.spans) {
          const value = whole(s.category, item.text.slice(s.start, s.end));
          const hash = hashOf(s.category, value);
          if (!placeholders.has(hash) && !missing.has(hash)) missing.set(hash, { category: s.category, value });
        }
      }
      if (missing.size > 0) {
        absorb(await assignPlaceholders(conversationId, [...missing].map(([hash, m]) => ({ category: m.category, hash, ciphertext: encryptValue(m.value) }))));
      }
      return items.map((item) => applyPlaceholders(item.text, item.spans, (category, value) => placeholders.get(hashOf(category, value)) ?? `[${placeholderPrefix(category)}_0]`));
    },
    restore: (text) => restorePlaceholders(text, values),
    protect: (text) => protectValues(text, values),
    restorer: (only) => (only ? new StreamRestorer(new Map([...values].filter(([placeholder]) => only.has(placeholder))), true) : new StreamRestorer(values)),
  };
}

/** Masker for a one-off AI task outside any conversation (e.g. promotion): nothing is stored. */
export function createEphemeralMasker(lists: DetectionLists): Masker {
  const placeholders = new Map<string, string>();
  const values = new Map<string, string>();
  const counters = new Map<HideCategory, number>();
  const whole = wholeNames(lists);
  return {
    detect: (text) => detectSensitive(text, lists),
    async mask(items) {
      return items.map((item) =>
        applyPlaceholders(item.text, item.spans, (category, found) => {
          const value = whole(category, found);
          const key = `${category}:${canonicalValue(category, value)}`;
          let placeholder = placeholders.get(key);
          if (!placeholder) {
            counters.set(category, (counters.get(category) ?? 0) + 1);
            placeholder = `[${placeholderPrefix(category)}_${counters.get(category)}]`;
            placeholders.set(key, placeholder);
            values.set(placeholder, value);
          }
          return placeholder;
        }),
      );
    },
    restore: (text) => restorePlaceholders(text, values),
    protect: (text) => protectValues(text, values),
    restorer: (only) => new StreamRestorer(only ? new Map([...values].filter(([placeholder]) => only.has(placeholder))) : values),
  };
}

/**
 * Real values of a conversation's placeholders, to restore an AI task's output (e.g. memory
 * suggestions): only those that appear in `shown`, the texts the task sent to the model (read with
 * the person's own rights). A placeholder from history the person cannot see is never restored.
 */
export async function conversationValues(conversationId: string, shown: string[]): Promise<Map<string, string>> {
  const visible = new Set(shown.flatMap((text) => [...text.matchAll(PLACEHOLDER_PATTERN)].map((m) => m[0])));
  const values = new Map<string, string>();
  if (visible.size === 0) return values;
  for (const r of await assignPlaceholders(conversationId, [])) {
    if (visible.has(r.placeholder)) values.set(r.placeholder, decryptValue(r.ciphertext));
  }
  return values;
}
