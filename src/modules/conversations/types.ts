import type { RoutingInfo, StreamModel, SuggestedColleague, WebSource } from "./stream-events";
import type { SourceProof } from "@/modules/memory/types";
import type { HideCounts, Span } from "@/modules/hide/categories";
import type { Confrontation } from "@/modules/confronter/types";
import type { LearningState, MemoryTrace } from "@/modules/memory/types";

/** A message as shown in the conversation timeline (server and browser). */
export type TimelineMessage = {
  id: string;
  seq: number;
  role: "user" | "assistant";
  content: string;
  status: "streaming" | "complete" | "error" | "stopped";
  errorCode: string | null;
  createdAt: string;
  author: { id: string; name: string | null } | null;
  /** `fallbackFrom`: another model stood in for the one chosen (failover, Mission 09). */
  model: StreamModel | null;
  routing: RoutingInfo | null;
  /** Oldest messages left out of the AI context because the conversation was too long. */
  omittedMessages: number;
  /** `generated`: an image the assistant made (shown in the answer). */
  attachments: { id: string; filename: string; kind: AttachmentKind; truncated: boolean; generated?: boolean }[];
  /** Source Proof: memory passages the answer cited (only those the viewer may still read). */
  sources: SourceProof[];
  /** Hide: exactly what the AI received (user message) or wrote (answer), when it differs from `content`. */
  maskedContent: string | null;
  /** Hide: what was masked in a user message and its files, per category. */
  hideCounts: HideCounts | null;
  /** Hide: where the protected values are in a user message (shown struck through in green). */
  hideSpans: Span[];
  /** Group conversation: the answer used only what every participant can see, and that was less. */
  contextLimited: boolean;
  /** Who Can Help: colleagues the answer suggests asking. */
  suggestedColleagues: SuggestedColleague[];
  /** Web pages the answer relies on (the provider's web search). */
  webSources: WebSource[];
  /** While streaming here: the model is searching the web. */
  searching?: boolean;
  /** While streaming here: an image is being made. */
  imaging?: boolean;
  /** Confronter: this answer is the synthesis of a confrontation. */
  confrontation: Confrontation | null;
  /** Context Gateway: what memory the model received for this answer (ids only), null when none. */
  memory?: MemoryTrace | null;
  /** What this answer taught the client's memory (its learning job), null when nothing is learned. */
  learning?: LearningState | null;
};

/** Images go to the model as images, documents as their text, videos (Video Editor) as a short description only. */
export type AttachmentKind = "image" | "document" | "video";
