import { PROVIDER_LIST, type Capability, type ProviderId, type Sensitivity } from "./providers";

/**
 * The one tool registry (Mission 18, docs/ARCHITECTURE.md §A3 "Tool registry"). Every capability Cendr can
 * use — a connected app's (from `providers.ts`) or Cendr's own (memory, attachments, another workflow) —
 * has one descriptor here: its id, who provides it, read or write, what data it touches, what a write does
 * outside (`sensitivity`), the shape of its result and who may use it. Its input schema lives with its
 * executor (`server/inputs.ts`: one zod schema validates the call and tells a model how to call it).
 *
 * Read by: workflow nodes (`workflows/nodes.ts`: a node's sensitivity is its capability's), the chat
 * (`server/chat-tools.ts`: which tools a model may be offered), apps (`agents/definitions.ts`: an app's
 * tools are registered capabilities) and the Plugins page (permissions in plain words). Client-safe: data
 * only, no secret, no schema library.
 */

export type CapabilityProvider = ProviderId | "cendr";

export type CapabilityDescriptor = Capability & {
  provider: CapabilityProvider;
  /** Where Cendr's own capabilities are used besides workflows: "app" = an app's (agent's) tools. */
  usesApp?: boolean;
};

/**
 * Cendr's own capabilities: they need no connection. Memory rights are checked in SQL by their callers
 * (`workflow_match_memory`, `workflow_add_memory_entry`); attachments by the chat's conversation rules.
 */
export const CENDR_CAPABILITIES: CapabilityDescriptor[] = [
  { id: "cendr.memory_search", provider: "cendr", app: "memory", kind: "read", uses: ["workflow"], data: "memory", sensitivity: null, output: { kind: "list", title: "title", text: "content" }, shared: true },
  { id: "cendr.memory_write", provider: "cendr", app: "memory", kind: "write", uses: ["workflow"], data: "memory", sensitivity: "modify", output: { kind: "receipt" }, shared: true },
  { id: "cendr.run_workflow", provider: "cendr", app: "workflows", kind: "write", uses: ["workflow"], data: "workflows", sensitivity: null, output: { kind: "receipt" }, shared: true },
  { id: "cendr.attachments", provider: "cendr", app: "attachments", kind: "read", uses: [], usesApp: true, data: "files", sensitivity: null, output: { kind: "document" }, shared: false },
  // A workflow's result posted into a Cendr conversation its actor takes part in (CHAT_PARITY 17.2). Nothing leaves
  // Cendr: the participants see it like an answer; the rights are checked in SQL (`workflow_post_message`).
  { id: "cendr.conversation_post", provider: "cendr", app: "conversations", kind: "write", uses: ["workflow"], data: "conversations", sensitivity: null, output: { kind: "receipt" }, shared: true },
];

/** Every registered capability: the connected apps' (in catalogue order), then Cendr's own. */
export const CAPABILITIES: CapabilityDescriptor[] = [
  ...PROVIDER_LIST.flatMap((p) => p.capabilities.map((c) => ({ ...c, provider: p.id }))),
  ...CENDR_CAPABILITIES,
];

const BY_ID = new Map(CAPABILITIES.map((c) => [c.id, c]));

export function capabilityDescriptor(id: string): CapabilityDescriptor | undefined {
  return BY_ID.get(id);
}

/**
 * What a step or tool that may use any of these capabilities does outside: one value for all of them
 * (a node that sends through Gmail or Outlook sends either way). Unknown ids count for nothing.
 */
export function sensitivityOf(ids: Iterable<string>): Sensitivity | undefined {
  for (const id of ids) {
    const s = BY_ID.get(id)?.sensitivity;
    if (s) return s;
  }
  return undefined;
}

/** The capabilities the chat may offer a model (a connection's app must still be granted and usable). */
export function chatCapabilities(): CapabilityDescriptor[] {
  return CAPABILITIES.filter((c) => c.provider !== "cendr" && c.uses.includes("chat"));
}
