import { searchKey } from "@/lib/search";
import type { CapabilityDescriptor } from "./capabilities";
import type { Sensitivity } from "./providers";

/**
 * Connected apps in the chat (Mission 18), the parts shared by the server and the conversation's screen:
 * what an answer read from an app (cited like Source Proof), the writes it proposed (confirmed by the
 * person on a card), and the dynamic selection of what a model is offered for one message. Pure; no secret.
 */

/** One thing an answer read from an app, numbered [A1]… in what the model received. */
export type PluginSource = {
  n: number;
  provider: string;
  app: string;
  capability: string;
  /** The connected account (an e-mail, a workspace), as the provider names it. */
  account: string | null;
  title: string;
  date: string | null;
  /** Where to open it in the app (provider's own address), when it gave one. */
  link: string | null;
  /** The start of what was read (an e-mail's preview, a file's first lines). */
  excerpt: string | null;
  /** The answer cites it ([A1]). */
  cited: boolean;
};

export type PluginActionStatus = "pending" | "running" | "done" | "failed" | "cancelled" | "expired";

/** A write proposed in an answer: what the card shows its requester (nobody else sees it). */
export type PluginActionView = {
  id: string;
  /** The answer it hangs on (null: a card on a meeting). */
  messageId: string | null;
  provider: string;
  app: string;
  capability: string;
  sensitivity: Sensitivity | null;
  account: string | null;
  /** Exactly what will be sent, field by field; `spans`: what Hide finds sensitive (blurred until clicked). */
  fields: { key: string; value: string; spans: { start: number; end: number; category: string }[] }[];
  status: PluginActionStatus;
  /** After it ran: where to see it in the app. */
  link: string | null;
  error: string | null;
  expiresAt: string;
};

/** The app an answer is reading right now (shown while it waits). */
export type AppActivity = { app: string; capability: string; status: "running" | "done" };

/** Cited app items ("[A2]"), in order of first appearance. */
export function citedApps(text: string, available: number): number[] {
  const seen: number[] = [];
  for (const m of text.matchAll(/\[A(\d{1,2})\]/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= available && !seen.includes(n)) seen.push(n);
  }
  return seen;
}

// ─── Dynamic selection: only what this message may need ──────────────────────

const MAIL = "e-?mails?|mails?|courriels?|messagerie|inbox|boite de reception|boite mail|brouillons?|drafts?";
const CALENDAR = "agenda|calendrier|calendar|rendez-vous|rdv|reunions?|meetings?|evenements?|events?|planning|disponibilites?|dispos?|creneaux?|invitations?";
const FILES = "fichiers?|files?|documents?|docs?|dossiers?|pdf|contrats?|tableurs?|spreadsheets?|sheets?|presentations?|word|excel|powerpoint";
const CHANNELS = "canal|canaux|channels?|fils?|threads?|equipe|team";

/** Words (accents folded, lower case) that point at each app; the app's own name always counts. */
const APP_WORDS: Record<string, RegExp> = {
  gmail: new RegExp(`\\b(${MAIL}|gmail|google)\\b`),
  outlook: new RegExp(`\\b(${MAIL}|outlook|microsoft|office)\\b`),
  calendar: new RegExp(`\\b(${CALENDAR}|google)\\b`),
  outlook_calendar: new RegExp(`\\b(${CALENDAR}|outlook|microsoft|office)\\b`),
  drive: new RegExp(`\\b(${FILES}|drive|google)\\b`),
  onedrive: new RegExp(`\\b(${FILES}|onedrive|sharepoint|microsoft|office)\\b`),
  teams: new RegExp(`\\b(${CHANNELS}|teams|microsoft)\\b`),
  slack: new RegExp(`(\\b(${CHANNELS}|slack)\\b|#[a-z0-9_-]{2,})`),
  notion: new RegExp(`\\b(notion|pages?|wiki|notes?|${FILES})\\b`),
  canva: new RegExp(`\\b(canva|designs?|visuels?|affiches?|maquettes?|bannieres?|presentations?)\\b`),
  sim_mail: new RegExp(`\\b(${MAIL})\\b`),
  sim_files: new RegExp(`\\b(${FILES})\\b`),
  sim_chat: new RegExp(`(\\b(${CHANNELS})\\b|#[a-z0-9_-]{2,})`),
};

/** A request to make something leave Cendr (send, post, create, schedule…): writes are offered only then. */
const WRITE_WORDS =
  /\b(envoie|envoies|envoyer|envoyez|envoi|send|publie|publier|publiez|poste|poster|postez|post|ecris|ecrire|ecrivez|redige|rediger|redigez|write|draft|brouillon|cree|creer|creez|create|ajoute|ajouter|add|planifie|planifier|programme|programmer|schedule|invite|inviter|reponds|repondre|reply|partage|partager|share)\b/;

/** At most this many capabilities are described to a model for one message (each costs input tokens). */
export const MAX_OFFERED = 8;

/**
 * The capabilities relevant to this message, among those the person may use: the apps the message points
 * at (by name or by what they hold: e-mails, agenda, files, channels…), reads always, writes only when the
 * message asks to send, post or create. Deterministic rules, no model call. Nothing relevant: nothing is
 * described (the model can still ask for the full list with the tool's "list").
 */
export function selectCapabilities(text: string, available: Pick<CapabilityDescriptor, "id" | "app" | "kind">[], max = MAX_OFFERED): string[] {
  const folded = searchKey(text);
  const wantsWrite = WRITE_WORDS.test(folded);
  const apps = new Set(available.map((c) => c.app).filter((app) => (APP_WORDS[app] ?? new RegExp(`\\b${app}\\b`)).test(folded)));
  const ids: string[] = [];
  for (const c of available) {
    if (ids.length >= max) break;
    if (apps.has(c.app) && (c.kind === "read" || wantsWrite) && !ids.includes(c.id)) ids.push(c.id);
  }
  return ids;
}
