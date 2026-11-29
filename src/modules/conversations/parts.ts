import { readArtifact } from "@/modules/artifacts/parse";
import { fencesIn } from "./blocks/fences";
import { readBlock } from "./blocks/registry";
import { RESULT_LANGUAGE, resultForModel } from "./blocks/result";
import type { MessagePart, TimelineMessage } from "./types";

/**
 * A message's typed parts (docs/CHAT_PARITY.md CP-02, step 14.2): its text cut at the registered blocks it holds —
 * artifacts, other answer blocks, block results — in order, then its files and the web pages it relies on when
 * they are given. Derived from the stored text with the artifact parser's own scanner and rules
 * (`blocks/fences.ts`, `artifacts/parse.ts`): only closed blocks are parts (a block still being written stays
 * text), ordinary code stays inside the text, and an artifact's `index` is the one its download uses.
 * Pure: the same in the browser and on our server, whichever model wrote the message.
 */
export function partsOf(content: string, extras: { attachments?: TimelineMessage["attachments"]; webSources?: TimelineMessage["webSources"] } = {}): MessagePart[] {
  const parts: MessagePart[] = [];
  let at = 0;
  let artifacts = 0;
  for (const fence of fencesIn(content)) {
    if (!fence.closed) break;
    const block = readBlock(fence.lang, fence.inner, { closed: true, info: fence.info });
    if (!block) continue;
    if (fence.start > at) parts.push({ type: "text", raw: content.slice(at, fence.start) });
    const raw = content.slice(fence.start, fence.end);
    if (block.id === "artifact") parts.push({ type: "artifact", raw, artifact: readArtifact(block.data.kind, block.data.raw, block.data.info), index: artifacts++ });
    else if (block.id === "result") parts.push({ type: "result", raw, result: block.data });
    else parts.push({ type: "block", raw, block });
    at = fence.end;
  }
  if (at < content.length) parts.push({ type: "text", raw: content.slice(at) });
  for (const attachment of extras.attachments ?? []) parts.push({ type: "attachment", attachment });
  for (const source of extras.webSources ?? []) parts.push({ type: "web", source });
  return parts;
}

/** A quick look before reading the parts: most messages hold no result. */
const MAY_HOLD_RESULT = new RegExp(`(?:\`{3,}|~{3,})[ \\t]*${RESULT_LANGUAGE}\\b`);

/**
 * A person's message as the next model reads it, whichever model answers: each block result as one compact text
 * (`resultForModel`), everything else as written (an artifact in full, so the model can change it). Used by the
 * single context builder (`context.ts`).
 */
export function textForModel(content: string): string {
  if (!MAY_HOLD_RESULT.test(content)) return content;
  return partsOf(content)
    .map((part) => (part.type === "result" ? resultForModel(part.result) : "raw" in part ? part.raw : ""))
    .join("");
}
