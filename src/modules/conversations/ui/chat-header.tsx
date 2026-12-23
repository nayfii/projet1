"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  ArrowRightLeftIcon,
  BrainCircuitIcon,
  BrainIcon,
  BriefcaseIcon,
  CheckIcon,
  LightbulbIcon,
  LogOutIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  UnlinkIcon,
  WandSparklesIcon,
  WorkflowIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WhenOpened } from "@/components/ui/when-opened";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { runAction } from "@/lib/action-client";
import { deleteConversationAction, renameConversationAction, setConversationFeedMemoryAction } from "../server/actions";
import { useChatList } from "./chat-list";
import { EditableTitle } from "./editable-title";
import { ModelPicker, type PickerModel } from "./model-picker";
import { detectClientMention } from "@/modules/clients/detect";
import { leaveConversationAction } from "@/modules/collaboration/server/actions";
import type { Colleague, Participant } from "@/modules/collaboration/server/queries";
import { ParticipantsBar } from "@/modules/collaboration/ui/people";
import type { ToolEditorContext } from "@/modules/agents/ui/turn-into-tool-dialog";
import { useComposerText, type ComposerText } from "./composer-text";
import { workflowFromConversationAction } from "@/modules/workflows/server/chat-actions";

// Loaded the first time it opens: the tool editor and its checks are not part of the chat's first load.
// Windows opened now and then: their code comes with the first opening.
const ConversationSuggestions = React.lazy(() => import("@/modules/memory/ui/conversation-suggestions").then((m) => ({ default: m.ConversationSuggestions })));
const NewClientDialog = React.lazy(() => import("@/modules/clients/ui/new-client-dialog").then((m) => ({ default: m.NewClientDialog })));
const TransferDialog = React.lazy(() => import("@/modules/collaboration/ui/transfer-dialog").then((m) => ({ default: m.TransferDialog })));
const TurnIntoToolDialog = dynamic(() => import("@/modules/agents/ui/turn-into-tool-dialog").then((m) => m.TurnIntoToolDialog), { ssr: false });

type ClientOption = { id: string; name: string; restricted?: boolean };

/**
 * The conversation's header (CHAT_PARITY 14.3): the model for the next answer, the title, the app it runs,
 * who takes part, the linked client (and the suggestion to link one), whether it teaches the client's memory,
 * and the "⋯" menu with its dialogs. Memoised with stable callbacks: a streamed answer or typing does not
 * draw it again (the client suggestion alone follows the text being typed).
 */
export const ChatHeader = React.memo(function ChatHeader({
  conversationId,
  title,
  onTitle,
  modelChoice,
  models,
  autoEnabled,
  onModelChange,
  busy,
  readOnly,
  isOwner,
  agent,
  participants,
  online,
  canManagePeople,
  meId,
  onAddPeople,
  onParticipantsChanged,
  clientId,
  clientName,
  clients,
  canRestrictClients,
  onClientChange,
  onClientCreated,
  composerText,
  lastUserText,
  initialFeedMemory,
  onFeedMemoryDraft,
  hasMessages,
  hasAnswer,
  toolEditor,
  colleagues,
  onTransferred,
  tasks,
}: {
  conversationId: string | null;
  title: string | null;
  /** The title changed here (renamed): the page keeps it. */
  onTitle: (title: string | null) => void;
  modelChoice: string;
  models: PickerModel[];
  autoEnabled: boolean;
  onModelChange: (choice: string) => void;
  busy: boolean;
  readOnly: boolean;
  isOwner: boolean;
  agent: { id: string; name: string } | null;
  participants: Participant[];
  online: Set<string>;
  canManagePeople: boolean;
  meId: string;
  onAddPeople: () => void;
  onParticipantsChanged: () => void;
  clientId: string | null;
  clientName: string | null;
  clients: ClientOption[];
  canRestrictClients: boolean;
  /** Links the conversation to a client, or unlinks it (null). */
  onClientChange: (next: string | null, nextName?: string) => void;
  /** A client created from this conversation (then linked to it). */
  onClientCreated: (id: string, name: string) => void;
  /** The message box's text, for the "link to a client" suggestion. */
  composerText: ComposerText;
  /** The person's latest message, also read for that suggestion. */
  lastUserText: string;
  initialFeedMemory: boolean;
  /** « Apprend » / « Privé » chosen before the conversation exists: it is created with that choice. */
  onFeedMemoryDraft: (feed: boolean) => void;
  hasMessages: boolean;
  hasAnswer: boolean;
  toolEditor: ToolEditorContext;
  colleagues: Colleague[];
  onTransferred: (copyId: string | null) => void;
  /** This person's scheduled tasks posting into this conversation (CHAT_PARITY 17.2). */
  tasks: { id: string; name: string }[];
}) {
  const t = useTranslations("chat");
  const tCommon = useTranslations("common");
  const tCollab = useTranslations("collaboration");
  const tMemory = useTranslations("memory");
  const tConscious = useTranslations("consciousness");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const chatList = useChatList();
  const [renaming, setRenaming] = React.useState(false);
  const [suggesting, setSuggesting] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [transferring, setTransferring] = React.useState(false);
  const [leaving, setLeaving] = React.useState(false);
  const [turning, setTurning] = React.useState(false);
  // Mounted from its first opening on (then it stays, so it can animate closed).
  const [turningOpened, setTurningOpened] = React.useState(false);
  if (turning && !turningOpened) setTurningOpened(true);
  // The "link to a client" menu: a search field once the list gets long.
  const [clientQuery, setClientQuery] = React.useState("");
  const shownClients = React.useMemo(() => {
    const q = clientQuery.trim().toLowerCase();
    return q ? clients.filter((c) => c.name.toLowerCase().includes(q)) : clients;
  }, [clients, clientQuery]);
  const [creatingClient, setCreatingClient] = React.useState<string | null>(null);
  const [feedMemory, setFeedMemory] = React.useState(initialFeedMemory);

  async function toggleFeedMemory() {
    if (!conversationId) {
      // Not created yet: the choice goes with its creation at the first message (chat-view `ensureConversation`).
      const next = !feedMemory;
      setFeedMemory(next);
      onFeedMemoryDraft(next);
      return;
    }
    const next = !feedMemory;
    setFeedMemory(next);
    const result = await runAction(() => setConversationFeedMemoryAction({ conversationId, feed: next }), { description: t("changeNotSaved") });
    if (!result?.ok) {
      setFeedMemory(!next);
      if (result) toast.error(tErrors(result.error));
    }
  }

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-1.5 px-3 sm:px-4">
        {/* The model for the next answer, at the top like the best-known assistants; Auto included. */}
        <ModelPicker value={modelChoice} onChange={onModelChange} models={models} autoEnabled={autoEnabled} disabled={busy} placement="header" />
        {conversationId ? (
          // On a phone the title gives its room to the model (it stays in the menu and "⋯ → Renommer").
          <div className="flex min-w-0 flex-1 max-sm:invisible max-sm:w-0">
            <EditableTitle
              conversationId={conversationId}
              title={title}
              placeholder={t("newConversation")}
              canEdit={!readOnly}
              onRenamed={(next) => {
                onTitle(next);
                if (next) chatList.upsert({ id: conversationId, title: next });
              }}
            />
          </div>
        ) : (
          <h1 className="min-w-0 flex-1">
            <span className="sr-only">{t("newConversation")}</span>
          </h1>
        )}
        {agent ? (
          <Link
            href={`/apps/${agent.id}`}
            className="hidden max-w-48 items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground sm:inline-flex"
          >
            <WandSparklesIcon className="size-3.5 shrink-0 text-brand" />
            <span className="truncate">{agent.name}</span>
          </Link>
        ) : null}
        <ParticipantsBar
          participants={participants}
          online={online}
          onAdd={onAddPeople}
          canManage={canManagePeople}
          conversationId={conversationId}
          meId={meId}
          onChanged={onParticipantsChanged}
        />
        <ClientSuggestion
          enabled={!clientId && isOwner}
          composerText={composerText}
          lastUserText={lastUserText}
          clients={clients}
          onLink={(id) => onClientChange(id)}
          onCreate={setCreatingClient}
        />
        {isOwner ? (
          <DropdownMenu onOpenChange={(open) => !open && setClientQuery("")}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className={cn("min-w-12 max-w-32 shrink-[20] gap-1.5 text-muted-foreground sm:max-w-52", clientName && "text-foreground")}>
                <BriefcaseIcon />
                {/* On a phone, an unlinked conversation shows the icon only. A linked client's name gives way to the
                    model's first (it shrinks 20 times faster than the model picker: a short model name leaves it room,
                    a long one takes it), and below 360 px the icon stays alone, the name kept for screen readers. */}
                <span className={cn("min-w-0 truncate", clientName ? "max-[22.5rem]:sr-only" : "sr-only sm:not-sr-only")}>{clientName ?? t("linkClient")}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              {clients.length > 6 ? (
                <div className="p-1 pb-1.5">
                  <Input
                    value={clientQuery}
                    onChange={(e) => setClientQuery(e.target.value)}
                    // Typing goes to the field, not to the menu's type-to-select.
                    onKeyDown={(e) => e.stopPropagation()}
                    placeholder={t("clientSearch")}
                    aria-label={t("clientSearch")}
                    className="h-8 text-[13px]"
                  />
                </div>
              ) : null}
              {clients.length > 0 ? (
                <div className="max-h-64 overflow-y-auto">
                  {shownClients.map((c) => (
                    <DropdownMenuItem key={c.id} onSelect={() => onClientChange(c.id, c.name)}>
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      {c.id === clientId ? <CheckIcon className="text-brand" /> : null}
                    </DropdownMenuItem>
                  ))}
                  {shownClients.length === 0 ? <p className="px-2 py-1.5 text-[13px] text-muted-foreground">{t("clientNoMatch")}</p> : null}
                </div>
              ) : null}
              {clients.length > 0 ? <DropdownMenuSeparator /> : null}
              {/* Not linked: create a client and link it at once. Linked: detach the conversation from it. */}
              {clientId ? (
                <DropdownMenuItem onSelect={() => onClientChange(null)}>
                  <UnlinkIcon />
                  <span className="truncate">{t("unlinkClient", { name: clientName ?? "" })}</span>
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => setCreatingClient(clientQuery.trim())}>
                  <PlusIcon />
                  {t("newClient")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : clientName ? (
          // Only the person responsible for the conversation links it to a client.
          <span className="inline-flex min-w-0 max-w-52 shrink-[20] items-center gap-1.5 px-2 text-sm" title={clientName}>
            <BriefcaseIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate max-[22.5rem]:sr-only">{clientName}</span>
          </span>
        ) : null}
        {clientId && clientName ? (
          // Cendr Consciousness: whether this conversation teaches the client's memory (owner switches it).
          <Tooltip content={feedMemory ? tConscious("learningOnHint", { client: clientName }) : tConscious("learningOffHint")}>
            <button
              type="button"
              data-testid="learning-state"
              disabled={!isOwner}
              onClick={() => void toggleFeedMemory()}
              className={cn(
                "inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs transition-colors enabled:hover:bg-muted",
                feedMemory ? "text-brand" : "text-muted-foreground",
              )}
            >
              {feedMemory ? <BrainIcon className="size-3.5" /> : <BrainCircuitIcon className="size-3.5 opacity-60" />}
              <span className="sr-only sm:not-sr-only">{feedMemory ? tConscious("learningOn") : tConscious("learningOff")}</span>
            </button>
          </Tooltip>
        ) : null}
        {tasks.length > 0 ? (
          // Scheduled tasks posting here (CHAT_PARITY 17.2): one opens its workflow, several the list.
          <Link
            href={tasks.length === 1 ? `/workflows/${tasks[0].id}` : "/workflows"}
            data-testid="scheduled-tasks"
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <RefreshCwIcon className="size-3.5 text-brand" />
            <span className="max-sm:sr-only">{t("scheduledTasks", { count: tasks.length })}</span>
          </Link>
        ) : null}
        {conversationId ? (
          // "⋯": what can be done with the conversation (its dialogs follow the header).
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t("conversationActions")}>
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setSuggesting(true)} disabled={busy || !hasMessages}>
                <LightbulbIcon />
                {t("proposeMemory")}
              </DropdownMenuItem>
              {isOwner && clientId ? (
                <DropdownMenuItem onSelect={() => void toggleFeedMemory()}>
                  <BrainIcon />
                  {feedMemory ? tMemory("feedOff") : tMemory("feedOn")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => setTurning(true)} disabled={busy || !hasAnswer}>
                <WandSparklesIcon />
                {tCollab("turnIntoTool")}
              </DropdownMenuItem>
              {/* CHAT_PARITY 17.3: a new workflow, its copilot given this conversation (in the editor). */}
              <DropdownMenuItem
                onSelect={async () => {
                  if (!conversationId) return;
                  const result = await runAction(() => workflowFromConversationAction({ conversationId }));
                  if (!result) return;
                  if (!result.ok) toast.error(tErrors(result.error));
                  else router.push(`/workflows/${result.data!.id}?from=${conversationId}`);
                }}
                disabled={busy || !hasMessages}
              >
                <WorkflowIcon />
                {t("workflowFromConversation")}
              </DropdownMenuItem>
              {isOwner ? (
                <>
                  <DropdownMenuItem onSelect={() => setRenaming(true)}>
                    <PencilIcon />
                    {t("rename")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setTransferring(true)} disabled={busy}>
                    <ArrowRightLeftIcon />
                    {tCollab("transfer")}
                  </DropdownMenuItem>
                  <DropdownMenuItem destructive onSelect={() => setDeleting(true)}>
                    <Trash2Icon />
                    {t("delete")}
                  </DropdownMenuItem>
                </>
              ) : (
                <DropdownMenuItem destructive onSelect={() => setLeaving(true)}>
                  <LogOutIcon />
                  {tCollab("leave")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </header>

      <WhenOpened open={creatingClient !== null}>
        <NewClientDialog
          open={creatingClient !== null}
          onOpenChange={(open) => !open && setCreatingClient(null)}
          canRestrict={canRestrictClients}
          defaultName={creatingClient ?? undefined}
          linkConversationId={conversationId ?? undefined}
          onCreated={onClientCreated}
        />
      </WhenOpened>
      {conversationId ? (
        <WhenOpened open={suggesting}>
          <ConversationSuggestions open={suggesting} onOpenChange={setSuggesting} conversationId={conversationId} />
        </WhenOpened>
      ) : null}
      {conversationId && turningOpened ? <TurnIntoToolDialog conversationId={conversationId} open={turning} onOpenChange={setTurning} editor={toolEditor} /> : null}
      {conversationId ? (
        <WhenOpened open={transferring}>
          <TransferDialog
            open={transferring}
            onOpenChange={setTransferring}
            target={{ kind: "conversation", id: conversationId }}
            colleagues={colleagues}
            onTransferred={onTransferred}
          />
        </WhenOpened>
      ) : null}
      <Dialog open={leaving} onOpenChange={setLeaving}>
        <DialogContent className="max-w-md" closeLabel={tCommon("close")}>
          <DialogHeader>
            <DialogTitle>{tCollab("leaveTitle")}</DialogTitle>
            <DialogDescription>{tCollab("leaveBody")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setLeaving(false)}>
              {tCommon("cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                if (!conversationId) return;
                const result = await runAction(() => leaveConversationAction({ conversationId }));
                if (!result) return;
                if (!result.ok) {
                  toast.error(tErrors(result.error));
                  return;
                }
                chatList.remove(conversationId);
                setLeaving(false);
                toast.success(tCollab("left"));
                router.push("/chat");
              }}
            >
              {tCollab("leave")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <RenameDialog
        open={renaming}
        onOpenChange={setRenaming}
        initial={title ?? ""}
        onSave={async (value) => {
          if (!conversationId) return;
          const result = await runAction(() => renameConversationAction({ conversationId, title: value }));
          if (!result) return;
          if (!result.ok) {
            toast.error(t("renameFailed"));
            return;
          }
          onTitle(value);
          chatList.upsert({ id: conversationId, title: value });
          setRenaming(false);
        }}
      />
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="max-w-md" closeLabel={tCommon("close")}>
          <DialogHeader>
            <DialogTitle>{t("deleteTitle")}</DialogTitle>
            <DialogDescription>{t("deleteBody")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(false)}>
              {tCommon("cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                if (!conversationId) return;
                const result = await runAction(() => deleteConversationAction({ conversationId }));
                if (!result) return;
                if (!result.ok) {
                  toast.error(t("deleteFailed"));
                  return;
                }
                chatList.remove(conversationId);
                setDeleting(false);
                toast.success(t("deleted"));
                router.push("/chat");
              }}
            >
              {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
});

/**
 * A client named in an unlinked conversation (the person's latest message or what they are typing):
 * suggest linking it, or creating it (CLAUDE.md §11). The only part of the page that follows the typed text.
 */
function ClientSuggestion({
  enabled,
  composerText,
  lastUserText,
  clients,
  onLink,
  onCreate,
}: {
  /** Only in a conversation linked to no client, for the person responsible for it. */
  enabled: boolean;
  composerText: ComposerText;
  lastUserText: string;
  clients: ClientOption[];
  onLink: (id: string) => void;
  onCreate: (name: string) => void;
}) {
  const t = useTranslations("chat");
  const input = useComposerText(composerText, enabled);
  // A suggestion put away stays away (its client or name), also after linking and unlinking.
  const [dismissed, setDismissed] = React.useState<string | null>(null);
  const clientMention = enabled ? detectClientMention(`${lastUserText}\n${input}`, clients) : null;
  const mentionKey = clientMention ? (clientMention.kind === "link" ? clientMention.id : `new:${clientMention.name.toLowerCase()}`) : null;
  if (!clientMention || mentionKey === dismissed) return null;
  return (
    <span className="animate-nudge inline-flex h-8 min-w-0 max-w-64 items-center gap-0.5 rounded-full border border-brand/40 bg-brand-soft pr-1 pl-3 text-[13px]">
      <button type="button" className="truncate font-medium text-foreground" onClick={() => (clientMention.kind === "link" ? onLink(clientMention.id) : onCreate(clientMention.name))}>
        {clientMention.kind === "link" ? t("linkSuggestion", { name: clientMention.name }) : t("createClientSuggestion", { name: clientMention.name })}
      </button>
      <button
        type="button"
        aria-label={t("dismissSuggestion")}
        onClick={() => setDismissed(mentionKey)}
        className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        {"×"}
      </button>
    </span>
  );
}

function RenameDialog({
  open,
  onOpenChange,
  initial,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: string;
  onSave: (value: string) => Promise<void>;
}) {
  const t = useTranslations("chat");
  const tCommon = useTranslations("common");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" closeLabel={tCommon("close")}>
        <DialogHeader>
          <DialogTitle>{t("rename")}</DialogTitle>
        </DialogHeader>
        {open ? (
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              const value = String(new FormData(e.currentTarget).get("title") ?? "").trim();
              if (value) await onSave(value);
            }}
          >
            <Input name="title" defaultValue={initial} maxLength={200} autoFocus aria-label={t("rename")} />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                {tCommon("cancel")}
              </Button>
              <Button type="submit">{tCommon("save")}</Button>
            </DialogFooter>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
