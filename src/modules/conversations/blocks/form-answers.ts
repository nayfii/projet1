import { readNumber } from "./typed-number";
import type { Form, FormField } from "./form";
import { RESULT_LIMITS } from "./result";

/**
 * What a person writes in a form of an answer (`form.ts`, step 15.3), checked in the page before it is posted:
 * required fields, numbers, dates, the choices of a select, lengths. The filled form is then posted as their message
 * (a block result: these lines are its details); our server checks the result's own bounds again
 * (`chatRequestSchema.result`) and Hide masks it like anything they type. Pure: used by the form's view and tests.
 */

export const FORM_VALUE_LIMITS = { short: 500, long: 4_000 } as const;

export type FieldProblem = "required" | "number" | "date" | "option" | "long";

/** A real calendar day written as the date field gives it (2026-03-01). */
export const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/** What is wrong with a field's value, or null. */
export function fieldProblem(field: FormField, typed: string): FieldProblem | null {
  const value = typed.trim();
  if (!value) return field.required ? "required" : null;
  if (value.length > (field.type === "textarea" ? FORM_VALUE_LIMITS.long : FORM_VALUE_LIMITS.short)) return "long";
  if (field.type === "number" && readNumber(value) === null) return "number";
  if (field.type === "date" && !isDay(value)) return "date";
  if (field.type === "select" && !field.options.includes(value)) return "option";
  return null;
}

/** Every field's problem (null for a good one). */
export const formProblems = (form: Form, values: readonly string[]) => form.fields.map((field, i) => fieldProblem(field, values[i] ?? ""));

/**
 * The filled form as plain text, one field a line ("Client : Acme"; a long text on the lines after its label,
 * indented); `empty` stands for a field left empty. Null when it is longer than a result's details may be.
 */
export function formDetails(form: Form, values: readonly string[], words: { line: (label: string, value: string) => string; empty: string }): string | null {
  const details = form.fields
    .map((field, i) => {
      const value = (values[i] ?? "").trim().replace(/\r\n/g, "\n");
      if (!value.includes("\n")) return words.line(field.label, value || words.empty);
      return `${words.line(field.label, "").trimEnd()}\n${value.replace(/^/gm, "  ")}`;
    })
    .join("\n");
  return details.length > RESULT_LIMITS.details ? null : details;
}

/** How many fields were filled. */
export const filledCount = (values: readonly string[]) => values.filter((v) => v.trim()).length;
