"use client";

import type * as React from "react";
import { editPlanSchema } from "../edit-plan";
import { EditPlanView } from "./edit-plan-view";

/**
 * A Video Editor answer's ```editplan block: drawn as cuts and texts once it is a valid plan, otherwise
 * `children` (the code as written, e.g. while it is still streaming). Loaded on demand by the chat's
 * Markdown (React.lazy): the plan's check needs zod, which is not part of the chat's first load.
 */
export default function EditPlanBlock({ text, children }: { text: string; children: React.ReactNode }) {
  const plan = parseEditPlan(text);
  return plan ? <EditPlanView plan={plan} /> : <>{children}</>;
}

function parseEditPlan(text: string) {
  try {
    const parsed = editPlanSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
