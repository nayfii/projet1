import "server-only";
import { z } from "zod";

/**
 * The input schema of every connected-app capability (the tool registry's "inputs", Mission 18): one zod
 * schema per capability id, used twice — by its executor, which validates every call whoever makes it (a
 * workflow step, the memory's file picker, the chat), and by the chat, which tells a model how to call it
 * (`toolSignature`, from the same schema). A capability without a schema here cannot run.
 */

const email = z.object({
  to: z.array(z.email()).min(1).max(20).describe("recipients' e-mail addresses"),
  subject: z.string().trim().min(1).max(250),
  body: z.string().min(1).max(20_000).describe("plain text"),
});
const search = z.object({
  query: z.string().trim().max(200).default("").describe("words to search; empty: the latest"),
  limit: z.number().int().min(1).max(25).default(10),
});
const range = z.object({
  from: z.iso.datetime({ offset: true }).optional().describe("ISO date-time; default now"),
  to: z.iso.datetime({ offset: true }).optional(),
  limit: z.number().int().min(1).max(50).default(20),
});
const event = z.object({
  title: z.string().trim().min(1).max(250),
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
  description: z.string().max(5000).optional(),
  attendees: z.array(z.email()).max(50).default([]),
});
const fileRef = z.object({ id: z.string().min(1).max(300).describe("the id from a search result") });
const none = z.object({});

export const CAPABILITY_INPUTS: Record<string, z.ZodType> = {
  "gmail.search": search,
  "gmail.draft": email,
  "gmail.send": email,
  "calendar.events": range,
  "calendar.create_event": event,
  "drive.search": search,
  "drive.read": fileRef,
  "outlook.search": search,
  "outlook.draft": email,
  "outlook.send": email,
  "outlook_calendar.events": range,
  "outlook_calendar.create_event": event,
  "onedrive.search": search,
  "onedrive.read": fileRef,
  "teams.channels": none,
  "teams.post": z.object({ teamId: z.string().min(1).max(200), channelId: z.string().min(1).max(200), text: z.string().min(1).max(20_000) }),
  "slack.channels": none,
  "slack.read": z.object({ channel: z.string().min(1).max(50).describe("channel id"), limit: z.number().int().min(1).max(100).default(30) }),
  "slack.post": z.object({ channel: z.string().min(1).max(50).describe("channel id"), text: z.string().min(1).max(30_000) }),
  "notion.search": search,
  "notion.read": fileRef,
  "notion.create_page": z.object({ parentPageId: z.string().min(1).max(100), title: z.string().trim().min(1).max(200), text: z.string().max(20_000).default("") }),
  "canva.designs": search,
  "canva.create": z.object({ title: z.string().trim().min(1).max(255), type: z.enum(["doc", "presentation", "whiteboard"]).default("presentation") }),
  "canva.export": z.object({ designId: z.string().min(1).max(100), format: z.enum(["pdf", "png"]).default("pdf") }),
  // The simulated provider of the automated tests (`simulated.ts`).
  "sim_mail.search": search,
  "sim_mail.send": email,
  "sim_files.search": search,
  "sim_files.read": fileRef,
  "sim_chat.channels": none,
  "sim_chat.post": z.object({ channel: z.string().min(1).max(50).describe("channel id"), text: z.string().min(1).max(5_000) }),
};

/** A capability's input, validated (throws a ZodError, which the single door turns into "validation"). */
export function parseInput<T = Record<string, unknown>>(capabilityId: string, input: unknown): T {
  const schema = CAPABILITY_INPUTS[capabilityId];
  if (!schema) throw new Error(`no input schema for ${capabilityId}`);
  return schema.parse(input) as T;
}

/** The order of a capability's fields (a stored input loses it: the database sorts JSON keys). */
export function inputFields(capabilityId: string): string[] {
  const schema = CAPABILITY_INPUTS[capabilityId];
  return schema instanceof z.ZodObject ? Object.keys(schema.shape) : [];
}

/** Whether a value would be accepted (the chat checks a proposed write before showing it). */
export function checkInput(capabilityId: string, input: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; fields: string[] } {
  const schema = CAPABILITY_INPUTS[capabilityId];
  if (!schema) return { ok: false, fields: [] };
  const parsed = schema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data as Record<string, unknown> };
  return { ok: false, fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? "")))].filter(Boolean) };
}

type JsonProperty = {
  type?: string | string[];
  enum?: unknown[];
  format?: string;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  items?: JsonProperty;
  description?: string;
  default?: unknown;
};

/**
 * A capability's input in one compact line for a model, from its schema: `{query?: string ≤200 (words to
 * search…), limit?: integer 1–25}`. Fewer tokens than the full JSON Schema, the same information.
 */
export function toolSignature(capabilityId: string): string {
  const schema = CAPABILITY_INPUTS[capabilityId];
  if (!schema) return "{}";
  const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as { properties?: Record<string, JsonProperty>; required?: string[] };
  const required = new Set(json.required ?? []);
  const fields = Object.entries(json.properties ?? {}).map(([key, p]) => `${key}${required.has(key) ? "" : "?"}: ${typeLabel(p)}${p.description ? ` (${p.description})` : ""}`);
  return `{${fields.join(", ")}}`;
}

function typeLabel(p: JsonProperty): string {
  if (p.enum) return p.enum.map((v) => JSON.stringify(v)).join("|");
  const type = Array.isArray(p.type) ? p.type.join("|") : (p.type ?? "any");
  if (type === "array") return `${p.items ? typeLabel(p.items) : "any"}[]`;
  if (type === "string" && p.format === "date-time") return "date-time";
  if (type === "string" && p.format === "email") return "email";
  if (type === "string" && p.maxLength) return `string ≤${p.maxLength}`;
  if ((type === "integer" || type === "number") && p.minimum !== undefined && p.maximum !== undefined) return `${type} ${p.minimum}–${p.maximum}`;
  return type;
}
