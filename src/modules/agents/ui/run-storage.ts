import type { AttachmentKind } from "@/modules/conversations/types";
import type { Span } from "@/modules/hide/categories";

/**
 * How a tool run hands its first message to the conversation screen. Kept apart from the form so the
 * chat can read it without loading the form and its checks (PERFORMANCE_BASELINE §4 item 6).
 */

/** Key under which the first message of a run waits for the conversation screen to send it. */
export const RUN_STORAGE_PREFIX = "tool-run:";

/** What waits for the conversation screen: the filled form and the files already uploaded with it. */
export type PendingRun = {
  message: string;
  attachments: { id: string; filename: string; kind: AttachmentKind; truncated: boolean; text?: string; spans?: Span[] }[];
};
