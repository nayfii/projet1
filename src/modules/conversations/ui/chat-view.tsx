"use client";

import * as React from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { QuotaBanner } from "@/modules/usage/ui/quota-banner";
import type { QuotaState } from "@/modules/usage/quota";
import { CHAT_REQUEST_ERRORS, type ChatRequestError, type ChatStreamEvent } from "../stream-events";
import type { TimelineMessage } from "../types";
import type { RenderKind } from "@/modules/render/formats";
import { splitNdjson } from "../ndjson";
import { createConversationAction, loadEarlierMessagesAction, rewindConversationAction, setConversationClientAction, setConversationModelAction } from "../server/actions";
import { titleFromMessage, useChatList } from "./chat-list";
// The parts in this order (timeline, header, composer): the bundler groups the chat's modules into chunks by the
// order it meets them; another order split one of them in two (+0.8 KB gzip on the first load, CHAT_PARITY 14.3).
import { ChatTimeline, CopyBanner, EmptyChat, JumpToLatest, type TimelineActions } from "./chat-timeline";
import { ChatHeader } from "./chat-header";
import { ChatComposer, StarterIdeas, type ComposerHandle } from "./chat-composer";
import { refreshTitleAction } from "../server/title-actions";
import type { PeopleLookup } from "./message-item";
import type { PickerModel } from "./model-picker";
import type { HidePayload } from "@/modules/hide/ui/hide-composer";
import type { HideMode, HideSettings } from "@/modules/hide/categories";
import { loadParticipantsAction, loadTimelineMessagesAction } from "@/modules/collaboration/server/actions";
import type { Colleague, Handover, Participant } from "@/modules/collaboration/server/queries";
import { TypingLine } from "@/modules/collaboration/ui/people";
import { WhenOpened } from "@/components/ui/when-opened";
import { HandoverCard } from "@/modules/collaboration/ui/handover-card";
import { mentionsPerson, naturalMention, parseMention, personTokens, type PersonToken } from "@/modules/collaboration/mentions";
import { useConversationRealtime } from "@/modules/collaboration/ui/use-conversation-realtime";
import type { ConfrontEstimate } from "@/modules/confronter/server/actions";
import type { Confrontation, ConfrontationProgress } from "@/modules/confronter/types";
import type { ToolEditorContext } from "@/modules/agents/ui/turn-into-tool-dialog";
import { AgentNotice } from "@/modules/agents/ui/agent-notice";
import type { AgentNotice as AgentNoticeKind } from "@/modules/agents/builtins";
import { artifactsIn, collectArtifacts, editMessage, hasOpenArtifact, type ArtifactVersion } from "@/modules/artifacts/parse";
import { withSelection, type PassageRange } from "@/modules/artifacts/edit";
import { ArtifactsContext, type ArtifactsApi } from "@/modules/artifacts/ui/artifact-card";
import { postedResult } from "../blocks/result";
import { BlockResultsContext, latestResults, type BlockResultsApi, type ResultToPost } from "./blocks/block-results";
import { isNetworkError, runAction } from "@/lib/action-client";
import { useStableCallback } from "@/lib/use-stable-callback";
import { cn } from "@/lib/utils";
import { MeetingBanner } from "@/modules/meetings/ui/meeting-banner";
import { ScheduleOffer } from "@/modules/workflows/ui/schedule-offer";
import { ChatWorkspace, useArtifactPanelReady } from "./chat-workspace";
import { createComposerText } from "./composer-text";
import { DRAFT_KEY, writeLocal } from "./chat-storage";
import { confirmPending, mergeMessages, pendingUserMessage } from "./timeline-messages";
import { useTimelineScroll } from "./use-timeline-scroll";
import type { ResearchTarget } from "@/modules/research/ui/research-dialog";
import type { ResearchPlan } from "@/modules/research/types";

// The dialogs shown before a costly request, loaded the first time one is asked for (then kept, so they close with their
// motion): Confronter's (CLAUDE.md §4.5) and deep research's plan (CHAT_PARITY 17.4), which share the estimate dialog.
const AddPeopleDialog = React.lazy(() => import("@/modules/collaboration/ui/add-people-dialog").then((m) => ({ default: m.AddPeopleDialog })));
const ConfrontDialog = React.lazy(() => import("@/modules/confronter/ui/confront-dialog").then((m) => ({ default: m.ConfrontDialog })));
const ResearchDialog = React.lazy(() => import("@/modules/research/ui/research-dialog"));

type Props = {
  conversation: {
    id: string;
    title: string | null;
    clientId: string | null;
    modelChoice: string;
    messages: TimelineMessage[];
    /** Messages older than the newest ones loaded (a very long conversation): counted, not shown. */
    olderNotLoaded?: number;
    lastHideModes?: HideMode[];
    /** "Do not feed the memory" when false (automatic client memory, CLAUDE.md §11). */
    feedMemory?: boolean;
    /** This conversation is the sender's own copy, kept after a transfer. */
    copyOf?: { toName: string | null; at: string } | null;
    /** Questions about a meeting (Cendr Meeting): its transcript is a source of the answers. */
    meeting?: { id: string; title: string } | null;
    /** This person's scheduled tasks posting here (CHAT_PARITY 17.2): "1 tâche planifiée" in the header. */
    tasks?: { id: string; name: string }[];
  } | null;
  models: PickerModel[];
  autoEnabled: boolean;
  defaultChoice: string;
  clients: { id: string; name: string; restricted?: boolean }[];
  initialClientId: string | null;
  /** May create restricted clients (the quick "create this client" dialog). */
  canRestrictClients: boolean;
  /** Voice dictation is on for the company. */
  dictation: boolean;
  /** Images (ChatGPT's image model) are on for the company. */
  images?: boolean;
  quota: QuotaState | null;
  fakeMode: boolean;
  memoryTargets: { spaceId: string; clientId: string | null; label: string }[];
  hide: HideSettings;
  /** The viewer. */
  me: { id: string; name: string | null };
  /** Collaboration: who takes part, colleagues who could join or receive a transfer, and the handover file the viewer received. */
  participants: Participant[];
  colleagues: Colleague[];
  handover: Handover | null;
  /** The tool or agent this conversation runs (CLAUDE.md §4.6, §4.7). */
  agent: { id: string; name: string; attachments: boolean; allowedModels: string[]; notice: AgentNoticeKind | null; renderKind: RenderKind | null } | null;
  toolEditor: ToolEditorContext;
};

/**
 * The chat page (CHAT_PARITY 14.3): the conversation's state (messages, the answer being streamed, the
 * model, the client, participants, the open artifact) and what changes it (sending, streaming, regenerating,
 * Confronter, real time, posts without an answer). It draws four parts that own their own state:
 * `ChatHeader` (chat-header.tsx), the timeline (`ChatTimeline`, chat-timeline.tsx, in the scroller of
 * `useTimelineScroll`), the message box (`ChatComposer`, chat-composer.tsx) and the workspace on the right
 * (`ChatWorkspace`, chat-workspace.tsx). Each is memoised and receives stable callbacks, so typing draws
 * the composer only and a streamed word draws the answer only.
 */
export function ChatView(props: Props) {
  const t = useTranslations("chat");
  const router = useRouter();
  const tArtifacts = useTranslations("artifacts");
  const chatList = useChatList();

  const [conversationId, setConversationId] = React.useState(props.conversation?.id ?? null);
  const [title, setTitle] = React.useState(props.conversation?.title ?? null);
  const [clientId, setClientId] = React.useState(props.conversation?.clientId ?? props.initialClientId);
  const [modelChoice, setModelChoice] = React.useState(props.conversation?.modelChoice ?? props.defaultChoice);
  const [messages, setMessages] = React.useState<TimelineMessage[]>(props.conversation?.messages ?? []);
  // Messages older than those loaded (the page sends the newest 100): "Charger les messages précédents" loads them.
  const [olderNotLoaded, setOlderNotLoaded] = React.useState(props.conversation?.olderNotLoaded ?? 0);
  const [liveId, setLiveId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [quota, setQuota] = React.useState(props.quota);
  const [requestError, setRequestError] = React.useState<ChatRequestError | null>(null);
  // The connection dropped while an answer was being written: its question is saved and our server goes on writing
  // it (closing the connection never stops it). That answer is read again from our server until it is finished;
  // asking to send the message again would have asked it twice (scenario I).
  const [recovering, setRecovering] = React.useState<string | null>(null);
  // "rate_limited": the seconds to wait, as the server said.
  const [retryAfter, setRetryAfter] = React.useState(0);
  // The message box keeps its text, files, Image mode and Hide choices; a send reads them from its handle.
  const composer = React.useRef<ComposerHandle>(null);
  const [composerText] = React.useState(createComposerText);

  // Collaboration (CLAUDE.md §4.4): participants, real time, mentions, transfer.
  const tCollab = useTranslations("collaboration");
  const tErrors = useTranslations("errors");
  const [participants, setParticipants] = React.useState(props.participants);
  // "Ajouter" dialog, open with these colleagues preselected (Who Can Help's "Inviter").
  const [adding, setAdding] = React.useState<string[] | null>(null);
  // A tool's models only, when it is limited to some.
  const pickerModels = React.useMemo(
    () => (props.agent?.allowedModels.length ? props.models.filter((m) => props.agent!.allowedModels.includes(m.id)) : props.models),
    [props.agent, props.models],
  );
  const canAttach = !props.agent || props.agent.attachments;
  // Video agents: the files of the conversation a composition or an edit plan may use.
  const renderKind = props.agent?.renderKind ?? null;
  // Kept the same while only text changes (a streamed answer): the timeline is not drawn again for it.
  const filesKey = messages.map((m) => m.attachments.map((a) => a.id).join(",")).join(";");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed when the files change (filesKey), not on every word
  const conversationFiles = React.useMemo(() => messages.flatMap((m) => m.attachments), [filesKey]);
  const group = participants.length > 1;
  // A new conversation is the viewer's own; otherwise the participant marked owner.
  const isOwner = participants.length === 0 || participants.some((p) => p.userId === props.me.id && p.role === "owner");
  // Rights in a shared conversation (CLAUDE.md §11): the database enforces them; the screen follows.
  const myRole = participants.find((p) => p.userId === props.me.id)?.role ?? "owner";
  const canManagePeople = myRole === "owner" || myRole === "manager";
  const readOnly = myRole === "reader";
  const participantIds = new Set(participants.map((p) => p.userId));
  // The answer this browser is streaming: real-time reloads leave it alone.
  const liveRef = React.useRef<string | null>(null);
  // With Hide on, a new conversation's provisional title waits for what the model received (below).
  const provisionalTitle = React.useRef<{ id: string; text: string; clientId: string | null; clientName: string | null } | null>(null);
  // Confronter: the question being confirmed, and live progress of running confrontations.
  const [confrontTarget, setConfrontTarget] = React.useState<{ conversationId: string; messageId: string; excerpt: string } | null>(null);
  const [confrontProgress, setConfrontProgress] = React.useState<Record<string, ConfrontationProgress>>({});
  // Deep research: the question whose plan is being read and edited (`raw`: the box's text, sent as it is once run).
  const [researchTarget, setResearchTarget] = React.useState<(ResearchTarget & { raw: string }) | null>(null);
  // Which of these two dialogs were opened at least once (their code is then loaded).
  const [dialogsUsed, setDialogsUsed] = React.useState({ confront: false, research: false });
  const openConfront = (target: NonNullable<typeof confrontTarget>) => {
    setDialogsUsed((used) => (used.confront ? used : { ...used, confront: true }));
    setConfrontTarget(target);
  };

  const abortRef = React.useRef<AbortController | null>(null);
  // Stop clicked before the server said which answer it is writing: stop it as soon as it does.
  const stopPending = React.useRef(false);
  // Every conversation is anchored to its newest message, except one received with a handover file: it
  // opens at the top, on the file (useTimelineScroll).
  const anchoredToEnd = !props.handover;
  const scroll = useTimelineScroll({ conversationId, messages, anchoredToEnd });
  const creating = React.useRef<Promise<string | null> | null>(null);
  // « Privé » chosen in the header before the first message (a new conversation from a client's page): the
  // conversation is created with it, so its first answer already feeds no memory (scenario K).
  const feedMemoryDraft = React.useRef(true);
  // A click on "Envoyer" while Hide checks the text (a fraction of a second) is ignored.
  const checking = React.useRef(false);

  const blocked = quota?.state === "blocked";
  // In a group, people can still talk to each other without credits; only "@IA" is refused.
  // Read-only participants never write (the database refuses it too).
  const inputBlocked = (blocked && !group) || readOnly;
  // Clients created from this conversation are known right away, before the page data reloads.
  const [createdClients, setCreatedClients] = React.useState<{ id: string; name: string; restricted?: boolean }[]>([]);
  const allClients = React.useMemo(() => [...props.clients, ...createdClients], [props.clients, createdClients]);
  const clientName = allClients.find((c) => c.id === clientId)?.name ?? null;
  // An answer started before this page was opened is still being written: wait for it. In a group,
  // real time shows it when it is done and people keep talking meanwhile.
  const pendingElsewhere = !group && (props.conversation?.messages.some((m) => m.status === "streaming") ?? false);
  // Either way the answer is being written on our server, not in this browser: nothing new is sent meanwhile.
  const waitingForAnswer = pendingElsewhere || recovering !== null;

  // Keyboard: Esc stops the answer being written; Ctrl/Cmd+Shift+O starts a new conversation.
  const shortcuts = React.useRef<{ stop: () => void; busy: boolean }>({ stop: () => {}, busy: false });
  React.useEffect(() => {
    shortcuts.current = { stop: stopAnswer, busy };
  });
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && shortcuts.current.busy && !document.querySelector("[role=dialog],[role=menu]")) {
        e.preventDefault();
        shortcuts.current.stop();
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        router.push("/chat");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  // Leaving the page does not stop an answer: it keeps being written and saved on the server
  // (only the Stop button or closing the tab stops it). Track whether this view is still shown.
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The address of a new conversation is changed in place (see ensureConversation), so the browser's
  // Back button can come back here with the empty "new conversation" screen under /chat/<id>.
  // Load the real conversation in that case.
  React.useEffect(() => {
    if (props.conversation === null && /^\/chat\/[0-9a-f-]{36}$/i.test(window.location.pathname)) router.replace(window.location.pathname);
  }, [props.conversation, router]);

  // Refresh until the answer started elsewhere is done (the page then reloads its messages).
  React.useEffect(() => {
    if (!pendingElsewhere) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [pendingElsewhere, router]);

  // The answer cut off by a dropped connection: read again from our server (as this person may see it) every two
  // seconds and when the browser is back online, until it is no longer being written. Offline, nothing is asked.
  React.useEffect(() => {
    if (!recovering || !conversationId) return;
    const target = conversationId;
    const answerId = recovering;
    let alive = true;
    let asking = false;
    const check = async () => {
      if (asking || navigator.onLine === false) return;
      asking = true;
      try {
        const fresh = await loadTimelineMessagesAction({ conversationId: target, ids: [answerId] });
        if (!alive) return;
        const answer = fresh.find((m) => m.id === answerId);
        if (answer) setMessages((list) => mergeMessages(list, [answerId], fresh, null, props.me.id));
        // Finished (or no longer readable): nothing more to wait for.
        if (!answer || answer.status !== "streaming") setRecovering(null);
      } catch (error) {
        // Still offline for our server: asked again at the next turn. Anything else ends the wait.
        if (!isNetworkError(error) && alive) setRecovering(null);
      } finally {
        asking = false;
      }
    };
    const timer = setInterval(() => void check(), 2000);
    const online = () => void check();
    window.addEventListener("online", online);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("online", online);
    };
  }, [recovering, conversationId, props.me.id]);

  /** Creates the conversation on the first message or attachment. */
  const ensureConversation = React.useCallback(async (): Promise<string | null> => {
    if (conversationId) return conversationId;
    if (!creating.current) {
      creating.current = (async () => {
        let result: Awaited<ReturnType<typeof createConversationAction>>;
        try {
          result = await createConversationAction({ clientId, modelChoice, feedMemory: feedMemoryDraft.current });
        } catch (error) {
          creating.current = null;
          if (!isNetworkError(error)) throw error;
          // Offline: the same notice as in an existing conversation; what was typed stays in the box.
          setRequestError("server_error");
          return null;
        }
        if (!result.ok || !result.data) {
          toast.error(t("createFailed"));
          creating.current = null;
          return null;
        }
        const id = result.data.id;
        setConversationId(id);
        // Same page, new address: no reload, so the answer can stream without interruption.
        if (mounted.current) window.history.replaceState(null, "", `/chat/${id}`);
        chatList.upsert({ id, title: null, clientId, clientName });
        return id;
      })();
    }
    return creating.current;
  }, [conversationId, clientId, modelChoice, chatList, clientName, t]);

  // Set once this person hands the conversation over: the page is about to show their copy instead.
  const departed = React.useRef(false);
  const refreshParticipants = React.useCallback(
    async (target: string | null = conversationId) => {
      if (!target || departed.current) return;
      const next = await loadParticipantsAction({ conversationId: target });
      if (departed.current) return;
      // Nobody visible: the viewer no longer has access (transferred or removed from another window).
      if (next.length === 0) {
        if (window.location.pathname === `/chat/${target}`) router.push("/chat");
        return;
      }
      setParticipants(next);
    },
    [conversationId, router],
  );

  // Real time: colleagues' messages and the answers they ask for, as this person may see them.
  const incoming = React.useRef(new Set<string>());
  const myTokenRef = React.useRef<PersonToken | null>(null);
  const flushing = React.useRef(false);
  const { online, typing, notifyTyping, stopTyping } = useConversationRealtime({
    conversationId,
    meId: props.me.id,
    onMessage: (id, fromWorkflow) => {
      // Alone in the conversation, this browser already shows everything — but a scheduled task's result.
      if ((!group && !fromWorkflow) || !conversationId) return;
      incoming.current.add(id);
      if (flushing.current) return;
      flushing.current = true;
      const target = conversationId;
      setTimeout(async () => {
        while (incoming.current.size > 0) {
          const ids = [...incoming.current].slice(0, 50);
          ids.forEach((x) => incoming.current.delete(x));
          const fresh = await runAction(() => loadTimelineMessagesAction({ conversationId: target, ids }));
          if (!fresh) {
            // Offline: these messages are fetched with the next ones.
            ids.forEach((x) => incoming.current.add(x));
            break;
          }
          if (mounted.current) setMessages((list) => mergeMessages(list, ids, fresh, liveRef.current, props.me.id));
          // A colleague mentions this person ("@Olivier"): a short notice, besides the highlighted message.
          const mine = myTokenRef.current;
          const called = mine ? fresh.find((m) => m.role === "user" && m.author && m.author.id !== props.me.id && mentionsPerson(m.content, mine)) : undefined;
          if (called && mounted.current) toast(tCollab("mentionedYou", { name: called.author!.name ?? tCollab("someone") }));
        }
        flushing.current = false;
      }, 250);
    },
    onParticipants: () => void refreshParticipants(),
  });
  const typingNames = [...typing].map((id) => participants.find((p) => p.userId === id)?.name).filter((n): n is string => Boolean(n));

  // A new conversation is created only once colleagues are actually added (not when the dialog opens).
  function openAdd(preselected: string[]) {
    setAdding(preselected);
  }

  // Colleagues of the conversation as mention tokens ("@Olivier"): the viewer's own is used to notice mentions.
  const tokens = React.useMemo(() => personTokens(participants.map((p) => ({ id: p.userId, name: p.name }))), [participants]);
  const myToken = tokens.get(props.me.id) ?? null;
  React.useEffect(() => {
    myTokenRef.current = myToken;
  }, [myToken]);
  const otherTokens = React.useMemo(
    () => participants.filter((p) => p.userId !== props.me.id).flatMap((p) => (tokens.get(p.userId) ? [{ ...tokens.get(p.userId)!, person: p }] : [])),
    [participants, tokens, props.me.id],
  );

  /**
   * A person's edit of an artifact: posted to the conversation as a new version (masked by Hide like
   * any message, without an AI answer), so the next answer starts from it.
   */
  async function saveArtifactEdit(artifact: ArtifactVersion, body: string, restoring?: number): Promise<boolean> {
    if (!conversationId || busy) return false;
    const title = artifact.title || tArtifacts(`kind.${artifact.kind}`);
    // 16.3: an earlier version brought back is a new version too (the panel says so in its own toast).
    const intro = restoring ? tArtifacts("restoreIntro", { title, version: restoring }) : tArtifacts("editIntro", { title });
    const text = editMessage(intro, { ...artifact, body });
    const ok = await postSilently(text, { message: { content: text, attachmentIds: [] } });
    if (ok) {
      setOpenArtifact({ key: artifact.key, version: null });
      if (!restoring) toast.success(tArtifacts("saved"));
    }
    return ok;
  }

  /**
   * "Modifier ce passage" in the workspace (CHAT_PARITY 16.2): the request goes with the passage's place in the shown
   * version; our server checks it, writes the passage into the person's message (Hide masks it like their text) and
   * puts the AI's new passage back in place as a new version.
   */
  async function editPassage(version: ArtifactVersion, range: PassageRange, request: string): Promise<boolean> {
    if (!conversationId || busy || waitingForAnswer || inputBlocked || readOnly || !request.trim()) return false;
    let ok = true;
    await send(undefined, request, false, { version, range, onRefused: () => (ok = false) });
    return ok;
  }

  /**
   * A block's result (a quiz's answers and score, flashcards reviewed: CHAT_PARITY 15.2), posted as the person's own
   * message without an AI answer: our server writes the ```result block after their line, Hide masks it like anything
   * they type, and the next model reads it whichever it is.
   */
  async function postBlockResult(intro: string, result: ResultToPost, options: { answer?: boolean } = {}): Promise<boolean> {
    // A filled form (CHAT_PARITY 15.3) is answered like a typed message: alone, the AI continues; in a group, only
    // when the person's line mentions it (the server's rule).
    const answer = options.answer === true;
    if (!conversationId || busy || readOnly || (answer && (waitingForAnswer || inputBlocked))) return false;
    const id = conversationId;
    return postSilently(postedResult(intro, result), { message: { content: intro, attachmentIds: [] }, result }, !answer, () => answer && refreshTitle(id, intro));
  }

  /** The automatic title (like ChatGPT or Claude), once the AI has answered a message: kept unless renamed by hand. */
  function refreshTitle(id: string, text: string) {
    if (group && !parseMention(text)) return;
    void refreshTitleAction({ conversationId: id }).then((result) => {
      if (!result || !mounted.current) return;
      setTitle(result.title);
      chatList.upsert({ id, title: result.title });
    });
  }

  /**
   * A message of the person's posted without an AI answer (`silent`; or with one, for a filled form), shown at once
   * (replaced by the saved one, or removed if refused). True as soon as our server saved it (an answer may still be
   * coming); `ended` runs once the stream is over and the message was kept.
   */
  function postSilently(shown: string, payload: Record<string, unknown>, silent = true, ended?: () => void): Promise<boolean> {
    const draft = composer.current?.draft();
    if (!draft) return Promise.resolve(false);
    setMessages((list) => [...list, pendingUserMessage(shown, { id: props.me.id, name: props.me.name })]);
    return new Promise<boolean>((resolve) => {
      let ok = true;
      void stream(
        { conversationId, modelChoice, ...payload, hide: draft.hide.payload(), ...(silent ? { silent: true } : {}) },
        {
          onSaved: () => resolve(true),
          onRefused: () => {
            ok = false;
            setMessages((list) => list.filter((m) => m.id !== "pending-user"));
            resolve(false);
          },
        },
      ).then(
        () => {
          resolve(ok);
          if (ok) ended?.();
        },
        () => resolve(false),
      );
    });
  }

  /** The provisional title of a new conversation with Hide on: from the masked message (or the text when nothing was masked). */
  function applyProvisionalTitle(saved: { masked: { content: string | null } | null }) {
    const pending = provisionalTitle.current;
    if (!pending) return;
    provisionalTitle.current = null;
    const derived = titleFromMessage(saved.masked?.content ?? pending.text);
    if (!derived) return;
    setTitle((current) => current ?? derived);
    chatList.upsert({ id: pending.id, title: derived, clientId: pending.clientId, clientName: pending.clientName });
  }

  async function stream(
    payload: Record<string, unknown>,
    options: { replaced?: TimelineMessage; onRefused?: () => void; onSaved?: () => void; confrontation?: Confrontation; /** A deep research's searches. */ research?: string[] } = {},
  ) {
    setBusy(true);
    setRequestError(null);
    scroll.follow();
    const controller = new AbortController();
    abortRef.current = controller;
    stopPending.current = false;
    let currentLive: string | null = null;
    // Posted for the others without an answer (a group): saved, so never taken back after a dropped connection.
    let posted = false;
    let restoreReplaced = options.replaced ?? null;
    // The answer's words arrive every few milliseconds: they are gathered here and drawn at most once per
    // frame (drawing the conversation for each one kept the main thread busy, PERFORMANCE_BASELINE §4 item 2).
    // Any other event first draws what is waiting, so the text is complete before the answer changes state.
    let pendingText = "";
    let frame = 0;
    // When the last draw ended and what it cost: a slow device gets as much free time again before the next
    // one (the page stays responsive and the text still flows); a fast one draws every frame.
    let drawnAt = 0;
    let drawCost = 0;
    const drawPending = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (!pendingText) return;
      const id = currentLive;
      const text = pendingText;
      pendingText = "";
      setMessages((list) => list.map((m) => (m.id === id ? { ...m, content: m.content + text } : m)));
    };
    // Drawn in the frame itself (not a task after it): one render and one layout per frame.
    const scheduleDraw = () => {
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (performance.now() - drawnAt < drawCost) return scheduleDraw();
        const start = performance.now();
        flushSync(drawPending);
        drawnAt = performance.now();
        drawCost = drawnAt - start;
      });
    };
    // The sidebar shows that this conversation is being answered, even after leaving it.
    const streamingId = typeof payload.conversationId === "string" ? payload.conversationId : null;
    if (streamingId) chatList.setGenerating(streamingId, true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("ndjson")) {
        const body = (await response.json().catch(() => ({}))) as { error?: string; retryAfter?: number };
        const code = (CHAT_REQUEST_ERRORS as readonly string[]).includes(body.error ?? "") ? (body.error as ChatRequestError) : "server_error";
        setRetryAfter(Math.max(1, Math.round(Number(body.retryAfter) || 0)));
        setRequestError(code);
        if (code === "quota_exceeded_user" || code === "quota_exceeded_company") {
          setQuota({ state: "blocked", scope: code === "quota_exceeded_user" ? "user" : "company", ratio: 1 });
        }
        options.onRefused?.();
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { lines, rest } = splitNdjson(buffer);
        buffer = rest;
        for (const line of lines) {
          const event = JSON.parse(line) as ChatStreamEvent;
          if (event.type === "delta") {
            pendingText += event.text;
            if (!frame) scheduleDraw();
            continue;
          }
          drawPending();
          if (event.type === "confront") {
            const id = currentLive;
            if (!id) continue;
            setConfrontProgress((all) => {
              const list = (all[id] ?? []).filter((p) => !(p.stage === event.stage && p.modelId === event.modelId));
              return { ...all, [id]: [...list, { stage: event.stage, modelId: event.modelId, status: event.status }] };
            });
          } else if (event.type === "research") {
            // Deep research: a search of the plan, or the report, changed state.
            const id = currentLive;
            setMessages((list) =>
              list.map((m) => {
                if (m.id !== id || !m.research) return m;
                if (event.stage === "report") return { ...m, research: { ...m.research, report: event.status } };
                const status = [...m.research.status];
                status[event.index] = event.status;
                return { ...m, research: { ...m.research, status } };
              }),
            );
          } else if (event.type === "confrontation") {
            const id = currentLive;
            setMessages((list) => list.map((m) => (m.id === id ? { ...m, confrontation: event.confrontation } : m)));
          } else if (event.type === "posted") {
            // Group conversation without a mention: posted for the others, no answer.
            posted = true;
            applyProvisionalTitle(event.userMessage);
            setMessages((list) => confirmPending(list, event.userMessage));
            options.onSaved?.();
          } else if (event.type === "meta") {
            if (event.userMessage) {
              applyProvisionalTitle(event.userMessage);
              options.onSaved?.();
            }
            currentLive = event.assistantMessage.id;
            liveRef.current = currentLive;
            setLiveId(currentLive);
            if (stopPending.current) {
              requestStop(currentLive);
              controller.abort();
            }
            setMessages((list) => {
              // Real time may have brought these messages already: the stream's version wins.
              let next = list.filter((m) => m.id !== event.assistantMessage.id);
              if (event.userMessage) next = confirmPending(next, event.userMessage);
              if (event.replaces) next = next.filter((m) => m.id !== event.replaces);
              return [
                ...next,
                {
                  id: event.assistantMessage.id,
                  seq: event.assistantMessage.seq,
                  role: "assistant",
                  content: "",
                  status: "streaming",
                  errorCode: null,
                  createdAt: new Date().toISOString(),
                  author: null,
                  model: event.model,
                  routing: event.routing,
                  omittedMessages: event.omittedMessages,
                  attachments: [],
                  sources: [],
                  maskedContent: null,
                  hideCounts: null,
                  hideSpans: [],
                  contextLimited: event.contextLimited,
                  suggestedColleagues: [],
                  webSources: [],
                  confrontation: options.confrontation ?? null,
                  research: options.research ? { steps: options.research, status: options.research.map(() => null), report: null } : null,
                },
              ];
            });
          } else if (event.type === "imaging") {
            const id = currentLive;
            setMessages((list) => list.map((m) => (m.id === id ? { ...m, imaging: true } : m)));
          } else if (event.type === "searching") {
            const id = currentLive;
            setMessages((list) => list.map((m) => (m.id === id ? { ...m, searching: true } : m)));
          } else if (event.type === "app") {
            // A connected app is being read (Mission 18): shown while the answer waits for it.
            const id = currentLive;
            const activity = event.status === "running" ? { app: event.app, capability: event.capability, status: event.status } : null;
            setMessages((list) => list.map((m) => (m.id === id ? { ...m, appActivity: activity } : m)));
          } else if (event.type === "done") {
            const id = currentLive;
            restoreReplaced = null;
            setMessages((list) =>
              list.map((m) =>
                m.id === id
                  ? {
                      ...m,
                      // A new passage put back into its artifact by our server (16.2): the answer as stored.
                      content: event.content ?? m.content,
                      status: "complete",
                      searching: false,
                      imaging: false,
                      research: null,
                      appActivity: null,
                      appSources: event.pluginSources ?? [],
                      appActions: event.pluginActions ?? [],
                      agentRun: event.agentRun ?? null,
                      // Images the answer made: shown in it, like ChatGPT.
                      attachments: event.images?.length
                        ? event.images.map((image) => ({ id: image.id, filename: image.filename, kind: "image" as const, truncated: false, generated: true }))
                        : m.attachments,
                      sources: event.sources ?? [],
                      maskedContent: event.masked ?? null,
                      suggestedColleagues: event.suggestedColleagues ?? [],
                      webSources: event.webSources ?? [],
                      memory: event.memory ?? null,
                      learning: event.learningJobId
                        ? { jobId: event.learningJobId, status: "queued", learned: 0, confirmed: 0, superseded: 0, proposed: 0, keptPrivate: 0, forgotten: false }
                        : null,
                    }
                  : m,
              ),
            );
            if (event.quota) setQuota(event.quota);
          } else if (event.type === "error") {
            const id = currentLive;
            const replaced = restoreReplaced?.status === "complete" ? restoreReplaced : null;
            restoreReplaced = null;
            setMessages((list) => {
              const next = list.map((m) => (m.id === id ? { ...m, status: "error" as const, errorCode: event.code } : m));
              if (!replaced) return next;
              // The previous answer was kept by the server: show it again, before the error.
              const index = next.findIndex((m) => m.id === id);
              return [...next.slice(0, index), replaced, ...next.slice(index)];
            });
          }
        }
      }
    } catch {
      drawPending();
      if (controller.signal.aborted) {
        const id = currentLive;
        setMessages((list) => list.map((m) => (m.id === id && m.status === "streaming" ? { ...m, status: "stopped" } : m)));
      } else if (currentLive) {
        // Cut off mid-answer (the connection dropped): the question is saved and our server goes on writing the
        // answer. It is read again from there; the text is not given back to be sent a second time.
        setRecovering(currentLive);
      } else if (!posted) {
        setRequestError("server_error");
        // A message posted without an answer (an artifact edit, a block's result) was not saved: it is taken back.
        options.onRefused?.();
      }
    } finally {
      drawPending();
      if (streamingId) chatList.setGenerating(streamingId, false);
      setBusy(false);
      liveRef.current = null;
      setLiveId(null);
      abortRef.current = null;
      if (conversationId || payload.conversationId) {
        chatList.upsert({ id: String(payload.conversationId), lastMessageAt: new Date().toISOString() });
      }
    }
  }

  /**
   * Sends a message with what the message box holds now (its text, files, Image mode, Hide's choices).
   * `hidePayload`: given once the person answered the confirmation ("Protéger et envoyer" / "Envoyer tel quel");
   * `override`: text sent instead of the input (an edited prompt, or dictation sent with the arrow);
   * `withComposer`: the input's files go with it and the input is emptied (dictation);
   * `passage`: a passage selected in the workspace, to change (16.2: `override` is the request);
   * `research`: the plan of a deep research, read and edited by the person (17.4: `override` is the question).
   */
  async function send(
    hidePayload?: HidePayload,
    override?: string,
    withComposer = false,
    passage?: { version: ArtifactVersion; range: PassageRange; onRefused: () => void },
    research?: ResearchPlan & { model: string },
  ) {
    const box = composer.current;
    if (!box) return;
    const { text: input, attachments, imageMode: imageAsked, researchMode, canSend, hide } = box.draft();
    const imageMode = imageAsked && !research;
    if (override === undefined ? !canSend : busy || waitingForAnswer || inputBlocked) return;
    // Without "Masquage auto", items still in red are confirmed before anything is sent.
    if (!hidePayload && override === undefined) {
      if (checking.current) return;
      checking.current = true;
      const ask = await hide.needsConfirmation().finally(() => (checking.current = false));
      if (ask) {
        hide.setConfirming(true);
        return;
      }
    }
    hide.setConfirming(false);
    const hideChoices = hidePayload ?? hide.payload();
    // Natural mentions (CLAUDE.md §11), typed or dictated: "Coucou Claude, …" calls Claude like "@Claude"
    // would; in a group, "Coucou Olivier, …" mentions Olivier.
    const text = naturalMention((override ?? input).trim(), group ? otherTokens : []);
    // Alone with the AI, naming an assistant hands the conversation to it ("Continue with Claude").
    const named = !group ? parseMention(text) : null;
    let choice = modelChoice;
    if (named && named !== "selected") {
      const usable = props.models.filter((m) => m.provider === named && m.available);
      const target = usable.find((m) => m.tier === "balanced") ?? usable[0];
      if (target && target.id !== modelChoice) {
        choice = target.id;
        setModelChoice(target.id);
      }
    }
    // Deep research (17.4): the question first gets its plan, read and edited in a dialog; its "Lancer" sends both.
    if (researchMode && !research && !passage && override === undefined) {
      if (!text) return;
      const target = await ensureConversation();
      if (!target) return;
      setDialogsUsed((used) => (used.research ? used : { ...used, research: true }));
      setResearchTarget({ conversationId: target, question: text, raw: override ?? input, modelChoice: choice, hide: hideChoices });
      return;
    }
    const ready = override === undefined || withComposer ? attachments.filter((a) => a.id) : [];
    const id = await ensureConversation();
    if (!id) return;
    // The artifact shown in the workspace goes with the message (CHAT_PARITY 16.2): the model is told it is open; a
    // selected passage goes with its place (our server writes it into the message: `content` shows it at once).
    const shown = passage?.version ?? (workspace ? (workspace.versions.find((v) => v.version === workspace.version) ?? workspace.versions.at(-1)) : undefined);
    const artifact = shown && !imageMode && !research ? { messageId: shown.messageId, index: shown.index, ...(passage ? { selection: passage.range } : {}) } : undefined;
    const content = passage
      ? withSelection(text, { key: passage.version.key, ref: { messageId: passage.version.messageId, index: passage.version.index }, range: passage.range, passage: passage.version.body.slice(passage.range.start, passage.range.end) })
      : text;

    if (override === undefined || withComposer) {
      box.clear();
      // The draft is sent: forget it (also the one of the "new conversation" screen).
      writeLocal(`${DRAFT_KEY}new`, null);
      writeLocal(`${DRAFT_KEY}${id}`, null);
    }
    stopTyping();
    setMessages((list) => [
      ...list,
      pendingUserMessage(
        content,
        { id: props.me.id, name: props.me.name },
        ready.map((a) => ({ id: a.id!, filename: a.filename, kind: a.kind, truncated: Boolean(a.truncated) })),
      ),
    ]);
    if (!title && text) {
      // Like the database's provisional title: with Hide on, it is made from what the model receives
      // (placeholders, once the server answers), so a protected value never shows in the menu or header.
      if (hideChoices.modes.length > 0) provisionalTitle.current = { id, text, clientId, clientName };
      else {
        const derived = titleFromMessage(text);
        setTitle(derived);
        chatList.upsert({ id, title: derived, clientId, clientName });
      }
    }

    await stream(
      {
        conversationId: id,
        modelChoice: choice,
        message: { content: text, attachmentIds: ready.map((a) => a.id) },
        hide: hideChoices,
        ...(imageMode ? { image: true } : {}),
        ...(artifact ? { artifact } : {}),
        ...(research ? { research } : {}),
      },
      {
        research: research?.steps,
        // Refused before anything was saved: give the user their text and files back (a passage's request stays in the workspace).
        onRefused: () => {
          provisionalTitle.current = null;
          setMessages((list) => list.filter((m) => m.id !== "pending-user"));
          if (passage) return passage.onRefused();
          box.restore(text, ready);
        },
      },
    );
    refreshTitle(id, text);
  }

  /** The deep research's plan, once run from its dialog: the question (as typed) and its files leave with it. */
  function runResearch(plan: ResearchPlan, model: string) {
    const target = researchTarget;
    setResearchTarget(null);
    if (target) void send(target.hide, target.raw, true, undefined, { ...plan, model });
  }

  /** Edit an earlier prompt: it and what follows are set aside on the server, then the new version is sent. */
  async function editPrompt(message: TimelineMessage, text: string) {
    if (!conversationId || busy) return;
    const result = await runAction(() => rewindConversationAction({ messageId: message.id }));
    if (!result) return;
    if (!result.ok) return void toast.error(result.error === "validation" ? t("editUnavailable") : tErrors(result.error));
    setMessages((list) => list.filter((m) => m.seq < message.seq));
    await send(undefined, text);
  }

  /** Stop button: the server stops writing (and saves what was written), then the local stream closes. */
  function stopAnswer() {
    if (!liveId) {
      // The answer has not started yet (memory search, model choice): the server is told as soon as it starts.
      stopPending.current = true;
      return;
    }
    requestStop(liveId);
    abortRef.current?.abort();
  }

  function requestStop(messageId: string) {
    void fetch("/api/chat/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId }),
    });
  }

  function regenerate(message: TimelineMessage, choice?: string) {
    if (!conversationId || busy || blocked) return;
    if (choice) setModelChoice(choice);
    void stream({ conversationId, modelChoice: choice ?? modelChoice, regenerate: { messageId: message.id } }, { replaced: message });
  }

  /** Confronter, once confirmed: the models answer, critique each other, then the synthesis. */
  function confront(estimate: Extract<ConfrontEstimate, { ok: true }>) {
    const target = confrontTarget;
    setConfrontTarget(null);
    if (!conversationId || !target || busy) return;
    void stream(
      { conversationId, confront: { messageId: target.messageId } },
      {
        confrontation: {
          questionId: target.messageId,
          questionExcerpt: target.excerpt,
          models: estimate.models,
          judge: estimate.judge,
          answers: [],
          critiques: [],
          synthesis: null,
          credits: 0,
        },
      },
    );
  }

  function changeModel(choice: string) {
    setModelChoice(choice);
    if (conversationId) void setConversationModelAction({ conversationId, modelChoice: choice });
  }

  /** Links the conversation to a client, or unlinks it (null). A new chat is linked when it is created. */
  async function changeClient(next: string | null, nextName?: string) {
    const previous = clientId;
    const previousName = clientName;
    setClientId(next);
    if (!conversationId) return;
    const result = await runAction(() => setConversationClientAction({ conversationId, clientId: next }), { description: t("changeNotSaved") });
    if (!result?.ok) {
      setClientId(previous);
      if (result) toast.error(result.error === "no_client_access" ? tErrors("no_client_access") : t("clientLinkFailed"));
      return;
    }
    chatList.upsert({ id: conversationId, clientId: next, clientName: next ? (nextName ?? allClients.find((c) => c.id === next)?.name ?? null) : null });
    if (!next && previousName) toast.success(t("clientUnlinked", { name: previousName }));
  }

  /** The page of messages before the oldest one loaded (RLS: as this person may see them), added above it. */
  async function loadEarlier(onLoaded: (loaded: TimelineMessage[]) => void): Promise<boolean> {
    const oldest = messages.find((m) => Number.isInteger(m.seq) && !m.id.startsWith("pending"));
    if (!conversationId || !oldest) return false;
    const result = await runAction(() => loadEarlierMessagesAction({ conversationId, before: oldest.seq }), { description: t("earlierNotLoaded") });
    if (!mounted.current || result === undefined) return false;
    if (result === null) {
      toast.error(t("earlierNotLoaded"));
      return false;
    }
    const known = new Set(messages.map((m) => m.id));
    const added = result.messages.filter((m) => !known.has(m.id));
    setMessages((list) => [...added.filter((m) => !list.some((x) => x.id === m.id)), ...list]);
    setOlderNotLoaded(result.olderNotLoaded);
    onLoaded(added);
    return added.length > 0;
  }

  const memoryTargets = React.useMemo(
    () => [...props.memoryTargets].sort((a, b) => Number(b.clientId === clientId) - Number(a.clientId === clientId)),
    [props.memoryTargets, clientId],
  );
  // Read by the header's "link to a client" suggestion, with what is being typed (and the "Planifier" offer).
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const lastUserText = lastUser?.content ?? "";
  // Scheduled tasks posting here (CHAT_PARITY 17.2): the header's "1 tâche planifiée"; a result arrives as a message.
  const [tasks, setTasks] = React.useState(props.conversation?.tasks ?? []);
  const onScheduled = useStableCallback((task: { id: string; name: string }) => setTasks((list) => [...list.filter((x) => x.id !== task.id), task]));
  const onPosted = useStableCallback(async (id: string) => {
    if (!conversationId) return;
    const fresh = await runAction(() => loadTimelineMessagesAction({ conversationId, ids: [id] }));
    if (fresh && mounted.current) setMessages((list) => mergeMessages(list, [id], fresh, liveRef.current, props.me.id));
  });

  // Artifacts (documents, spreadsheets, slides, code) and the workspace on the right.
  const artifactVersions = React.useMemo(
    () => collectArtifacts(messages.filter((m) => m.id !== "pending-user").map((m) => ({ id: m.id, role: m.role, content: m.content, createdAt: m.createdAt }))),
    [messages],
  );
  useArtifactPanelReady(artifactVersions.size > 0);
  const [openArtifact, setOpenArtifact] = React.useState<{ key: string; version: number | null } | null>(null);
  const workspaceVersions = openArtifact ? artifactVersions.get(openArtifact.key) : undefined;
  const workspace = openArtifact && workspaceVersions?.length ? { versions: workspaceVersions, version: openArtifact.version } : null;
  const closeWorkspace = React.useCallback(() => setOpenArtifact(null), []);
  const showVersion = React.useCallback((version: number) => setOpenArtifact((current) => (current ? { ...current, version } : null)), []);
  const liveContent = liveId ? (messages.find((m) => m.id === liveId)?.content ?? "") : "";
  const workspaceUpdating = busy && hasOpenArtifact(liveContent);
  // Interactive blocks (quiz, flashcards: CHAT_PARITY 15.2): the viewer's latest result for each, and the way to post one.
  // The map stays the same object while the results do not change, so the blocks are not drawn again as words stream.
  const myResults = React.useMemo(() => latestResults(messages, props.me.id), [messages, props.me.id]);
  const postResultRef = React.useRef(postBlockResult);
  React.useEffect(() => {
    postResultRef.current = postBlockResult;
  });
  const blockResultsApi = React.useMemo<BlockResultsApi>(
    () => ({ latest: (of, key) => myResults.get(`${of}:${key}`) ?? null, post: (intro, result, options) => postResultRef.current(intro, result, options), busy, readOnly, group }),
    [myResults, busy, readOnly, group],
  );
  const artifactsApi = React.useMemo<ArtifactsApi>(
    () => ({ versions: artifactVersions, openKey: openArtifact?.key ?? null, open: (key, version) => setOpenArtifact({ key, version: version ?? null }) }),
    [artifactVersions, openArtifact?.key],
  );
  // When an answer is finished, the last artifact it wrote opens (its newest version).
  const finishedLive = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (liveId) {
      finishedLive.current = liveId;
      return;
    }
    const done = finishedLive.current;
    finishedLive.current = null;
    if (!done) return;
    const answer = messages.find((m) => m.id === done);
    const last = answer ? artifactsIn(answer.content).at(-1) : undefined;
    if (last) setOpenArtifact({ key: last.key, version: null });
  }, [liveId, messages]);

  const people: PeopleLookup = React.useMemo(() => new Map(participants.map((p) => [p.userId, { name: p.name, avatarUrl: p.avatarUrl }])), [participants]);
  // The timeline below is drawn again only when what it shows changes (typing does not redraw it).
  const participantKey = participants.map((p) => p.userId).join(",");
  const renderInfo = React.useMemo(() => (renderKind ? { kind: renderKind, attachments: conversationFiles } : null), [renderKind, conversationFiles]);
  const actionsRef = React.useRef<TimelineActions | null>(null);
  React.useEffect(() => {
    actionsRef.current = {
      regenerate: (m, choice) => regenerate(m, choice),
      invite: (userId) => openAdd([userId]),
      confront: (question) => conversationId && openConfront({ conversationId, messageId: question.id, excerpt: question.content.slice(0, 200) }),
      learning: (id, state) => setMessages((list) => list.map((x) => (x.id === id ? { ...x, learning: state } : x))),
      edit: (m, text) => void editPrompt(m, text),
      loadEarlier: (onLoaded) => loadEarlier(onLoaded),
    };
  });
  const timelineActions = React.useMemo<TimelineActions>(
    () => ({
      regenerate: (m, choice) => actionsRef.current?.regenerate(m, choice),
      invite: (userId) => actionsRef.current?.invite(userId),
      confront: (question) => actionsRef.current?.confront(question),
      learning: (id, state) => actionsRef.current?.learning(id, state),
      edit: (m, text) => actionsRef.current?.edit(m, text),
      loadEarlier: (onLoaded) => actionsRef.current?.loadEarlier(onLoaded) ?? Promise.resolve(false),
    }),
    [],
  );
  const fresh = messages.length === 0;

  // The parts are memoised: what they call keeps one identity (and runs this render's version).
  const onComposerSend = useStableCallback(send);
  const onStop = useStableCallback(stopAnswer);
  const onModelChange = useStableCallback(changeModel);
  const onAddPeople = React.useCallback(() => setAdding([]), []);
  const onFeedMemoryDraft = React.useCallback((feed: boolean) => {
    feedMemoryDraft.current = feed;
  }, []);
  const onParticipantsChanged = useStableCallback(() => void refreshParticipants());
  const onClientChange = useStableCallback(changeClient);
  const onClientCreated = useStableCallback((id: string, name: string) => {
    setCreatedClients((list) => [...list, { id, name }]);
    void changeClient(id, name);
  });
  const onTransferred = useStableCallback((copyId: string | null) => {
    // The conversation forked: the sender continues in their own copy (CLAUDE.md §11).
    departed.current = true;
    if (conversationId) chatList.remove(conversationId);
    if (copyId) chatList.upsert({ id: copyId, title, clientId, clientName, kind: "copy" });
    router.push(copyId ? `/chat/${copyId}` : "/chat");
    router.refresh();
  });
  const onSaveArtifact = useStableCallback(saveArtifactEdit);
  const onEditPassage = useStableCallback(editPassage);
  const fillComposer = React.useCallback((text: string) => composer.current?.fill(text), []);

  return (
    <ArtifactsContext.Provider value={artifactsApi}>
    <BlockResultsContext.Provider value={blockResultsApi}>
    <div className="flex h-[calc(100dvh-3.5rem)] md:h-dvh">
    <div className="flex min-w-0 flex-1 flex-col">
      <ChatHeader
        conversationId={conversationId}
        title={title}
        onTitle={setTitle}
        modelChoice={modelChoice}
        models={pickerModels}
        autoEnabled={props.autoEnabled && !props.agent?.allowedModels.length}
        onModelChange={onModelChange}
        busy={busy}
        readOnly={readOnly}
        isOwner={isOwner}
        agent={props.agent}
        participants={participants}
        online={online}
        canManagePeople={canManagePeople}
        meId={props.me.id}
        onAddPeople={onAddPeople}
        onParticipantsChanged={onParticipantsChanged}
        clientId={clientId}
        clientName={clientName}
        clients={allClients}
        canRestrictClients={props.canRestrictClients}
        onClientChange={onClientChange}
        onClientCreated={onClientCreated}
        composerText={composerText}
        lastUserText={lastUserText}
        initialFeedMemory={props.conversation?.feedMemory ?? true}
        onFeedMemoryDraft={onFeedMemoryDraft}
        hasMessages={messages.length > 0}
        hasAnswer={messages.some((m) => m.role === "assistant" && m.status === "complete")}
        toolEditor={props.toolEditor}
        colleagues={props.colleagues}
        onTransferred={onTransferred}
        tasks={tasks}
      />

      <div
        ref={scroll.scrollRef}
        // Anchored to the newest message (column-reverse, see useTimelineScroll); a new conversation's question
        // sits just above the message box, both in the middle.
        className={cn("min-h-0 flex-1 overflow-y-auto", anchoredToEnd ? "flex flex-col-reverse" : fresh && "flex flex-col justify-end")}
        onScroll={scroll.onScroll}
      >
        {/* Anchored: a short conversation still starts at the top (the auto margin takes the free space). */}
        <div className={cn("w-full", anchoredToEnd && !fresh && "mb-auto")}>
        <div className={cn("mx-auto w-full max-w-3xl px-4 sm:px-6", fresh ? "pt-8" : "py-8")}>
          {props.conversation?.copyOf ? <CopyBanner copyOf={props.conversation.copyOf} /> : null}
          {props.conversation?.meeting ? <MeetingBanner meeting={props.conversation.meeting} /> : null}
          {props.handover ? <HandoverCard handover={props.handover} className="mb-8" /> : null}
          {props.agent?.notice ? <AgentNotice notice={props.agent.notice} className="mb-6" /> : null}
          {fresh ? (
            <EmptyChat />
          ) : (
            <ChatTimeline
              messages={messages}
              liveId={liveId}
              busy={busy || waitingForAnswer}
              models={props.models}
              memoryTargets={memoryTargets}
              conversationId={conversationId}
              meId={props.me.id}
              participantKey={participantKey}
              colleagues={props.colleagues}
              confrontProgress={confrontProgress}
              renderInfo={renderInfo}
              people={people}
              group={group}
              myToken={myToken}
              editable={!group && !readOnly && !props.agent}
              actions={timelineActions}
              olderNotLoaded={olderNotLoaded}
            />
          )}
        </div>
        </div>
      </div>

      <div className="shrink-0 px-4 pb-4 sm:px-6">
        <div className="mx-auto w-full max-w-3xl space-y-2">
          <QuotaBanner quota={quota} />
          {requestError && !requestError.startsWith("quota_") ? (
            <p role="alert" className="rounded-lg bg-destructive-soft px-3 py-2 text-[13px] text-destructive">
              {requestError === "rate_limited" ? t("requestErrors.rate_limited", { seconds: retryAfter }) : t(`requestErrors.${requestError}`)}
            </p>
          ) : null}
          {recovering ? (
            <p role="status" className="rounded-lg bg-muted px-3 py-2 text-[13px] text-muted-foreground" data-testid="answer-recovering">
              {t("answerContinues")}
            </p>
          ) : null}
          {readOnly ? (
            <p role="status" className="rounded-lg bg-muted px-3 py-2 text-center text-[13px] text-muted-foreground">
              {tCollab("readOnlyNotice")}
            </p>
          ) : null}
          {group ? <TypingLine names={typingNames} /> : null}
          {scroll.awayFromBottom && messages.length > 0 ? <JumpToLatest onJump={scroll.jumpToLatest} /> : null}
          {/* An app's conversation runs its own instructions: a task would not repeat them, so none is offered there. */}
          {conversationId && lastUser && !busy && !readOnly && !props.agent && (!lastUser.author || lastUser.author.id === props.me.id) ? (
            <ScheduleOffer key={lastUser.id} conversationId={conversationId} text={lastUser.content} modelChoice={modelChoice} models={pickerModels} onScheduled={onScheduled} onPosted={onPosted} />
          ) : null}
          <ChatComposer
            ref={composer}
            conversationId={conversationId}
            openedId={props.conversation?.id ?? null}
            openedEmpty={props.conversation?.messages.length === 0}
            hideSettings={props.hide}
            lastHideModes={props.conversation?.lastHideModes}
            busy={busy}
            pendingElsewhere={waitingForAnswer}
            blocked={blocked}
            inputBlocked={inputBlocked}
            group={group}
            canAttach={canAttach}
            images={Boolean(props.images)}
            inAgent={Boolean(props.agent)}
            dictation={props.dictation}
            fakeMode={props.fakeMode}
            clientId={clientId}
            modelChoice={modelChoice}
            models={props.models}
            otherTokens={otherTokens}
            composerText={composerText}
            ensureConversation={ensureConversation}
            onSend={onComposerSend}
            onStop={onStop}
            onTyping={notifyTyping}
          />
        </div>
      </div>
      {fresh ? <div className="min-h-0 flex-1 overflow-y-auto">{readOnly ? null : <StarterIdeas onPick={fillComposer} />}</div> : null}

      {dialogsUsed.confront ? (
        <React.Suspense fallback={null}>
          <ConfrontDialog target={confrontTarget} onOpenChange={(open) => !open && setConfrontTarget(null)} onRun={confront} />
        </React.Suspense>
      ) : null}
      {dialogsUsed.research ? (
        <React.Suspense fallback={null}>
          <ResearchDialog target={researchTarget} onOpenChange={(open) => !open && setResearchTarget(null)} onRun={runResearch} />
        </React.Suspense>
      ) : null}
      <WhenOpened open={adding !== null}>
        <AddPeopleDialog
          open={adding !== null}
          onOpenChange={(open) => {
            if (!open) setAdding(null);
          }}
          conversationId={conversationId}
          ensureConversation={ensureConversation}
          restrictedClient={clientId && allClients.find((c) => c.id === clientId)?.restricted ? (clientName ?? "") : null}
          title={title}
          colleagues={props.colleagues.filter((c) => !participantIds.has(c.userId))}
          messages={messages}
          preselected={adding ?? []}
          onAdded={(id) => void refreshParticipants(id)}
        />
      </WhenOpened>
    </div>
    <ChatWorkspace
      versions={workspace?.versions}
      version={workspace?.version ?? null}
      onVersion={showVersion}
      onClose={closeWorkspace}
      onSave={onSaveArtifact}
      onEditPassage={onEditPassage}
      canEdit={Boolean(conversationId) && !readOnly && !busy}
      updating={workspaceUpdating}
    />
    </div>
    </BlockResultsContext.Provider>
    </ArtifactsContext.Provider>
  );
}
