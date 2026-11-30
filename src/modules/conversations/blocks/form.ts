import type { FieldType } from "@/modules/agents/definitions";
import { blockKey, fingerprint, isObject, list, parseJsonBlock, text } from "./json";

/**
 * Forms in answers (docs/CHAT_PARITY.md CP-13, step 15.3): a ```form block holding JSON, checked here by hand with
 * bounds (pure and light: the chat's first load reads every answer's blocks).
 *
 *     ```form
 *     {"id": "brief", "title": "Brief de campagne", "fields": [
 *       {"label": "Client", "type": "text", "required": true},
 *       {"label": "Budget (€)", "type": "number"},
 *       {"label": "Canal", "type": "select", "options": ["E-mail", "LinkedIn"]},
 *       {"label": "Lancement", "type": "date"},
 *       {"label": "Notes", "type": "textarea"}
 *     ], "submit": "Envoyer le brief"}
 *     ```
 *
 * The field kinds are the app forms' (`agents/definitions.ts`: text, textarea, select) plus number and date. The
 * person fills it in the page; the filled form is posted as their next message (a block result, `result.ts`, read
 * as plain text "Label : value" by people and models), masked by Hide like anything they type, and the AI continues
 * (in a group, only when the message mentions it). The values are checked by `form-answers.ts` in the page.
 */

export const FORM_FIELD_TYPES = ["text", "textarea", "select", "number", "date"] as const satisfies readonly (Extract<FieldType, "text" | "textarea" | "select"> | "number" | "date")[];
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

export const FORM_LIMITS = { fields: 12, title: 120, label: 80, options: 20, option: 80, submit: 40 } as const;
/** The kind of result a filled form is posted as: the one result the AI answers (`chatRequestSchema`). */
export const FORM_RESULT = "form";

export type FormField = { label: string; type: FormFieldType; required: boolean; options: string[] };
export type Form = { key: string; title: string; fields: FormField[]; submit: string; fingerprint: string };

/** A ```form block's inside, checked (null: it stays code). */
export function readForm(inner: string): Form | null {
  const value = parseJsonBlock(inner);
  const items = value && list(value.fields, FORM_LIMITS.fields);
  if (!value || !items) return null;
  const print = fingerprint(inner.trim());
  const key = blockKey(value.id, "form", print);
  const title = text(value.title, FORM_LIMITS.title, false);
  const submit = text(value.submit, FORM_LIMITS.submit, false);
  if (key === null || title === null || submit === null) return null;
  const fields: FormField[] = [];
  for (const item of items) {
    if (!isObject(item)) return null;
    const label = text(item.label, FORM_LIMITS.label);
    const type = (item.type ?? "text") as FormFieldType;
    if (label === null || !FORM_FIELD_TYPES.includes(type) || (item.required !== undefined && typeof item.required !== "boolean")) return null;
    const options = type === "select" ? (list(item.options, FORM_LIMITS.options) ?? []).map((o) => text(o, FORM_LIMITS.option)) : [];
    if ((type === "select" && !options.length) || options.some((o) => o === null) || new Set(options).size !== options.length) return null;
    fields.push({ label, type, required: item.required === true, options: options as string[] });
  }
  if (new Set(fields.map((f) => f.label.toLowerCase())).size !== fields.length) return null;
  return { key, title, fields, submit, fingerprint: print };
}

/**
 * A form in the Word and PDF exports: a printable form — each field's label (* when required), then dots to fill in,
 * or the choices of a select as boxes to tick (ASCII: the PDF's standard fonts have no ballot box).
 */
export const formAsMarkdown = (form: Form) =>
  form.fields
    .map((f) => `**${f.label}**${f.required ? " \\*" : ""}\n\n${f.type === "select" ? f.options.map((o) => `[ ] ${o}`).join("    ") : ".".repeat(f.type === "textarea" ? 90 : 40)}`)
    .join("\n\n");
