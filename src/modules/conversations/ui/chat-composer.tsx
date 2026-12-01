"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowUpIcon, AtSignIcon, ImageIcon, LayoutGridIcon, PaperclipIcon, PlusIcon, SquareIcon, GlobeIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { cn } from "@/lib/utils";
import { runAction } from "@/lib/action-client";
import { ATTACHMENT_ACCEPT, ATTACHMENT_TYPES, extensionOf, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_MESSAGE } from "@/modules/documents/file-types";
import { AutoSwitch, FilePreview, HideBar, HideOverlay, useHideComposer, type HideComposerState, type HidePayload } from "@/modules/hide/ui/hide-composer";
import type { HideMode, HideSettings, Span } from "@/modules/hide/categories";
import { DictationButton } from "@/modules/dictation/ui/dictation-button";
import { MODEL_CHOICE_AUTO, modelDisplay } from "@/modules/providers/catalog";
import { PROVIDER_IDS } from "@/modules/providers/types";
import type { Participant } from "@/modules/collaboration/server/queries";
import { filterMentions, MentionMenu, mentionAt, PROVIDER_TOKENS, type MentionOption } from "@/modules/collaboration/ui/mention-menu";
import type { PersonToken } from "@/modules/collaboration/mentions";
import { AppPickerMenu, filterApps, filterShortcuts, usePickerApps, type CreateShortcut } from "@/modules/agents/ui/app-picker";
import { RUN_STORAGE_PREFIX, type PendingRun } from "@/modules/agents/ui/run-storage";
import { removePendingAttachmentAction } from "../server/actions";
import type { AttachmentKind } from "../types";
import { AttachmentChip } from "./message-item";
import type { PickerModel } from "./model-picker";
import { DRAFT_KEY, readLocal, readSession, writeLocal } from "./chat-storage";
import type { ComposerText } from "./composer-text";

/**
 * The message box (CHAT_PARITY 14.3): the text and everything typed into it ("@" mentions, "/" apps and
 * creation shortcuts, dictation), the files attached, Image mode, Hide (the switch, the red items, the
 * confirmation), the draft kept in this browser and a tool run's first message. Its state is its own: typing
 * draws the composer only, never the timeline, the header or the workspace (and the header's client
 * suggestion follows the text through `composerText`).
 *
 * Sending belongs to the chat page (`onSend`, the same arguments as its `send`); the page reads what is in
 * the box at that moment through the handle (`draft()`), empties it once the message is on its way and gives
 * it back when it is refused. A new control is drawn in the toolbar (or as an item of the "+" menu) and,
 * if it changes what is sent, added to `ComposerDraft`.
 */

export type PendingAttachment = {
  key: string;
  id?: string;
  filename: string;
  kind: AttachmentKind;
  truncated?: boolean;
  uploading: boolean;
  /** Hide: the file's text and what looks sensitive in it (from the server), for the preview. */
  text?: string;
  spans?: Span[];
};

/** What a message sent at this moment takes from the box (as last drawn). */
export type ComposerDraft = {
  text: string;
  attachments: PendingAttachment[];
  /** "Image": the next message asks ChatGPT's image model for an image. */
  imageMode: boolean;
  /** "Recherche approfondie" (CHAT_PARITY 17.4): the next message is the question of a deep research (its plan first). */
  researchMode: boolean;
  /** Something to send, and nothing in the way (an answer being written, a file uploading, no rights). */
  canSend: boolean;
  hide: HideComposerState;
};

export type ComposerHandle = {
  draft: () => ComposerDraft;
  /** The message is on its way: the text, the files, Image mode and research mode are cleared. */
  clear: () => void;
  /** Refused before anything was saved: the text and files come back. */
  restore: (text: string, attachments: PendingAttachment[]) => void;
  /** A starter idea: its text goes in the box, which takes the focus. */
  fill: (text: string) => void;
};

/** The chat page's `send`: Hide's choices when already confirmed, a text sent instead of the box's, the box's files with it. */
export type ComposerSend = (hidePayload?: HidePayload, override?: string, withComposer?: boolean) => void | Promise<void>;

type OtherToken = PersonToken & { person: Participant };

// Shared by the input and the Manual-mode overlay drawn under it: they must wrap text identically.
const TEXTAREA_LAYOUT = "px-4 pt-3.5 pb-2 text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:break-word]";
const FIELD_SIZING = typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

export const ChatComposer = React.memo(function ChatComposer({
  ref,
  conversationId,
  openedId,
  openedEmpty,
  hideSettings,
  lastHideModes,
  busy,
  pendingElsewhere,
  blocked,
  inputBlocked,
  group,
  canAttach,
  images,
  inAgent,
  dictation,
  fakeMode,
  clientId,
  modelChoice,
  models,
  otherTokens,
  composerText,
  ensureConversation,
  onSend,
  onStop,
  onTyping,
}: {
  ref?: React.Ref<ComposerHandle>;
  /** The conversation the draft belongs to ("new" until it exists). */
  conversationId: string | null;
  /** The conversation the page opened with: its saved draft, and a tool run waiting for its first message. */
  openedId: string | null;
  /** It had no message yet (a tool run's first message may be waiting). */
  openedEmpty: boolean;
  hideSettings: HideSettings;
  /** Hide: modes of the last message sent in this conversation, else the company's defaults. */
  lastHideModes?: HideMode[];
  busy: boolean;
  /** An answer started before this page was opened is still being written. */
  pendingElsewhere: boolean;
  /** Out of credits: no file can be added. */
  blocked: boolean;
  /** Nothing can be typed (out of credits alone, or a read-only participant). */
  inputBlocked: boolean;
  group: boolean;
  canAttach: boolean;
  /** Images (ChatGPT's image model) are on for the company. */
  images: boolean;
  /** The conversation runs a tool or an agent: no creation shortcuts, no image mode, no "@Albert". */
  inAgent: boolean;
  dictation: boolean;
  fakeMode: boolean;
  clientId: string | null;
  modelChoice: string;
  models: PickerModel[];
  /** The other participants as mention tokens ("@Olivier"). */
  otherTokens: OtherToken[];
  composerText: ComposerText;
  ensureConversation: () => Promise<string | null>;
  onSend: ComposerSend;
  /** Stops the answer being written. */
  onStop: () => void;
  /** In a group: this person is typing (shown to the others). */
  onTyping: () => void;
}) {
  const t = useTranslations("chat");
  const tHide = useTranslations("hide");
  const tCollab = useTranslations("collaboration");
  const tApps = useTranslations("apps");
  const router = useRouter();

  const [input, setInput] = React.useState("");
  const [attachments, setAttachments] = React.useState<PendingAttachment[]>([]);
  const [caret, setCaret] = React.useState(0);
  const [mentionIndex, setMentionIndex] = React.useState(0);
  const [mentionDismissed, setMentionDismissed] = React.useState<number | null>(null);
  // Applis (CLAUDE.md §11): the "Applis" button, or "/" at the start of a message.
  const [appsOpen, setAppsOpen] = React.useState(false);
  const [appIndex, setAppIndex] = React.useState(0);
  const [slashDismissed, setSlashDismissed] = React.useState(false);
  // "Image": the next message asks ChatGPT's image model for an image (also detected from the text).
  const [imageMode, setImageMode] = React.useState(false);
  // "Recherche approfondie": the next message asks for a plan of web searches, then a report (one or the other with Image).
  const [researchMode, setResearchMode] = React.useState(false);
  // While dictating, the recording bar takes the whole toolbar line (nothing overlaps).
  const [dictating, setDictating] = React.useState(false);
  // What is being dictated, shown under the message box while the person talks.
  const [liveDictation, setLiveDictation] = React.useState("");
  const fileInput = React.useRef<HTMLInputElement>(null);
  const textarea = React.useRef<HTMLTextAreaElement>(null);
  // The "+" menu closed with Escape gives the focus back to "+" (where the keyboard was); a choice returns to the text.
  const plusEscaped = React.useRef(false);
  const [inputScroll, setInputScroll] = React.useState(0);
  const [previewKey, setPreviewKey] = React.useState<string | null>(null);
  const hide = useHideComposer({
    text: input,
    files: attachments.filter((a) => a.id && a.kind === "document" && a.text).map((a) => ({ key: a.key, filename: a.filename, text: a.text!, spans: a.spans ?? [] })),
    initialAuto: (lastHideModes?.length ? lastHideModes : hideSettings.defaultModes).includes("automatic"),
    // Attached files follow the company's default (Automatic covers them unless someone turns it off).
    initialDocuments: hideSettings.defaultModes.includes("automatic") || hideSettings.defaultModes.includes("documents"),
    autoCategories: hideSettings.autoCategories,
  });
  const uploading = attachments.some((a) => a.uploading);
  const canSend = !busy && !pendingElsewhere && !inputBlocked && !uploading && (input.trim().length > 0 || attachments.some((a) => a.id));

  React.useImperativeHandle(ref, () => ({
    draft: () => ({ text: input, attachments, imageMode, researchMode, canSend, hide }),
    clear: () => {
      setInput("");
      setAttachments([]);
      setImageMode(false);
      setResearchMode(false);
    },
    restore: (text, files) => {
      setInput(text);
      setAttachments(files);
    },
    fill: (text) => {
      setInput(text);
      textarea.current?.focus();
    },
  }));

  // The header's client suggestion reads the text from here: typed text as it changes (below), any other change
  // (dictation, a shortcut, a draft, a send) before the frame is drawn.
  React.useLayoutEffect(() => {
    composerText.set(input);
  }, [composerText, input]);

  // The input grows with its text. Browsers that size a field to its content do it in CSS
  // (field-sizing), with no measuring: measuring here made the whole page lay itself out twice per key.
  React.useEffect(() => {
    const el = textarea.current;
    if (!el || FIELD_SIZING) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [input]);

  // Drafts are kept per conversation in this browser, and come back when the person returns.
  const draftKey = `${DRAFT_KEY}${conversationId ?? "new"}`;
  const hadText = React.useRef(false);
  React.useEffect(() => {
    // A box the person empties forgets its draft at once (an older text never comes back); typing is saved
    // after a pause. A box that is empty because the page just opened leaves the saved draft alone.
    if (!input.trim()) {
      if (hadText.current) writeLocal(draftKey, null);
      hadText.current = false;
      return;
    }
    hadText.current = true;
    const timer = window.setTimeout(() => writeLocal(draftKey, input), 400);
    return () => window.clearTimeout(timer);
  }, [draftKey, input]);

  // A tool run: its first message (the filled form) was prepared by the library page. With auto-protect
  // on it is sent right away; otherwise it waits in the input so the person can protect what they want.
  const runKey = openedId && openedEmpty ? `${RUN_STORAGE_PREFIX}${openedId}` : null;
  const pendingRun = React.useSyncExternalStore(noSubscription, () => (runKey ? readSession(runKey) : null), () => null);
  const [runText, setRunText] = React.useState<string | null>(null);
  if (pendingRun && runText === null) {
    const run = parseRun(pendingRun);
    setRunText(run.message);
    setInput(run.message);
    // Files given in the form were uploaded already: they go with the first message.
    if (run.attachments.length) setAttachments(run.attachments.map((a) => ({ ...a, key: a.id, uploading: false })));
  }
  const runSent = React.useRef(false);
  // A draft left in this conversation comes back (unless a tool run fills the input).
  const savedDraft = React.useSyncExternalStore(noSubscription, () => readLocal(`${DRAFT_KEY}${openedId ?? "new"}`), () => null);
  const [draftRestored, setDraftRestored] = React.useState(false);
  // Once the person has written (or dictated) here, the box is theirs: emptying it never brings an
  // older draft back.
  if (!draftRestored && (input !== "" || pendingRun)) setDraftRestored(true);
  else if (!draftRestored && savedDraft && input === "") {
    setDraftRestored(true);
    setInput(savedDraft);
  }
  React.useEffect(() => {
    if (!runKey || runText === null || runSent.current || input !== runText) return;
    runSent.current = true;
    try {
      sessionStorage.removeItem(runKey);
    } catch {
      // Storage unavailable: nothing to clean.
    }
    if (hide.auto) void onSend();
  });

  // Mentions: "@IA" (the selected model or Auto), "@Claude", "@ChatGPT", "@Gemini" for allowed providers.
  const mentionOptions = React.useMemo(() => {
    const selected = models.find((m) => m.id === modelChoice);
    const options: MentionOption[] = [
      {
        token: tCollab("aiToken"),
        aliases: ["ai", "ia"],
        provider: null,
        hint: modelChoice === MODEL_CHOICE_AUTO ? tCollab("mentionAuto") : selected ? modelDisplay(selected.provider, selected.label).brand : tCollab("mentionSelected"),
      },
    ];
    for (const provider of PROVIDER_IDS) {
      const usable = models.filter((m) => m.provider === provider && m.available);
      const model = usable.find((m) => m.tier === "balanced") ?? usable[0];
      if (model) options.push({ ...PROVIDER_TOKENS[provider], provider, hint: modelDisplay(provider, model.label).name });
    }
    // Named specialists (modules/agents/named-assistants.ts): not inside a conversation started from an app.
    if (!inAgent) options.push({ token: "Albert", aliases: [], provider: null, hint: tCollab("albertHint"), specialist: true });
    return options;
  }, [models, modelChoice, tCollab, inAgent]);
  const allMentionOptions: MentionOption[] = group
    ? [...mentionOptions, ...otherTokens.map((o) => ({ token: o.token, aliases: [], provider: null, hint: o.person.name, person: { name: o.person.name, avatarUrl: o.person.avatarUrl } }))]
    : mentionOptions;
  // "@…" opens the list in a group (to call the AI or a colleague) and alone (a model, or Albert).
  const mention = mentionAt(input, caret);
  const mentionMatches =
    mention && mention.start !== mentionDismissed && !allMentionOptions.some((o) => [o.token, ...o.aliases].some((n) => n.toLowerCase() === mention.query.toLowerCase()))
      ? filterMentions(allMentionOptions, mention.query)
      : [];
  const activeMention = Math.min(mentionIndex, Math.max(mentionMatches.length - 1, 0));
  const slash = /^\/[^\s/]*$/.test(input) && !slashDismissed ? input.slice(1) : null;
  const appQuery = slash ?? (appsOpen ? "" : null);
  const pickerApps = usePickerApps(appQuery !== null);
  const appMatches = appQuery === null ? [] : filterApps(pickerApps, appQuery);
  // "/" also offers to start a document, a presentation, a spreadsheet or an image here, in the chat.
  const shortcutMatches = slash !== null && !inAgent ? filterShortcuts(slash, images) : [];
  const pickerCount = shortcutMatches.length + appMatches.length;
  const activeApp = Math.min(appIndex, Math.max(pickerCount - 1, 0));

  function closeApps() {
    setAppsOpen(false);
    if (slash !== null) setSlashDismissed(true);
  }

  /** A creation shortcut: the composer gets a starting sentence (or Image mode), the person completes it. */
  function pickShortcut(shortcut: CreateShortcut) {
    setAppsOpen(false);
    if (shortcut === "image") {
      setImageMode(true);
      setInput("");
      requestAnimationFrame(() => textarea.current?.focus());
      return;
    }
    const start = tApps(`shortcutPrompt.${shortcut as Exclude<CreateShortcut, "image">}`);
    setInput(start);
    setCaret(start.length);
    requestAnimationFrame(() => {
      textarea.current?.focus();
      textarea.current?.setSelectionRange(start.length, start.length);
    });
  }

  function pickApp(app: { id: string }) {
    setAppsOpen(false);
    if (slash !== null) setInput("");
    router.push(clientId ? `/apps/${app.id}?client=${clientId}` : `/apps/${app.id}`);
  }

  /** Dictated text follows what was already typed, then the caret waits after it for a read-through. */
  function insertDictation(text: string) {
    insertAtCaret(input.length, input.length, (input && !/\s$/.test(input) ? " " : "") + text);
  }

  /** "Show the original": the tidied dictation, if still in the box, gives way to what was transcribed. */
  function replaceDictation(from: string, to: string) {
    const at = input.lastIndexOf(from);
    if (at < 0) return false;
    insertAtCaret(at, at + from.length, to);
    return true;
  }

  function insertAtCaret(start: number, end: number, text: string) {
    const el = textarea.current;
    const position = start + text.length;
    setInput(input.slice(0, start) + text + input.slice(end));
    setCaret(position);
    setMentionIndex(0);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(position, position);
    });
  }

  function pickMention(option: MentionOption) {
    if (mention) insertAtCaret(mention.start, mention.start + 1 + mention.query.length, `@${option.token} `);
  }

  /** The "@" button: starts a mention where the caret is. */
  function startMention() {
    const at = textarea.current?.selectionStart ?? input.length;
    setMentionDismissed(null);
    insertAtCaret(at, at, at > 0 && !/\s/.test(input[at - 1]) ? " @" : "@");
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_ATTACHMENTS_PER_MESSAGE - attachments.length;
    const list = Array.from(files).slice(0, Math.max(room, 0));
    if (files.length > list.length) toast.error(t("attachLimit", { max: MAX_ATTACHMENTS_PER_MESSAGE }));
    const valid = list.filter((f) => {
      const ext = extensionOf(f.name);
      if (!ext) toast.error(t("attachErrors.attachment_type", { name: f.name }));
      else if (f.size > MAX_ATTACHMENT_BYTES) toast.error(t("attachErrors.attachment_too_large", { name: f.name }));
      return ext && f.size <= MAX_ATTACHMENT_BYTES;
    });
    if (valid.length === 0) return;
    const id = await ensureConversation();
    if (!id) return;
    // Files go straight to storage, then our server checks them (no size limit of the hosting on the way). Loaded when
    // a file is added, not with the chat.
    const direct = await import("@/modules/uploads/ui/direct-upload").catch(() => null);

    await Promise.all(
      valid.map(async (file) => {
        const key = `${file.name}-${crypto.randomUUID()}`;
        const kind = ATTACHMENT_TYPES[extensionOf(file.name)!].kind;
        setAttachments((current) => [...current, { key, filename: file.name, kind, uploading: true }]);
        const sent = direct
          ? await direct.uploadThrough<{ id: string; filename: string; kind: "image" | "document"; truncated: boolean; hasText: boolean; text?: string; spans?: Span[] }>(
              `/api/conversations/${id}/attachments`,
              file,
            )
          : null;
        if (!sent?.ok) {
          setAttachments((current) => current.filter((a) => a.key !== key));
          const code = sent?.error ?? "upload_failed";
          const known = ["attachment_type", "attachment_too_large", "attachment_unreadable", "upload_failed"].includes(code) ? code : "upload_failed";
          toast.error(t(`attachErrors.${known as "upload_failed"}`, { name: file.name }));
          return;
        }
        const body = sent.data;
        if (!body.hasText) toast.warning(t("noTextFound", { name: file.name }));
        setAttachments((current) =>
          current.map((a) => (a.key === key ? { ...a, id: body.id, truncated: body.truncated, uploading: false, text: body.text, spans: body.spans } : a)),
        );
      }),
    );
  }

  async function removeAttachment(a: PendingAttachment) {
    setAttachments((current) => current.filter((x) => x.key !== a.key));
    if (a.id) await runAction(() => removePendingAttachmentAction({ attachmentId: a.id! }));
  }

  // What the box shows: the text, then the words being dictated (they land for good once it ends).
  const shownInput = dictating && liveDictation ? `${input}${input && !/\s$/.test(input) ? " " : ""}${liveDictation}` : input;

  return (
    <>
      <HideBar state={hide} onProtectAndSend={() => void onSend(hide.payloadProtectingAll())} onSendAnyway={() => void onSend(hide.payload())} />
      <LiquidGlass
        material="panel"
        reach={34}
        className={cn(
          "chat-composer relative rounded-[28px] border transition-[border-color,box-shadow] duration-[var(--dur-micro)] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/15",
          inputBlocked && "opacity-60",
        )}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!blocked && canAttach) void addFiles(e.dataTransfer.files);
        }}
        onPaste={(e) => {
          // Pasted files and screenshots are attached like dropped ones; pasted text stays text.
          if (e.clipboardData.files.length > 0 && !blocked && canAttach) {
            e.preventDefault();
            void addFiles(e.clipboardData.files);
          }
        }}
      >
        {mentionMatches.length > 0 ? <MentionMenu options={mentionMatches} active={activeMention} onPick={pickMention} /> : null}
        {appQuery !== null ? <AppPickerMenu apps={appMatches} shortcuts={shortcutMatches} loading={pickerApps === null} active={activeApp} onPick={pickApp} onShortcut={pickShortcut} /> : null}
        {attachments.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 px-3 pt-3">
            {attachments.map((a) => {
              const file = hide.files.find((f) => f.key === a.key);
              return (
                <AttachmentChip
                  key={a.key}
                  attachment={a}
                  pending={a.uploading}
                  onRemove={a.uploading ? undefined : () => removeAttachment(a)}
                  removeLabel={t("removeAttachment", { name: a.filename })}
                  hideBadge={
                    a.kind === "image" && !a.uploading
                      ? { tone: "muted", label: tHide("imageNotMasked") }
                      : file && file.visible.length > 0
                        ? { tone: "visible", label: tHide("fileToCheck", { count: file.visible.length }) }
                        : file && file.masked.length > 0
                          ? { tone: "protected", label: tHide("fileProtected", { count: file.masked.length }) }
                          : undefined
                  }
                  onOpen={file ? () => setPreviewKey(a.key) : undefined}
                />
              );
            })}
          </div>
        ) : null}
        <div className="relative">
          <HideOverlay text={shownInput} state={hide} scrollTop={inputScroll} className={TEXTAREA_LAYOUT} />
          <textarea
            ref={textarea}
            value={shownInput}
            // While dictating, the words appear right in the box (like Claude); typing waits until it ends.
            readOnly={dictating}
            disabled={inputBlocked}
            onChange={(e) => {
              setInput(e.target.value);
              // Given at once (not after drawing): the header's suggestion is drawn in the same pass as the box.
              composerText.set(e.target.value);
              setCaret(e.target.selectionStart);
              setMentionIndex(0);
              setAppIndex(0);
              if (!e.target.value.startsWith("/")) setSlashDismissed(false);
              if (group) onTyping();
            }}
            onKeyDown={(e) => {
              if (appQuery !== null && !e.nativeEvent.isComposing) {
                const count = pickerCount;
                if (count > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault();
                  setAppIndex((activeApp + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
                  return;
                }
                if (count > 0 && ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab")) {
                  e.preventDefault();
                  if (activeApp < shortcutMatches.length) pickShortcut(shortcutMatches[activeApp]);
                  else pickApp(appMatches[activeApp - shortcutMatches.length]);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  closeApps();
                  return;
                }
              }
              if (mentionMatches.length > 0 && !e.nativeEvent.isComposing) {
                const count = mentionMatches.length;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setMentionIndex((activeMention + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
                  return;
                }
                if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                  e.preventDefault();
                  pickMention(mentionMatches[activeMention]);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setMentionDismissed(mention?.start ?? null);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void onSend();
              }
            }}
            onScroll={(e) => setInputScroll(e.currentTarget.scrollTop)}
            // Hide: a click on a red item protects it (green, struck), on a green one leaves it visible;
            // any selected passage can be protected.
            onClick={(e) => {
              const el = e.currentTarget;
              if (el.selectionStart === el.selectionEnd) hide.toggleAt(el.selectionStart);
            }}
            onSelect={(e) => {
              const el = e.currentTarget;
              setCaret(el.selectionStart);
              const selected = input.slice(el.selectionStart, el.selectionEnd).trim();
              hide.setSelection(selected.length >= 2 ? selected : null);
            }}
            rows={1}
            placeholder={imageMode ? t("imagePlaceholder") : researchMode ? t("researchPlaceholder") : group ? tCollab("groupPlaceholder") : t("placeholder")}
            aria-label={group ? tCollab("groupPlaceholder") : t("placeholder")}
            className={cn(
              TEXTAREA_LAYOUT,
              // The visible text is drawn by HideOverlay underneath.
              "relative block max-h-60 w-full resize-none [field-sizing:content] bg-transparent text-transparent caret-foreground outline-none [scrollbar-width:none] selection:bg-brand/25 selection:text-transparent placeholder:text-muted-foreground/80 disabled:cursor-not-allowed",
            )}
          />
        </div>
        {/* The toolbar. A container: in a narrow composer (workspace open, small window) labels give way to icons. */}
        <div className="@container flex min-w-0 items-center gap-1 px-2.5 pb-2.5">
          {/* "+": attach a file, call an app, create an image (the tools stay one click away; a new tool is one more
              item here). Not modal: opening it does not restyle the page (see ModelPicker). */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t("moreActions")} title={t("moreActions")} disabled={inputBlocked} className="size-9 rounded-full text-foreground/80">
                <PlusIcon className="size-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              side="top"
              className="w-72"
              // The message box keeps the focus: typing goes on where it was. Escape returns to "+" (WCAG 2.4.3).
              onEscapeKeyDown={() => {
                plusEscaped.current = true;
              }}
              onCloseAutoFocus={(e) => {
                if (plusEscaped.current) {
                  plusEscaped.current = false;
                  return;
                }
                e.preventDefault();
                textarea.current?.focus();
              }}
            >
              {canAttach ? (
                <DropdownMenuItem disabled={blocked || busy || attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE} onSelect={() => fileInput.current?.click()}>
                  <PaperclipIcon />
                  {t("attach")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                onSelect={() => {
                  setAppIndex(0);
                  setAppsOpen(true);
                }}
              >
                <LayoutGridIcon />
                {tApps("picker")}
              </DropdownMenuItem>
              {images && !inAgent ? (
                <DropdownMenuCheckboxItem
                  checked={imageMode}
                  onCheckedChange={(on) => {
                    setImageMode(on === true);
                    if (on === true) setResearchMode(false);
                  }}
                >
                  <ImageIcon className="size-4 text-muted-foreground" />
                  {t("imageModeHint")}
                </DropdownMenuCheckboxItem>
              ) : null}
              {!inAgent ? (
                <DropdownMenuCheckboxItem
                  checked={researchMode}
                  onCheckedChange={(on) => {
                    setResearchMode(on === true);
                    if (on === true) {
                      setImageMode(false);
                      // The plan's dialog and the progress are fetched now: they show at once when needed.
                      void import("@/modules/research/ui/research-dialog").catch(() => undefined);
                      void import("@/modules/research/ui/research-progress").catch(() => undefined);
                    }
                  }}
                >
                  <GlobeIcon className="size-4 text-muted-foreground" />
                  {t("researchModeHint")}
                </DropdownMenuCheckboxItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          {imageMode && images && !inAgent ? (
            // The tool in use, as a pill: a click puts it away.
            <Tooltip content={t("imageModeOff")}>
              <Button
                variant="ghost"
                size="sm"
                aria-pressed
                aria-label={t("imageModeOff")}
                disabled={inputBlocked}
                onClick={() => {
                  setImageMode(false);
                  textarea.current?.focus();
                }}
                className="h-8 gap-1.5 rounded-full px-2.5 text-[13px] text-brand hover:bg-brand-soft"
              >
                <ImageIcon />
                {t("imageMode")}
                <XIcon className="size-3.5 opacity-70" />
              </Button>
            </Tooltip>
          ) : null}
          {researchMode && !inAgent ? (
            <Tooltip content={t("researchModeOff")}>
              <Button
                variant="ghost"
                size="sm"
                aria-pressed
                aria-label={t("researchModeOff")}
                disabled={inputBlocked}
                onClick={() => {
                  setResearchMode(false);
                  textarea.current?.focus();
                }}
                className="h-8 gap-1.5 rounded-full px-2.5 text-[13px] text-brand hover:bg-brand-soft"
              >
                <GlobeIcon />
                <span className="hidden @sm:inline">{t("researchMode")}</span>
                <XIcon className="size-3.5 opacity-70" />
              </Button>
            </Tooltip>
          ) : null}
          {group ? (
            <Tooltip content={tCollab("mentionButton")}>
              <Button variant="ghost" size="icon-sm" aria-label={tCollab("mentionButton")} disabled={inputBlocked} onClick={startMention} className="size-9 rounded-full">
                <AtSignIcon />
              </Button>
            </Tooltip>
          ) : null}
          <input
            ref={fileInput}
            type="file"
            multiple
            accept={ATTACHMENT_ACCEPT}
            className="hidden"
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <AutoSwitch state={hide} disabled={inputBlocked} />
          <div className="flex-1" />
          {dictation ? (
            <DictationButton
              disabled={inputBlocked}
              onText={insertDictation}
              // The send arrow: what was typed, then the dictated text, sent at once.
              onSend={(text) => void onSend(undefined, `${input.trim()}${input.trim() ? " " : ""}${text}`, true)}
              onRecordingChange={setDictating}
              onLive={setLiveDictation}
              onReplace={replaceDictation}
              shortcut
            />
          ) : null}
          {dictating ? null : busy ? (
            <Button size="icon" variant="brand" aria-label={t("stop")} onClick={onStop} className="size-9 rounded-full">
              <SquareIcon className="size-3.5 fill-current" />
            </Button>
          ) : (
            <Button
              size="icon"
              variant="brand"
              aria-label={t("send")}
              disabled={!canSend}
              onClick={() => void onSend()}
              className="size-9 rounded-full disabled:bg-foreground/15 disabled:text-background disabled:opacity-100"
            >
              <ArrowUpIcon className="size-[18px]" />
            </Button>
          )}
        </div>
      </LiquidGlass>
      <p className="text-center text-[11px] text-muted-foreground">{fakeMode ? t("fakeMode") : t("disclaimer")}</p>
      <FilePreview file={hide.files.find((f) => f.key === previewKey) ?? null} state={hide} onClose={() => setPreviewKey(null)} />
    </>
  );
});

/** Under the message box of a new conversation: three ideas to start with. */
export function StarterIdeas({ onPick }: { onPick: (text: string) => void }) {
  const t = useTranslations("chat");
  const suggestions = [t("suggestion1"), t("suggestion2"), t("suggestion3")];
  return (
    <div className="mx-auto flex max-w-2xl flex-wrap justify-center gap-2 px-4 pt-5">
      {suggestions.map((s) => (
        <button
          key={s}
          type="button"
          onClick={() => onPick(s)}
          className="rounded-full border px-3.5 py-2 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {s}
        </button>
      ))}
    </div>
  );
}

const noSubscription = () => () => {};

/** A pending run as stored by the library page (older entries were the message alone). */
function parseRun(raw: string): PendingRun {
  try {
    const value = JSON.parse(raw) as Partial<PendingRun>;
    if (typeof value?.message === "string") return { message: value.message, attachments: Array.isArray(value.attachments) ? value.attachments : [] };
  } catch {
    // Not JSON: the message itself.
  }
  return { message: raw, attachments: [] };
}
