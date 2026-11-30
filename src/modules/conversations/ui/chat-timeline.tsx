"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowDownIcon, GitBranchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/form";
import type { RenderKind } from "@/modules/render/formats";
import type { LearningState } from "@/modules/memory/types";
import type { Colleague } from "@/modules/collaboration/server/queries";
import type { PersonToken } from "@/modules/collaboration/mentions";
import type { ConfrontationProgress } from "@/modules/confronter/types";
import type { TimelineMessage } from "../types";
import { MessageItem, TimelineBusyContext, type PeopleLookup } from "./message-item";
import type { PickerModel } from "./model-picker";

/**
 * The conversation's timeline (CHAT_PARITY 14.3): the messages and what each one offers (regenerate, edit,
 * Confronter, Who Can Help, learning), the banners above them and the empty state. The actions are one
 * stable object given by the chat page: a new action is one more field here and in `TimelineRow`.
 */
export type TimelineActions = {
  regenerate: (message: TimelineMessage, choice?: string) => void;
  invite: (userId: string) => void;
  confront: (question: TimelineMessage) => void;
  learning: (messageId: string, state: LearningState) => void;
  edit: (message: TimelineMessage, text: string) => void;
  /**
   * "Charger les messages précédents": the page before the oldest message loaded. `onLoaded` runs with the messages
   * added, in the same update as them (so the timeline shows its part of them in one draw); false when nothing came.
   */
  loadEarlier: (onLoaded: (loaded: TimelineMessage[]) => void) => Promise<boolean>;
};

type MemoryTargets = React.ComponentProps<typeof MessageItem>["memoryTargets"];
type RenderInfo = { kind: RenderKind; attachments: TimelineMessage["attachments"] } | null;

/**
 * A long conversation first draws its latest messages (enough to fill a screen or two: drawing more made the
 * page's first task long, PERFORMANCE_BASELINE §4 item 5), then this many more each time the person asks. The page
 * sends the newest 100 (`TIMELINE_PAGE`); once they are all shown, the same control loads the 100 before them.
 */
const TIMELINE_WINDOW = 20;
const TIMELINE_STEP = 60;

/**
 * The conversation's messages. Memoised: typing in the input, the Hide check or the header do not
 * draw it again; only new messages, a streamed word, or a change of rights do.
 */
export const ChatTimeline = React.memo(function ChatTimeline({
  messages,
  liveId,
  busy,
  models,
  memoryTargets,
  conversationId,
  meId,
  participantKey,
  colleagues,
  confrontProgress,
  renderInfo,
  people,
  group,
  myToken,
  editable,
  actions,
  olderNotLoaded,
}: {
  messages: TimelineMessage[];
  liveId: string | null;
  busy: boolean;
  models: PickerModel[];
  memoryTargets: MemoryTargets;
  conversationId: string | null;
  meId: string;
  participantKey: string;
  colleagues: Colleague[];
  confrontProgress: Record<string, ConfrontationProgress>;
  renderInfo: RenderInfo;
  people: PeopleLookup;
  group: boolean;
  myToken: PersonToken | null;
  editable: boolean;
  actions: TimelineActions;
  olderNotLoaded: number;
}) {
  const t = useTranslations("chat");
  const lastAnswerId = [...messages].reverse().find((m) => m.role === "assistant")?.id;
  const lastIsAnswer = messages.at(-1)?.role === "assistant";
  // The messages the conversation opened with are there at once; the ones added afterwards come in.
  const [openedWith] = React.useState(() => new Set(messages.map((m) => m.id)));
  // Earlier messages loaded on request are history too: they do not come in.
  const [loadedEarlier, setLoadedEarlier] = React.useState<ReadonlySet<string>>(() => new Set());
  // A long conversation opens on its latest messages; earlier ones are drawn when the person asks
  // (those already loaded at once; then the page before them, fetched). New messages always show.
  const [shownFrom, setShownFrom] = React.useState(() => Math.max(0, messages.length - TIMELINE_WINDOW));
  const start = Math.min(shownFrom, Math.max(0, messages.length - TIMELINE_WINDOW));
  const [loading, setLoading] = React.useState(false);
  // One control, kept as the same button (the keyboard stays on it): show the earlier messages already loaded, or
  // load the page before them. The reading position stays: the scroller is anchored to its end, so what is added
  // above the messages read does not move them.
  const showEarlier = async () => {
    if (loading) return;
    if (start > 0) {
      setShownFrom(Math.max(0, start - TIMELINE_STEP));
      return;
    }
    setLoading(true);
    await actions.loadEarlier((loaded) => {
      setLoadedEarlier((known) => new Set([...known, ...loaded.map((m) => m.id)]));
      setShownFrom(Math.max(0, loaded.length - TIMELINE_STEP));
    });
    setLoading(false);
  };
  // The question a "Confronter" button refers to: the message itself, or the latest question before it.
  const questions: (TimelineMessage | undefined)[] = [];
  let lastQuestion: TimelineMessage | undefined;
  for (const m of messages) {
    if (m.role === "user") lastQuestion = m;
    questions.push(lastQuestion);
  }
  return (
    <TimelineBusyContext.Provider value={busy}>
      <div className="space-y-8">
        {start > 0 || olderNotLoaded > 0 ? (
          <div className="flex justify-center">
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              data-testid="earlier-messages"
              aria-disabled={loading || undefined}
              aria-busy={loading || undefined}
              onClick={() => void showEarlier()}
            >
              {loading ? <Spinner /> : null}
              {start > 0 ? t("earlierMessages", { count: start }) : t("loadEarlier")}
            </Button>
          </div>
        ) : null}
        {messages.slice(start).map((m, offset) => (
          <TimelineRow
            key={m.id}
            message={m}
            entrance={!openedWith.has(m.id) && !loadedEarlier.has(m.id)}
            question={questions[start + offset]}
            live={m.id === liveId}
            isLastAnswer={m.id === lastAnswerId && lastIsAnswer}
            // Only the last answer's buttons depend on it (Regenerate); the others read the context.
            busy={busy && m.id === lastAnswerId}
            models={models}
            memoryTargets={memoryTargets}
            conversationId={conversationId}
            meId={meId}
            participantKey={participantKey}
            colleagues={colleagues}
            confrontProgress={confrontProgress[m.id]}
            renderInfo={renderInfo}
            people={people}
            group={group}
            myToken={myToken}
            editable={editable}
            actions={actions}
          />
        ))}
      </div>
    </TimelineBusyContext.Provider>
  );
});

/**
 * One message of the timeline. Memoised with stable props (the message object is replaced only when it
 * changes, the actions object never is): while an answer streams, only that answer is drawn again, not
 * the 20–60 messages above it (PERFORMANCE_BASELINE §4 item 2).
 */
const TimelineRow = React.memo(function TimelineRow({
  message: m,
  entrance,
  question,
  live,
  isLastAnswer,
  busy,
  models,
  memoryTargets,
  conversationId,
  meId,
  participantKey,
  colleagues,
  confrontProgress,
  renderInfo,
  people,
  group,
  myToken,
  editable,
  actions,
}: {
  message: TimelineMessage;
  entrance: boolean;
  /** The question a "Confronter" button refers to: the message itself, or the latest question before it. */
  question: TimelineMessage | undefined;
  live: boolean;
  isLastAnswer: boolean;
  busy: boolean;
  models: PickerModel[];
  memoryTargets: MemoryTargets;
  conversationId: string | null;
  meId: string;
  participantKey: string;
  colleagues: Colleague[];
  confrontProgress: ConfrontationProgress | undefined;
  renderInfo: RenderInfo;
  people: PeopleLookup;
  group: boolean;
  myToken: PersonToken | null;
  editable: boolean;
  actions: TimelineActions;
}) {
  // Hidden while an answer is written (TimelineBusyContext), without drawing the message again.
  const canConfront = conversationId && question && question.id !== "pending-user" && question.content.trim();
  // Who Can Help: colleagues not here yet who may join (access to the linked client).
  const participantIds = new Set(participantKey ? participantKey.split(",") : []);
  return (
    <MessageItem
      message={m}
      entrance={entrance}
      live={live}
      isLastAnswer={isLastAnswer}
      busy={busy}
      models={models}
      onRegenerate={(choice) => actions.regenerate(m, choice)}
      memoryTargets={memoryTargets}
      conversationId={conversationId}
      meId={meId}
      invitable={m.suggestedColleagues.filter((c) => !participantIds.has(c.userId) && colleagues.some((x) => x.userId === c.userId))}
      onInvite={(userId) => actions.invite(userId)}
      onConfront={canConfront ? () => actions.confront(question) : undefined}
      confrontProgress={confrontProgress}
      onLearning={(state) => actions.learning(m.id, state)}
      onEdit={editable && m.role === "user" && (!m.author || m.author.id === meId) && !m.id.startsWith("pending") ? (text) => actions.edit(m, text) : undefined}
      render={renderInfo}
      people={people}
      group={group}
      myToken={myToken}
      pdfAsked={m.role === "assistant" && /\bpdf\b/i.test(question?.content ?? "")}
    />
  );
});

/** At the top of the sender's copy after a transfer: where it comes from, and what each side sees. */
export function CopyBanner({ copyOf }: { copyOf: { toName: string | null; at: string } }) {
  const tCollab = useTranslations("collaboration");
  const format = useFormatter();
  const date = format.dateTime(new Date(copyOf.at), { dateStyle: "long" });
  return (
    <div role="note" className="mb-8 flex items-start gap-3 glass-standard rounded-xl border px-4 py-3 text-[13px] text-muted-foreground">
      <GitBranchIcon className="mt-0.5 size-4 shrink-0 text-brand" />
      <p>{copyOf.toName ? tCollab("copyBanner", { name: copyOf.toName, date }) : tCollab("copyBannerUnknown", { date })}</p>
    </div>
  );
}

/** A new conversation: one question, centred above the message box (its suggestions sit below it). */
export function EmptyChat() {
  const t = useTranslations("chat");
  return (
    <div className="flex flex-col items-center pb-7 text-center">
      <h2 className="text-[26px] font-medium tracking-[-0.02em] sm:text-[28px]">{t("emptyTitle")}</h2>
    </div>
  );
}

/** Above the message box once the person scrolled up: back to the newest message. */
export function JumpToLatest({ onJump }: { onJump: () => void }) {
  const t = useTranslations("chat");
  return (
    <div className="pointer-events-none relative h-0">
      <button
        type="button"
        data-testid="jump-to-latest"
        aria-label={t("jumpToLatest")}
        title={t("jumpToLatest")}
        onClick={onJump}
        className="pointer-events-auto absolute -top-14 left-1/2 flex size-9 -translate-x-1/2 items-center justify-center rounded-full border bg-card text-muted-foreground shadow-md transition-colors hover:text-foreground animate-message-in"
      >
        <ArrowDownIcon className="size-4" />
      </button>
    </div>
  );
}
