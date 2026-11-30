import type { AgentRunReport } from "@/modules/agents/run-report";
import type { AppActivity, PluginActionView, PluginSource } from "@/modules/integrations/chat";
import type { RoutingInfo, StreamModel, SuggestedColleague, WebSource } from "./stream-events";
import type { SourceProof } from "@/modules/memory/types";
import type { HideCounts, Span } from "@/modules/hide/categories";
import type { Confrontation } from "@/modules/confronter/types";
import type { LearningState, MemoryTrace } from "@/modules/memory/types";
import type { Artifact } from "@/modules/artifacts/parse";
import type { AnswerBlock } from "./blocks/registry";
import type { BlockResult } from "./blocks/result";
import type { ResearchState } from "@/modules/research/types";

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
  /** What the answer read from connected apps (Mission 18), cited items marked. */
  appSources?: PluginSource[];
  /** Writes the answer proposed, waiting for (or past) the viewer's confirmation: their own only. */
  appActions?: PluginActionView[];
  /** An app's run (Mission 23): what it did, in words, under its answer. */
  agentRun?: AgentRunReport | null;
  /** While streaming here: the connected app being read. */
  appActivity?: AppActivity | null;
  /** While streaming here: the model is searching the web. */
  searching?: boolean;
  /** While streaming here: an image is being made. */
  imaging?: boolean;
  /** While streaming here: a deep research's searches and report (CHAT_PARITY 17.4). */
  research?: ResearchState | null;
  /** Confronter: this answer is the synthesis of a confrontation. */
  confrontation: Confrontation | null;
  /** Context Gateway: what memory the model received for this answer (ids only), null when none. */
  memory?: MemoryTrace | null;
  /** What this answer taught the client's memory (its learning job), null when nothing is learned. */
  learning?: LearningState | null;
  /** Posted by a scheduled task (a workflow's "Publier dans une conversation", CHAT_PARITY 17.2); `test`: from a test. */
  scheduled?: { workflowId: string; name: string; test: boolean } | null;
};

/** Images go to the model as images, documents as their text, videos (Video Editor) as a short description only. */
export type AttachmentKind = "image" | "document" | "video";

/**
 * A message as typed parts (docs/CHAT_PARITY.md CP-02, step 14.2), derived from its stored text by one pure function
 * (`partsOf`, `conversations/parts.ts`): nothing new is stored, every model writes and reads the same text. `raw` is
 * the exact text a part came from: the parts' `raw`, joined, give the message's text back.
 */
export type MessagePart =
  | { type: "text"; raw: string }
  /** `index`: its position among the message's artifacts, as the download route counts them. */
  | { type: "artifact"; raw: string; artifact: Artifact; index: number }
  /** Any other registered block (chart, ready-to-send card, composition, edit plan). */
  | { type: "block"; raw: string; block: Exclude<AnswerBlock, { id: "artifact" | "result" }> }
  /** What a person did with an interactive block (a quiz's score…), posted as their message. */
  | { type: "result"; raw: string; result: BlockResult }
  | { type: "attachment"; attachment: TimelineMessage["attachments"][number] }
  | { type: "web"; source: WebSource };
