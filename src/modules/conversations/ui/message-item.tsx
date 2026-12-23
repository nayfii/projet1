"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import {
  AlertCircleIcon,
  BookmarkPlusIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  FilmIcon,
  GlobeIcon,
  ImageIcon,
  PencilIcon,
  RefreshCwIcon,
  ScaleIcon,
  ShieldCheckIcon,
  SparklesIcon,
  UserPlusIcon,
  UsersIcon,
  Volume2Icon,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { modelDisplay } from "@/modules/providers/catalog";
import { PROVIDER_ERROR_CODES, type ProviderErrorCode } from "@/modules/providers/types";
import { cn } from "@/lib/utils";
import type { AttachmentKind, TimelineMessage } from "../types";
import type { RenderKind } from "@/modules/render/formats";

type RenderProps = { kind: RenderKind; attachments: { id: string; filename: string; kind: AttachmentKind }[] };
import type { SuggestedColleague } from "../stream-events";
import { Markdown } from "./markdown";
import type { PickerModel } from "./model-picker";
import { ModelName, ProviderDot } from "./provider-mark";
import { AssistantAvatar } from "@/modules/avatars/ui/assistant-avatar";
import type { AssistantState } from "@/modules/avatars/assistants";
import { SourceList } from "@/modules/memory/ui/source-proof";
import { FallbackNote } from "@/modules/providers/ui/fallback-note";
import { MemoryLine } from "@/modules/memory/ui/memory-line";
import type { LearningState } from "@/modules/memory/types";
import type { MemoryTarget } from "@/modules/memory/ui/entry-dialog";
import { WhenOpened } from "@/components/ui/when-opened";
import { MaskedView } from "@/modules/hide/ui/masked-view";
import { ProtectedText } from "@/modules/hide/ui/hide-composer";
import { mentionsPerson, type PersonToken } from "@/modules/collaboration/mentions";
import type { ConfrontationProgress } from "@/modules/confronter/types";
import { hasTable, markdownToBlocks } from "@/modules/exports/blocks";
import { useDownload } from "@/lib/download";
import { ArtifactCard, ArtifactMessageContext } from "@/modules/artifacts/ui/artifact-card";

// Connected apps under an answer (Mission 18): loaded only when an answer read an app or proposed a write.
const SourceSheet = React.lazy(() => import("@/modules/memory/ui/source-sheet").then((m) => ({ default: m.SourceSheet })));
const EntryDialog = React.lazy(() => import("@/modules/memory/ui/entry-dialog").then((m) => ({ default: m.EntryDialog })));
const AppSources = React.lazy(() => import("@/modules/integrations/ui/chat-apps").then((m) => ({ default: m.AppSources })));
const AppActions = React.lazy(() => import("@/modules/integrations/ui/chat-apps").then((m) => ({ default: m.AppActions })));
// An app's run (Mission 23): what it did, in words; loaded only under an answer whose run did something.
const AgentRunReport = React.lazy(() => import("@/modules/agents/ui/agent-run-report").then((m) => ({ default: m.AgentRunReport })));
import { artifactSource, artifactsIn, textBeforeArtifacts } from "@/modules/artifacts/parse";
import { selectionIn } from "@/modules/artifacts/edit";
import { PassageQuote } from "@/modules/artifacts/ui/passage-edit";
import { postedResults, ResultCard } from "./blocks/block-results";

// Deep research (CHAT_PARITY 17.4): its progress, loaded only while one runs here.
const ResearchProgress = React.lazy(() => import("@/modules/research/ui/research-progress"));
// Read aloud (CHAT_PARITY 17.1): the player and its text, loaded on the first click only.
const ReadAloudPlayer = React.lazy(() => import("./read-aloud"));

// Drawn on the server like the rest of a conversation, its code only sent to the conversations that hold one.
const ConfrontationView = dynamic(() => import("@/modules/confronter/ui/confrontation-view").then((m) => m.ConfrontationView));
// Video agents only: the render panel (and the edit plan's checks) is loaded when an answer can be made
// into an MP4, not with every conversation (PERFORMANCE_BASELINE §4 item 6).
const RenderPanel = dynamic(() => import("@/modules/render/ui/render-panel").then((m) => m.RenderPanel));

type MemoryProps = { memoryTargets: MemoryTarget[]; conversationId: string | null };

/** Who Can Help: colleagues the answer suggests who are not in the conversation yet. */
type InviteProps = { invitable?: SuggestedColleague[]; onInvite?: (userId: string) => void };

/** Confronter: opens the confirmation for this question (or the question this answer replies to). */
type ConfrontProps = { onConfront?: () => void; confrontProgress?: ConfrontationProgress };

/** Cendr Consciousness: the answer's learning changed state (polled under the answer). */
type LearningProps = { onLearning?: (state: LearningState) => void };

/** Edit one's own earlier prompt and run it again. */
type EditProps = { onEdit?: (text: string) => void };

/** Avatars of the people in the conversation, by user id (colleagues' messages show theirs). */
export type PeopleLookup = Map<string, { name: string; avatarUrl: string | null }>;

export function MessageItem({
  message,
  live,
  isLastAnswer,
  busy,
  models,
  onRegenerate,
  memoryTargets,
  conversationId,
  meId,
  invitable,
  onInvite,
  onConfront,
  confrontProgress,
  onLearning,
  onEdit,
  render,
  people,
  group = false,
  myToken = null,
  pdfAsked = false,
  entrance = true,
}: {
  message: TimelineMessage;
  /**
   * The message comes in (fade and rise) when it is added; the ones the conversation opened with are simply
   * there: the largest text of a page is never faded in (docs/MOTION.md, principle 6).
   */
  entrance?: boolean;
  people?: PeopleLookup;
  /** Group conversation: the AI's answers sit in a bubble on the left, like colleagues'. */
  group?: boolean;
  /** The viewer as a mention token: their mentions are highlighted. */
  myToken?: PersonToken | null;
  /** The question asked for a PDF: a visible download button under the answer. */
  pdfAsked?: boolean;
  /** Video agents: the answer may hold a composition or an edit plan to make into MP4s. */
  render?: RenderProps | null;
  /** The answer is streaming right now in this browser. */
  live?: boolean;
  isLastAnswer: boolean;
  busy: boolean;
  models: PickerModel[];
  onRegenerate: (modelChoice?: string) => void;
  /** The viewer: their messages are on the right, colleagues' on the left with their name. */
  meId: string;
} & MemoryProps &
  InviteProps &
  ConfrontProps &
  LearningProps &
  EditProps) {
  if (message.role === "user") {
    const mine = !message.author || message.author.id === meId;
    return (
      <UserMessage
        message={message}
        mine={mine}
        mentionsMe={!mine && myToken !== null && mentionsPerson(message.content, myToken)}
        avatarUrl={message.author ? (people?.get(message.author.id)?.avatarUrl ?? null) : null}
        memoryTargets={memoryTargets}
        conversationId={conversationId}
        onConfront={onConfront}
        onEdit={onEdit}
        entrance={entrance}
      />
    );
  }
  return (
    <AssistantMessage
      message={message}
      live={live}
      isLastAnswer={isLastAnswer}
      busy={busy}
      models={models}
      onRegenerate={onRegenerate}
      memoryTargets={memoryTargets}
      conversationId={conversationId}
      invitable={invitable}
      onInvite={onInvite}
      onConfront={onConfront}
      confrontProgress={confrontProgress}
      onLearning={onLearning}
      render={render}
      bubble={group}
      pdfAsked={pdfAsked}
      entrance={entrance}
    />
  );
}

/** "@Claude", "@Olivier": shown in the accent colour inside a message. */
function withMentions(text: string, key: string): React.ReactNode {
  const parts = text.split(/((?:^|(?<=[\s(,;:"«]))@[\p{L}][\p{L}\p{N}_-]*)/u);
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <span key={`${key}-${i}`} className="font-medium text-brand">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/**
 * Colleagues' bubbles: one soft tint per person in the expressive themes (--decor-strength); plain
 * card and border in the neutral ones (names and avatars already say who wrote).
 */
const PERSON_TINTS = ["--pastel-sky", "--pastel-mint", "--pastel-peach", "--pastel-lavender"];
function personTint(id: string | undefined): React.CSSProperties {
  let hash = 0;
  for (const c of id ?? "") hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  const token = PERSON_TINTS[hash % PERSON_TINTS.length];
  return {
    backgroundColor: `color-mix(in oklch, var(${token}) var(--decor-strength), var(--card))`,
    borderColor: `color-mix(in oklch, var(${token}) calc(var(--decor-strength) * 2.4), var(--border))`,
  };
}

/**
 * An answer is being written in this conversation: the "Confronter" buttons step aside. Given by the
 * timeline as context, so that the start and end of an answer redraw these buttons only, not every
 * message (PERFORMANCE_BASELINE §4 item 2).
 */
export const TimelineBusyContext = React.createContext(false);

function ConfrontButton({ onConfront, className }: { onConfront?: () => void; className?: string }) {
  const t = useTranslations("confronter");
  const busy = React.useContext(TimelineBusyContext);
  if (!onConfront || busy) return null;
  return (
    <Tooltip content={t("buttonHint")}>
      <Button variant="ghost" size="icon-sm" aria-label={t("button")} className={className} onClick={onConfront}>
        <ScaleIcon />
      </Button>
    </Tooltip>
  );
}

/** "Save to memory": a person deliberately keeps a message (edited if needed) in a memory they can write. */
function SaveToMemory({ message, memoryTargets, conversationId, className }: { message: TimelineMessage } & MemoryProps & { className?: string }) {
  const t = useTranslations("chat");
  const [open, setOpen] = React.useState(false);
  if (!conversationId || memoryTargets.length === 0 || !message.content || message.id === "pending-user") return null;
  const firstLine = message.content.split("\n").find((l) => l.trim())?.replace(/^[#>*\-\s]+/, "").slice(0, 80) ?? "";
  return (
    <>
      <Tooltip content={t("saveToMemory")}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("saveToMemory")}
          className={className}
          onClick={() => setOpen(true)}
        >
          <BookmarkPlusIcon />
        </Button>
      </Tooltip>
      <WhenOpened open={open}>
        <EntryDialog
          open={open}
          onOpenChange={setOpen}
          targets={memoryTargets}
          initial={{ title: firstLine, content: message.content.replace(/\[S\d{1,2}\]/g, "") }}
          source={{ conversationId, messageId: message.id }}
        />
      </WhenOpened>
    </>
  );
}

function UserMessage({
  message,
  mine,
  mentionsMe = false,
  avatarUrl,
  memoryTargets,
  conversationId,
  onConfront,
  onEdit,
  entrance,
}: { message: TimelineMessage; mine: boolean; mentionsMe?: boolean; avatarUrl: string | null; onEdit?: (text: string) => void; entrance: boolean } & MemoryProps &
  ConfrontProps) {
  const enter = entrance && "animate-message-in";
  const hover = "mt-1 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/user:opacity-100";
  const t = useTranslations("collaboration");
  const tChat = useTranslations("chat");
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(message.content);
  const [copied, setCopied] = React.useState(false);
  const edits = React.useMemo(() => artifactsIn(message.content), [message.content]);
  const picked = React.useMemo(() => selectionIn(message.content), [message.content]);
  const editScope = React.useMemo(() => ({ messageId: message.id, live: false }), [message.id]);
  // A block's result the person posted (a quiz's score, flashcards reviewed: CHAT_PARITY 15.2): their line and a card.
  const posted = postedResults(message);
  if (posted) {
    const name = message.author ? (message.author.name ?? t("someone")) : t("formerMember");
    return (
      <div className={cn("flex flex-col gap-1.5", enter, mine ? "items-end" : "items-start")} data-testid={mine ? "my-message" : "colleague-result"}>
        {!mine ? (
          <div className="flex items-center gap-2 text-[13px]">
            <Avatar name={name} src={avatarUrl} className="size-7" />
            <span className="font-medium">{name}</span>
          </div>
        ) : null}
        {posted.intro ? <p className="max-w-[80%] rounded-[22px] bg-[var(--bubble)] px-4 py-2 text-[14px] leading-relaxed">{posted.intro}</p> : null}
        {posted.results.map((result, i) => (
          <ResultCard key={i} result={result} />
        ))}
        <MaskedView kind="message" maskedContent={message.maskedContent} counts={message.hideCounts} align={mine ? "end" : "start"} />
      </div>
    );
  }
  // A passage selected in the workspace, to change (CHAT_PARITY 16.2): the passage quoted, then the request.
  if (picked) {
    const name = message.author ? (message.author.name ?? t("someone")) : t("formerMember");
    return (
      <div className={cn("flex flex-col gap-1.5", enter, mine ? "items-end" : "items-start")} data-testid={mine ? "my-message" : "colleague-passage"}>
        {!mine ? (
          <div className="flex items-center gap-2 text-[13px]">
            <Avatar name={name} src={avatarUrl} className="size-7" />
            <span className="font-medium">{name}</span>
          </div>
        ) : null}
        <PassageQuote selection={picked.selection} />
        {picked.request ? <p className="max-w-[80%] rounded-[22px] bg-[var(--bubble)] px-4 py-2 text-[14px] leading-relaxed whitespace-pre-wrap">{withMentions(picked.request, message.id)}</p> : null}
        <MaskedView kind="message" maskedContent={message.maskedContent} counts={message.hideCounts} align={mine ? "end" : "start"} />
      </div>
    );
  }
  if (edits.length > 0) {
    // A person's edit of an artifact: their line, then the new version as a card.
    const name = message.author ? (message.author.name ?? t("someone")) : t("formerMember");
    return (
      <div className={cn("flex flex-col gap-1", enter, mine ? "items-end" : "items-start")}>
        {!mine ? (
          <div className="flex items-center gap-2 text-[13px]">
            <Avatar name={name} src={avatarUrl} className="size-7" />
            <span className="font-medium">{name}</span>
          </div>
        ) : null}
        {textBeforeArtifacts(message.content) ? (
          <p className="max-w-[80%] rounded-[22px] bg-[var(--bubble)] px-4 py-2 text-[14px] leading-relaxed">{textBeforeArtifacts(message.content)}</p>
        ) : null}
        <ArtifactMessageContext.Provider value={editScope}>
          {edits.map((a, i) => (
            <ArtifactCard key={i} kind={a.kind} raw={artifactSource(a)} />
          ))}
        </ArtifactMessageContext.Provider>
      </div>
    );
  }
  if (!mine) {
    // A colleague's message (group conversation, or a conversation taken over after a transfer).
    const name = message.author ? (message.author.name ?? t("someone")) : t("formerMember");
    return (
      <div className={cn("group/user flex flex-col items-start gap-2", enter)}>
        <div className="flex items-center gap-2 text-[13px]">
          <Avatar name={name} src={avatarUrl} className="size-7" />
          <span className="font-medium">{name}</span>
          {mentionsMe ? <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">{t("mentionsYou")}</span> : null}
        </div>
        {message.attachments.length > 0 ? (
          <div className="flex max-w-[85%] flex-wrap gap-1.5">
            {message.attachments.map((a) => (
              <AttachmentChip key={a.id} attachment={a} />
            ))}
          </div>
        ) : null}
        {message.content ? (
          <div className="flex max-w-[85%] items-start gap-1">
            <div
              data-testid="colleague-bubble"
              style={personTint(message.author?.id)}
              className={cn(
                "whitespace-pre-wrap break-words rounded-2xl rounded-tl-md border px-4 py-2.5 text-[15px] leading-relaxed",
                mentionsMe && "ring-2 ring-brand/50",
              )}
            >
              <ProtectedText text={message.content} spans={message.hideSpans} renderPlain={withMentions} />
            </div>
            <SaveToMemory message={message} memoryTargets={memoryTargets} conversationId={conversationId} className={hover} />
            <ConfrontButton onConfront={onConfront} className={hover} />
          </div>
        ) : null}
        <MaskedView kind="message" maskedContent={message.maskedContent} counts={message.hideCounts} />
      </div>
    );
  }
  return (
    <div className={cn("group/user flex flex-col items-end gap-2", enter)} data-testid="my-message">
      {message.attachments.length > 0 ? (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {message.attachments.map((a) => (
            <AttachmentChip key={a.id} attachment={a} />
          ))}
        </div>
      ) : null}
      {message.content && editing && onEdit ? (
        // Edit and run again: this message and what follows are replaced by the new version.
        <form
          className="w-full max-w-[85%] space-y-2 rounded-2xl border bg-card p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.trim()) return;
            setEditing(false);
            onEdit(draft.trim());
          }}
        >
          <textarea
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setEditing(false);
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            rows={Math.min(8, Math.max(2, draft.split("\n").length))}
            aria-label={tChat("editPrompt")}
            className="w-full resize-none bg-transparent text-[15px] leading-relaxed outline-none"
          />
          <div className="flex items-center justify-end gap-2">
            <span className="mr-auto text-xs text-muted-foreground">{tChat("editHint")}</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
              {tChat("cancel")}
            </Button>
            <Button type="submit" size="sm">
              {tChat("editSend")}
            </Button>
          </div>
        </form>
      ) : message.content ? (
        <div className="flex max-w-[80%] items-start gap-1">
          <ConfrontButton onConfront={onConfront} className={hover} />
          <SaveToMemory message={message} memoryTargets={memoryTargets} conversationId={conversationId} className={hover} />
          <Tooltip content={copied ? tChat("copied") : tChat("copy")}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={tChat("copy")}
              className={hover}
              onClick={async () => {
                await navigator.clipboard.writeText(message.content);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <CheckIcon className="motion-pop" /> : <CopyIcon />}
            </Button>
          </Tooltip>
          {onEdit ? (
            <Tooltip content={tChat("editPrompt")}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={tChat("editPrompt")}
                className={hover}
                onClick={() => {
                  setDraft(message.content);
                  setEditing(true);
                }}
              >
                <PencilIcon />
              </Button>
            </Tooltip>
          ) : null}
          <div className="whitespace-pre-wrap break-words rounded-[22px] bg-[var(--bubble)] px-4 py-2.5 text-[15px] leading-relaxed">
            <ProtectedText text={message.content} spans={message.hideSpans} renderPlain={withMentions} />
          </div>
        </div>
      ) : null}
      <MaskedView kind="message" maskedContent={message.maskedContent} counts={message.hideCounts} align="end" />
    </div>
  );
}

export function AttachmentChip({
  attachment,
  onRemove,
  removeLabel,
  pending,
  hideBadge,
  onOpen,
}: {
  attachment: { id?: string; filename: string; kind: AttachmentKind; truncated?: boolean };
  onRemove?: () => void;
  removeLabel?: string;
  pending?: boolean;
  /** Hide: "3 à vérifier" (red), "3 protégés" (green) or a neutral note. */
  hideBadge?: { tone: "visible" | "protected" | "muted"; label: string };
  /** Opens the file's Hide preview. */
  onOpen?: () => void;
}) {
  const t = useTranslations("chat");
  const Icon = attachment.kind === "image" ? ImageIcon : attachment.kind === "video" ? FilmIcon : FileTextIcon;
  const body = (
    <>
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="max-w-44 truncate">{attachment.filename}</span>
      {attachment.truncated ? <span className="text-warning">{t("partiallyRead")}</span> : null}
      {hideBadge ? (
        <span
          className={cn(
            "inline-flex items-center gap-1 font-medium",
            hideBadge.tone === "visible" ? "text-destructive" : hideBadge.tone === "protected" ? "text-success" : "font-normal text-muted-foreground",
          )}
        >
          {hideBadge.tone === "visible" ? <span className="size-1.5 rounded-full bg-destructive" /> : null}
          {hideBadge.tone === "protected" ? <ShieldCheckIcon className="size-3.5" /> : null}
          {hideBadge.label}
        </span>
      ) : null}
    </>
  );
  const className = cn(
    "inline-flex h-8 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-[13px]",
    // Being read: a soft light passes over it, like every other thing being prepared.
    pending && "motion-shimmer text-muted-foreground",
  );
  return (
    <span className={className}>
      {onOpen ? (
        <button type="button" onClick={onOpen} className="inline-flex items-center gap-1.5 hover:underline">
          {body}
        </button>
      ) : attachment.id && !onRemove ? (
        <a href={`/api/attachments/${attachment.id}`} className="inline-flex items-center gap-1.5 hover:underline">
          {body}
        </a>
      ) : (
        body
      )}
      {onRemove ? (
        <button type="button" onClick={onRemove} aria-label={removeLabel} className="-mr-1 ml-0.5 rounded px-1 text-muted-foreground hover:text-foreground">
          {"×"}
        </button>
      ) : null}
    </span>
  );
}

function AssistantMessage({
  message,
  live,
  isLastAnswer,
  busy,
  models,
  onRegenerate,
  memoryTargets,
  conversationId,
  invitable,
  onInvite,
  onConfront,
  confrontProgress,
  onLearning,
  render,
  bubble = false,
  pdfAsked = false,
  entrance,
}: {
  message: TimelineMessage;
  render?: RenderProps | null;
  bubble?: boolean;
  pdfAsked?: boolean;
  entrance: boolean;
  live?: boolean;
  isLastAnswer: boolean;
  busy: boolean;
  models: PickerModel[];
  onRegenerate: (modelChoice?: string) => void;
} & MemoryProps &
  InviteProps &
  ConfrontProps &
  LearningProps) {
  const t = useTranslations("chat");
  const tCollab = useTranslations("collaboration");
  const tApps = useTranslations("integrations");
  const download = useDownload();
  const [copied, setCopied] = React.useState(false);
  const [openSource, setOpenSource] = React.useState<number | null>(null);
  const [openApp, setOpenApp] = React.useState<number | null>(null);
  const onCiteApp = message.appSources?.length ? setOpenApp : undefined;
  // Also while a colleague's request is being answered (real time shows the answer once written).
  const waiting = (live || message.status === "streaming") && !message.content;
  const brand = message.model ? modelDisplay(message.model.provider, message.model.label).brand : "";
  const errorKey: ProviderErrorCode = PROVIDER_ERROR_CODES.includes(message.errorCode as ProviderErrorCode)
    ? (message.errorCode as ProviderErrorCode)
    : "unknown";
  const confrontation = message.confrontation;
  // An image answer is made again by asking again (the "Image" button), not by a chat model.
  const imageAnswer = message.model?.id === "chatgpt-image";
  const canRegenerate = !confrontation && !imageAnswer && !message.scheduled && isLastAnswer && !live && !busy && message.status !== "streaming";
  const mood = useAssistantMood(Boolean(live), waiting, message.status);
  const streaming = Boolean(live) || message.status === "streaming";
  const artifactScope = React.useMemo(() => ({ messageId: message.id, live: streaming }), [message.id, streaming]);

  return (
    <article className={cn("group/answer space-y-2.5", entrance && "animate-message-in")} aria-busy={live}>
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
        {!confrontation ? (
          <AssistantAvatar provider={message.model?.provider ?? "auto"} size={24} state={mood} animated={mood !== "idle"} seed={message.id} />
        ) : null}
        {message.model && !confrontation ? <ModelName provider={message.model.provider} label={message.model.label} dot={false} /> : null}
        {!message.model && !confrontation && waiting ? <span className="font-medium text-foreground">{t("auto")}</span> : null}
        {message.routing ? (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <SparklesIcon className="size-3 text-brand" />
            {t("routingLine", { task: t(`task.${message.routing.task}`), basis: t(`basis.${message.routing.basis}`) })}
          </span>
        ) : null}
        {message.scheduled ? (
          // Posted by a scheduled task (CHAT_PARITY 17.2), not asked here: said with the answer.
          <span className="inline-flex min-w-0 items-center gap-1" data-testid="scheduled-answer">
            <RefreshCwIcon className="size-3 shrink-0 text-brand" />
            <span className="truncate">{t(message.scheduled.test ? "scheduledTest" : "scheduledBy", { name: message.scheduled.name })}</span>
          </span>
        ) : null}
      </header>

      {confrontation ? (
        <ConfrontationView
          confrontation={confrontation}
          progress={confrontProgress}
          running={message.status === "streaming"}
          failed={message.status === "error"}
          onCite={message.sources.length ? setOpenSource : undefined}
        />
      ) : waiting && message.research ? (
        <React.Suspense fallback={<p className="text-shimmer h-7 text-[14px] font-medium">{t("thinking")}</p>}>
          <ResearchProgress state={message.research} />
        </React.Suspense>
      ) : waiting ? (
        <p className="flex h-7 items-center gap-2 text-[14px]" role="status">
          <span className="text-shimmer font-medium">
            {message.imaging
              ? t("imaging")
              : message.appActivity
                ? tApps("chat.reading", { app: tApps(`app.${message.appActivity.app}` as "app.gmail") })
                : message.searching
                  ? t("searchingWeb")
                  : brand
                    ? t("thinkingNamed", { name: brand })
                    : t("thinking")}
          </span>
        </p>
      ) : message.content ? (
        <ArtifactMessageContext.Provider value={artifactScope}>
          {bubble ? (
            <div data-testid="ai-bubble" className="glass-standard w-fit max-w-[92%] rounded-2xl rounded-tl-md border px-4 py-3">
              <Markdown onCite={message.sources.length ? setOpenSource : undefined} onCiteApp={onCiteApp}>
                {message.content}
              </Markdown>
            </div>
          ) : (
            <Markdown onCite={message.sources.length ? setOpenSource : undefined} onCiteApp={onCiteApp}>
              {message.content}
            </Markdown>
          )}
        </ArtifactMessageContext.Provider>
      ) : null}
      {message.attachments.some((a) => a.kind === "image" && a.generated) ? (
        <GeneratedImages images={message.attachments.filter((a) => a.kind === "image" && a.generated)} />
      ) : null}
      {render && !live && message.status === "complete" && message.content ? (
        <RenderPanel key={message.id} messageId={message.id} kind={render.kind} content={message.content} attachments={render.attachments} />
      ) : null}

      {message.status === "error" && !confrontation ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive-soft/60 px-3 py-2.5 text-sm">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
          <span>
            {message.errorCode === "research_budget" || message.errorCode === "research_failed"
              ? t(`researchErrors.${message.errorCode}`)
              : t(`providerErrors.${errorKey}`, { model: brand })}
          </span>
        </div>
      ) : null}
      {message.status === "stopped" && !confrontation ? <p className="text-[13px] text-muted-foreground">{t("stopped")}</p> : null}
      {message.status === "streaming" && !live ? (
        <p className="text-[13px] text-muted-foreground">{t("inProgressElsewhere")}</p>
      ) : null}
      {!live ? <MaskedView kind="answer" maskedContent={message.maskedContent} counts={null} /> : null}
      <SourceList sources={message.sources} onOpen={setOpenSource} />
      {message.model?.fallbackFrom ? <FallbackNote model={message.model} /> : null}
      {message.webSources.length > 0 ? <WebSourceList sources={message.webSources} /> : null}
      {message.agentRun && (message.agentRun.calls.length > 0 || message.agentRun.stopped) && !live ? (
        <React.Suspense fallback={null}>
          <AgentRunReport report={message.agentRun} />
        </React.Suspense>
      ) : null}
      {message.appSources?.length ? (
        <React.Suspense fallback={null}>
          <AppSources sources={message.appSources} open={openApp} onOpen={setOpenApp} />
        </React.Suspense>
      ) : null}
      {message.appActions?.length && !live ? (
        <React.Suspense fallback={null}>
          <AppActions actions={message.appActions} />
        </React.Suspense>
      ) : null}
      {!live && message.status === "complete" ? (
        <MemoryLine messageId={message.id} memory={message.memory} learning={message.learning} onLearning={(state) => onLearning?.(state)} />
      ) : null}
      {pdfAsked && message.status === "complete" && message.content.trim() && !live ? (
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void download(`/api/messages/${message.id}/export?format=pdf`)}>
          <DownloadIcon />
          {t("downloadPdf")}
        </Button>
      ) : null}
      {/* Only an answer with sources can open one (its badges and list are the only ways in). */}
      {message.sources.length ? (
        <WhenOpened open={openSource !== null}>
          <SourceSheet source={message.sources.find((x) => x.position === openSource) ?? null} onClose={() => setOpenSource(null)} />
        </WhenOpened>
      ) : null}
      {message.omittedMessages > 0 ? (
        <p className="text-xs text-muted-foreground">{t("omitted", { count: message.omittedMessages })}</p>
      ) : null}
      {message.contextLimited ? (
        <Tooltip content={tCollab("contextLimitedHint")}>
          <p className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground" tabIndex={0}>
            <UsersIcon className="size-3.5" />
            {tCollab("contextLimited")}
          </p>
        </Tooltip>
      ) : null}
      {invitable?.length && onInvite && !live ? (
        <div className="flex flex-wrap gap-1.5">
          {invitable.map((c) => (
            <Button key={c.userId} variant="outline" size="sm" className="gap-1.5" onClick={() => onInvite(c.userId)}>
              <UserPlusIcon />
              {tCollab("invite", { name: c.name })}
            </Button>
          ))}
        </div>
      ) : null}

      {!live && message.status !== "streaming" ? (
        <div className={cn("flex items-center gap-0.5 transition-opacity", !isLastAnswer && "opacity-0 group-hover/answer:opacity-100 focus-within:opacity-100")}>
          {message.content ? (
            <Tooltip content={copied ? t("copied") : t("copy")}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("copy")}
                onClick={async () => {
                  await navigator.clipboard.writeText(message.content);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? <CheckIcon className="motion-pop" /> : <CopyIcon />}
              </Button>
            </Tooltip>
          ) : null}
          {message.status === "complete" ? <SaveToMemory message={message} memoryTargets={memoryTargets} conversationId={conversationId} /> : null}
          {!confrontation && !imageAnswer && message.status === "complete" ? <ConfrontButton onConfront={onConfront} /> : null}
          {message.status === "complete" && message.content.trim() ? <ExportMenu messageId={message.id} content={message.content} /> : null}
          {message.status === "complete" && message.content.trim() && !imageAnswer ? <ReadAloud text={message.content} /> : null}
          {canRegenerate ? (
            <>
              <Tooltip content={t("regenerate")}>
                <Button variant="ghost" size="icon-sm" aria-label={t("regenerate")} onClick={() => onRegenerate()}>
                  <RefreshCwIcon />
                </Button>
              </Tooltip>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="gap-1 px-2 text-muted-foreground">
                    {t("tryAnother")}
                    <ChevronDownIcon className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  <DropdownMenuLabel>{t("regenerateWith")}</DropdownMenuLabel>
                  {models
                    .filter((m) => m.available && m.id !== message.model?.id)
                    .map((m) => (
                      <DropdownMenuItem key={m.id} onSelect={() => onRegenerate(m.id)}>
                        <ProviderDot provider={m.provider} />
                        <span className="truncate">
                          <span className="font-medium">{modelDisplay(m.provider, m.label).brand}</span>{" "}
                          <span className="text-muted-foreground">{modelDisplay(m.provider, m.label).name}</span>
                        </span>
                      </DropdownMenuItem>
                    ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

/**
 * "Lire à voix haute" (CHAT_PARITY 17.1): the device's own voices only, loaded and started on click; the focus comes
 * back here when the reading ends or is stopped from the player.
 */
function ReadAloud({ text }: { text: string }) {
  const t = useTranslations("chat");
  const [on, setOn] = React.useState(false);
  const button = React.useRef<HTMLButtonElement>(null);
  const refocus = React.useRef(false);
  const closePlayer = React.useCallback((focus: boolean) => {
    refocus.current = focus;
    setOn(false);
  }, []);
  React.useEffect(() => {
    if (!on && refocus.current) {
      refocus.current = false;
      button.current?.focus();
    }
  }, [on]);
  // The answer's blocks, as its downloads read them: only once the person asked for it.
  const blocks = React.useMemo(() => (on ? markdownToBlocks(text) : null), [on, text]);
  if (blocks) {
    return (
      <React.Suspense fallback={null}>
        <ReadAloudPlayer text={text} blocks={blocks} onClose={closePlayer} />
      </React.Suspense>
    );
  }
  return (
    <Tooltip content={t("readAloud.start")}>
      <Button ref={button} variant="ghost" size="icon-sm" aria-label={t("readAloud.start")} onClick={() => setOn(true)}>
        <Volume2Icon />
      </Button>
    </Tooltip>
  );
}

/** The web pages an answer relies on (the provider's own search), opened in a new tab. */
function WebSourceList({ sources }: { sources: TimelineMessage["webSources"] }) {
  const t = useTranslations("chat");
  const host = (url: string) => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  };
  return (
    <div className="space-y-1.5" data-testid="web-sources">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <GlobeIcon className="size-3.5" />
        {t("webSources")}
      </p>
      <div className="motion-stagger-pop flex flex-wrap gap-1.5">
        {sources.map((s) => (
          <a
            key={s.url}
            href={s.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            title={s.title ?? s.url}
            className="inline-flex max-w-64 items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-xs hover:bg-accent"
          >
            <span className="truncate font-medium">{s.title || host(s.url)}</span>
            <span className="shrink-0 text-muted-foreground">{host(s.url)}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

/** Download an answer as Word or PDF, and its tables as CSV or Excel (built on our server). */
function ExportMenu({ messageId, content }: { messageId: string; content: string }) {
  const t = useTranslations("chat");
  return (
    <DropdownMenu>
      <Tooltip content={t("export")}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t("export")}>
            <DownloadIcon />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel>{t("export")}</DropdownMenuLabel>
        <ExportFormats messageId={messageId} content={content} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The menu's formats, drawn only while it is open: the answer is read for a table (`hasTable`, exactly what the export
 * route finds) when the person opens the menu, not for every answer each time a conversation is drawn — that second
 * reading of each answer's Markdown was ≈ 1.5 ms per answer on our server and again in the browser
 * (PERFORMANCE_BASELINE §7.21).
 */
function ExportFormats({ messageId, content }: { messageId: string; content: string }) {
  const t = useTranslations("chat");
  const download = useDownload();
  const table = React.useMemo(() => hasTable(content), [content]);
  const formats = [
    ["docx", t("exportDocx")],
    ["pdf", t("exportPdf")],
    ...(table
      ? [
          ["xlsx", t("exportXlsx")],
          ["csv", t("exportCsv")],
        ]
      : []),
  ] as const;
  return formats.map(([format, label]) => (
    <DropdownMenuItem key={format} onSelect={() => void download(`/api/messages/${messageId}/export?format=${format}`)}>
      {label}
    </DropdownMenuItem>
  ));
}

/**
 * The assistant's expression for one answer: thinking before the first words, speaking while they
 * stream, a short smile once done, then at rest. Only the answer being written here is animated.
 */
function useAssistantMood(live: boolean, waiting: boolean, status: TimelineMessage["status"]): AssistantState {
  const [justDone, setJustDone] = React.useState(false);
  const wasLive = React.useRef(live);
  React.useEffect(() => {
    if (wasLive.current && !live && status === "complete") {
      setJustDone(true);
      const timer = setTimeout(() => setJustDone(false), 1600);
      wasLive.current = live;
      return () => clearTimeout(timer);
    }
    wasLive.current = live;
  }, [live, status]);
  if (live) return waiting ? "thinking" : "speaking";
  return justDone ? "happy" : "idle";
}

/** Images the assistant made (ChatGPT's image model), shown in the answer like ChatGPT does. */
function GeneratedImages({ images }: { images: TimelineMessage["attachments"] }) {
  const t = useTranslations("chat");
  return (
    <div className="motion-stagger-pop flex flex-wrap gap-3" data-testid="generated-images">
      {images.map((image) => (
        <figure key={image.id} className="group/image relative w-full max-w-md overflow-hidden rounded-2xl border bg-muted/40">
          <a href={`/api/attachments/${image.id}?inline=1`} target="_blank" rel="noopener" aria-label={t("openImage")}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a private file behind a short signed link */}
            <img src={`/api/attachments/${image.id}?inline=1`} alt="" loading="lazy" decoding="async" className="block aspect-square w-full object-cover" />
          </a>
          <a
            href={`/api/attachments/${image.id}`}
            download={image.filename}
            className="absolute right-2 top-2 inline-flex h-8 items-center gap-1.5 rounded-full bg-black/55 px-3 text-xs font-medium text-white opacity-0 backdrop-blur transition-opacity hover:bg-black/70 focus-visible:opacity-100 group-hover/image:opacity-100"
          >
            <DownloadIcon className="size-3.5" />
            {t("downloadImage")}
          </a>
        </figure>
      ))}
    </div>
  );
}
