import "server-only";
import type { TurnArtifact } from "@/modules/conversations/system-prompt";
import { composeEdit, openArtifactIn, selectionIn, selectionOf, type ArtifactRef, type ArtifactSelection, type OpenArtifact, type PassageRange } from "../edit";

/**
 * The artifact a chat turn works on (docs/CHAT_PARITY.md CP-22, step 16.2), for `conversations/server/chat-service.ts`:
 * found in the history this person sees here (their session read it: RLS; in a group, from the shared starting point
 * only), never trusted from the browser. An artifact or a passage that is not there is ignored.
 */
export type ArtifactTurn = { open: OpenArtifact; selection: ArtifactSelection | null };

type Row = { id: string; seq: number; author_type: string; content: string; masked_content: string | null };
/** Anything that puts placeholders back over the values Hide protects in this conversation (`Masker.protect`). */
type Protect = ((text: string) => string) | null;

const shared = (rows: Row[], from: number) => rows.filter((r) => r.seq >= from);

/** The artifact open in the workspace (and the passage selected in it), as the request names it. */
export function openedArtifact(rows: Row[], from: number, request: ArtifactRef & { selection?: PassageRange }): ArtifactTurn | null {
  const open = openArtifactIn(shared(rows, from), request);
  if (!open) return null;
  return { open, selection: request.selection ? selectionOf(open, request.selection) : null };
}

/** Regenerate: the passage the person's question carries, when its artifact is still there unchanged. */
export function selectionTurn(rows: Row[], from: number, question: string | undefined): ArtifactTurn | null {
  const asked = question ? selectionIn(question) : null;
  if (!asked) return null;
  const open = openArtifactIn(shared(rows, from), asked.selection.ref);
  const again = open ? selectionOf(open, asked.selection.range) : null;
  return open && again && again.passage === asked.selection.passage ? { open, selection: again } : null;
}

/** What this turn's context says of it: what the model already read in that message (masked), placeholders kept. */
export function turnArtifact(turn: ArtifactTurn, protect: Protect): TurnArtifact {
  const { view, latest } = turn.open;
  const shield = (text: string) => (protect ? protect(text) : text);
  return { kind: view.kind, id: shield(view.id), title: shield(view.title), latest, selection: turn.selection !== null };
}

/**
 * Once the answer is written: its new passage put back in place, as the artifact in full — what people see (the
 * values restored) and what a model reads next (the passage's surroundings protected again, the header as the model
 * read it). Null when the answer holds no finished passage block: it is kept as written.
 */
export function passageComposer(turn: ArtifactTurn, protect: Protect): ((shown: string, model: string) => { shown: string; model: string } | null) | null {
  const selection = turn.selection;
  if (!selection) return null;
  const { artifact, view } = turn.open;
  const before = artifact.body.slice(0, selection.range.start);
  const after = artifact.body.slice(selection.range.end);
  return (shown, model) => {
    const forPeople = composeEdit(shown, { header: artifact, before, after });
    if (forPeople === null) return null;
    const shield = (text: string) => (protect ? protect(text) : text);
    const forModel = composeEdit(model, { header: { kind: view.kind, key: view.id, title: shield(view.title), lang: view.lang }, before: shield(before), after: shield(after) });
    return { shown: forPeople, model: forModel ?? forPeople };
  };
}
