"use client";

import type * as React from "react";
import { editPlanSchema } from "../edit-plan";
import { EditPlanView } from "./edit-plan-view";

/**
 * A Video Editor answer's ```editplan block: drawn as cuts and texts once it is a valid plan, otherwise
 * `children` (the code as written). Loaded on demand by the chat's answer blocks
 * (`conversations/ui/blocks/answer-block.tsx`, `lazyBlock`): the plan's check needs zod, which is not part of
 * the chat's first load.
 */
export default function EditPlanBlock({ data, children }: { data: { text: string }; children: React.ReactNode }) {
  const plan = parseEditPlan(data.text);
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
