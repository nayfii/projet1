"use client";

import type { MemoryKind } from "../types";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  BookmarkIcon,
  CheckIcon,
  HistoryIcon,
  CalendarClockIcon,
  FileTextIcon,
  LightbulbIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input, Textarea } from "@/components/ui/input";
import { Spinner } from "@/components/ui/form";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { AnimatePresence, motion } from "motion/react";
import { PRESET, SPRING } from "@/lib/motion";
import { AnimatedNumber } from "@/components/motion/animated-number";
import { GlideGroup, GlideIndicator } from "@/components/motion/glide";
import type { DocumentRow, EntryRow, SuggestionRow } from "../server/queries";
import { decideSuggestionAction, deleteDocumentAction, deleteEntryAction, proposePromotionAction } from "../server/actions";
import { EntryDialog } from "./entry-dialog";
import { DocumentUploader } from "./document-uploader";
import { AppFilePicker, type PickerConnection } from "@/modules/integrations/ui/app-file-picker";
import { useActionTransition, runAction } from "@/lib/action-client";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { confirmFactAction, entryVersionsAction, setFactExpiredAction, type EntryVersion } from "../server/consciousness-actions";
import { freshness } from "../freshness";

type Tab = "entries" | "documents" | "suggestions";

export function MemorySpaceView({
  space,
  entries,
  documents,
  suggestions,
  totals = null,
  appConnections = [],
}: {
  space: { spaceId: string; kind: MemoryKind; canWrite: boolean; label: string };
  entries: EntryRow[];
  documents: DocumentRow[];
  suggestions: SuggestionRow[];
  /** How many there are in all, when a list shows only the most recent ones (null: all are shown). */
  totals?: { entries: number | null; documents: number | null } | null;
  /** Connected apps holding documents (Drive, OneDrive, Notion) this person may read through. */
  appConnections?: PickerConnection[];
}) {
  const t = useTranslations("memory");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  // A document read from a connected app goes in like an uploaded one (same rights, quota and indexing).
  const addFromApp = async (spaceId: string, file: { name: string; text: string }) => {
    const document = new File([file.text], `${file.name.replace(/[\\/:*?"<>|]/g, " ").slice(0, 200)}.md`, { type: "text/markdown" });
    // Straight to storage, then confirmed by our server; loaded when a document is added.
    const sent = await import("@/modules/uploads/ui/direct-upload")
      .then(({ uploadThrough }) => uploadThrough(`/api/memory/${spaceId}/documents`, document))
      .catch(() => ({ ok: false as const, status: 0, error: "upload_failed" }));
    if (!sent.ok) {
      toast.error(tErrors(sent.error as "unknown"));
      return false;
    }
    toast.success(t("documentAdded"));
    router.refresh();
    return true;
  };
  const [tab, setTab] = React.useState<Tab>(suggestions.length > 0 && space.canWrite ? "suggestions" : "entries");
  const [creating, setCreating] = React.useState(false);
  const processing = documents.some((d) => d.status === "processing");

  // Documents are read and indexed on the server after upload: refresh until they are ready.
  React.useEffect(() => {
    if (!processing) return;
    const timer = setInterval(() => router.refresh(), 2000);
    return () => clearInterval(timer);
  }, [processing, router]);

  const tabs: { key: Tab; label: string; count: number; show: boolean }[] = [
    { key: "entries", label: t("tabEntries"), count: Math.max(totals?.entries ?? 0, entries.length), show: true },
    { key: "documents", label: t("tabDocuments"), count: Math.max(totals?.documents ?? 0, documents.length), show: true },
    { key: "suggestions", label: t("tabSuggestions"), count: suggestions.length, show: suggestions.length > 0 },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <GlideGroup>
          <div className="glass-subtle isolate flex gap-1 rounded-full border p-1" role="tablist">
            {tabs
              .filter((x) => x.show)
              .map((x) => (
                <button
                  key={x.key}
                  role="tab"
                  aria-selected={tab === x.key}
                  onClick={() => setTab(x.key)}
                  className={cn("relative flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] transition-colors", tab === x.key ? "font-medium" : "text-muted-foreground hover:text-foreground")}
                >
                  {tab === x.key ? <GlideIndicator className="bg-[var(--glass-selected)] shadow-[inset_0_1px_0_0_var(--glass-highlight),0_0_0_1px_var(--glass-ring)]" /> : null}
                  {x.label}
                  <AnimatedNumber value={x.count} className="text-muted-foreground" />
                </button>
              ))}
          </div>
        </GlideGroup>
        {space.canWrite ? (
          <div className="flex gap-2">
            {tab === "documents" ? (
              <>
                <AppFilePicker connections={appConnections} onPicked={(file) => addFromApp(space.spaceId, file)} />
                <DocumentUploader spaceId={space.spaceId} onUploaded={() => router.refresh()} />
              </>
            ) : (
              <Button onClick={() => setCreating(true)}>
                <PlusIcon />
                {t("newEntry")}
              </Button>
            )}
          </div>
        ) : null}
      </div>

      {tab === "entries" ? <EntriesList entries={entries} space={space} onCreate={() => setCreating(true)} /> : null}
      {tab === "documents" ? <DocumentsList documents={documents} canWrite={space.canWrite} spaceId={space.spaceId} /> : null}
      {tab === "suggestions" ? <SuggestionsList suggestions={suggestions} canWrite={space.canWrite} /> : null}
      {tab === "entries" && (totals?.entries ?? 0) > entries.length ? (
        <p className="text-center text-xs text-muted-foreground">{t("listBounded", { shown: entries.length, total: totals!.entries! })}</p>
      ) : null}
      {tab === "documents" && (totals?.documents ?? 0) > documents.length ? (
        <p className="text-center text-xs text-muted-foreground">{t("listBounded", { shown: documents.length, total: totals!.documents! })}</p>
      ) : null}

      <EntryDialog
        open={creating}
        onOpenChange={setCreating}
        targets={[{ spaceId: space.spaceId, label: space.label }]}
        initial={{ title: "", content: "", spaceId: space.spaceId }}
        onSaved={() => router.refresh()}
      />
    </div>
  );
}

function EntriesList({
  entries,
  space,
  onCreate,
}: {
  entries: EntryRow[];
  space: { spaceId: string; kind: MemoryKind; canWrite: boolean; label: string };
  onCreate: () => void;
}) {
  const t = useTranslations("memory");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const router = useRouter();
  const [editing, setEditing] = React.useState<EntryRow | null>(null);
  const [deleting, setDeleting] = React.useState<EntryRow | null>(null);
  const [busy, startBusy] = useActionTransition();
  const [highlight, setHighlight] = React.useState<string | null>(null);
  const tc = useTranslations("consciousness.control");

  React.useEffect(() => {
    const id = window.location.hash.replace("#entry-", "");
    if (!id) return;
    const el = document.getElementById(`entry-${id}`);
    el?.scrollIntoView({ block: "center" });
    const timer = setTimeout(() => setHighlight(id), 0);
    return () => clearTimeout(timer);
  }, []);

  if (entries.length === 0) {
    return (
      <EmptyState
        icon={<BookmarkIcon />}
        title={t("noEntries")}
        description={space.canWrite ? t("noEntriesWriter") : t("noEntriesReader")}
        action={
          space.canWrite ? (
            <Button variant="outline" onClick={onCreate}>
              <PlusIcon />
              {t("newEntry")}
            </Button>
          ) : null
        }
      />
    );
  }

  // "Still true" restarts its freshness; "No longer true" keeps it as history (undo in the notice).
  const setFact = (entry: EntryRow, what: "confirm" | "expire") =>
    startBusy(async () => {
      const result = await runAction(() => (what === "confirm" ? confirmFactAction({ entryId: entry.id }) : setFactExpiredAction({ entryId: entry.id, expired: true })));
      if (!result) return;
      if (!result.ok) return void toast.error(tErrors(result.error));
      toast.success(
        what === "confirm" ? tc("confirmed") : tc("expired"),
        what === "expire"
          ? { action: { label: tc("undo"), onClick: () => void setFactExpiredAction({ entryId: entry.id, expired: false }).then(() => router.refresh()) } }
          : undefined,
      );
      router.refresh();
    });

  const promote = (entry: EntryRow) =>
    startBusy(async () => {
      const result = await proposePromotionAction({ entryId: entry.id });
      if (!result.ok) toast.error(t(`taskErrors.${result.error}`));
      else if (result.proposed) toast.success(t("promotionProposed"));
      else toast.info(t("nothingGeneral"));
    });

  // An entry added appears where it lands, one deleted leaves at once and the others close the gap.
  return (
    <div className="relative flex flex-col gap-3">
      <AnimatePresence initial={false} mode="popLayout">
      {entries.map((e) => (
        <motion.div key={e.id} layout="position" variants={PRESET.pop} initial="hidden" animate="shown" exit="exit" transition={{ layout: SPRING.layout }}>
        <Card id={`entry-${e.id}`} className={cn("p-5 transition-shadow", highlight === e.id && "ring-2 ring-brand/40")}>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{e.title}</p>
              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">{e.content}</p>
              <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <SourceBadge entry={e} />
                <span>
                  {t("byOn", { author: e.author ?? t("formerMember"), date: format.dateTime(new Date(e.createdAt), { dateStyle: "medium" }) })}
                </span>
                {e.updatedAt !== e.createdAt && e.editor ? (
                  <span>· {t("editedBy", { editor: e.editor, date: format.dateTime(new Date(e.updatedAt), { dateStyle: "medium" }) })}</span>
                ) : null}
              </p>
              <EntryFreshness entry={e} />
              {e.updatedAt !== e.createdAt ? <EntryVersions entryId={e.id} /> : null}
            </div>
            {space.canWrite || space.kind === "client" ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={t("entryActions")} disabled={busy}>
                    {busy ? <Spinner /> : <MoreHorizontalIcon />}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  {space.canWrite ? (
                    <DropdownMenuItem onSelect={() => setEditing(e)}>
                      <PencilIcon />
                      {t("edit")}
                    </DropdownMenuItem>
                  ) : null}
                  {space.kind === "client" ? (
                    <DropdownMenuItem onSelect={() => promote(e)}>
                      <SparklesIcon />
                      {t("proposePromotion")}
                    </DropdownMenuItem>
                  ) : null}
                  {space.canWrite ? (
                    <DropdownMenuItem onSelect={() => setFact(e, "confirm")}>
                      <CheckIcon />
                      {tc("stillTrue")}
                    </DropdownMenuItem>
                  ) : null}
                  {space.canWrite ? (
                    <DropdownMenuItem onSelect={() => setFact(e, "expire")}>
                      <CalendarClockIcon />
                      {tc("noLongerTrue")}
                    </DropdownMenuItem>
                  ) : null}
                  {space.canWrite ? (
                    <DropdownMenuItem destructive onSelect={() => setDeleting(e)}>
                      <Trash2Icon />
                      {t("delete")}
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </Card>
        </motion.div>
      ))}
      </AnimatePresence>

      <EntryDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        targets={[{ spaceId: space.spaceId, label: space.label }]}
        initial={editing ? { title: editing.title, content: editing.content } : undefined}
        entryId={editing?.id}
        onSaved={() => router.refresh()}
      />
      <ConfirmDelete
        open={deleting !== null}
        title={t("deleteEntryTitle")}
        body={t("deleteEntryBody")}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          const result = await runAction(() => deleteEntryAction({ entryId: deleting.id }));
          if (!result) return;
          if (result.ok) toast.success(t("entryDeleted"));
          else toast.error(tErrors(result.error));
          setDeleting(null);
          router.refresh();
        }}
      />
    </div>
  );
}

function SourceBadge({ entry }: { entry: EntryRow }) {
  const t = useTranslations("memory");
  const label = t(`source.${entry.sourceType}`);
  if (entry.sourceType === "chat" && entry.conversationId) {
    return (
      <Link href={`/chat/${entry.conversationId}`} className="hover:text-foreground">
        <Badge variant="outline">{label}</Badge>
      </Link>
    );
  }
  return <Badge variant={entry.sourceType === "promotion" || entry.sourceType === "ai_suggestion" || entry.sourceType === "auto" ? "brand" : "outline"}>{label}</Badge>;
}

function DocumentsList({ documents, canWrite, spaceId }: { documents: DocumentRow[]; canWrite: boolean; spaceId: string }) {
  const t = useTranslations("memory");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const router = useRouter();
  const [deleting, setDeleting] = React.useState<DocumentRow | null>(null);

  if (documents.length === 0) {
    return (
      <EmptyState
        icon={<FileTextIcon />}
        title={t("noDocuments")}
        description={canWrite ? t("noDocumentsWriter") : t("noDocumentsReader")}
        action={canWrite ? <DocumentUploader spaceId={spaceId} onUploaded={() => router.refresh()} /> : null}
      />
    );
  }

  return (
    <Card className="divide-y overflow-hidden">
      {documents.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap">
          <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            {d.status === "ready" ? (
              <Link href={`/memory/documents/${d.id}`} className="block truncate text-sm font-medium hover:underline">
                {d.filename}
              </Link>
            ) : (
              <p className="truncate text-sm font-medium">{d.filename}</p>
            )}
            <p className="truncate text-xs text-muted-foreground">
              {t("addedBy", { author: d.uploader ?? t("formerMember"), date: format.dateTime(new Date(d.createdAt), { dateStyle: "medium" }) })}
              {d.pageCount ? ` · ${t("pages", { count: d.pageCount })}` : ""}
            </p>
          </div>
          <DocumentStatus document={d} />
          {canWrite ? (
            <Button variant="ghost" size="icon-sm" aria-label={t("deleteDocument", { name: d.filename })} onClick={() => setDeleting(d)}>
              <Trash2Icon />
            </Button>
          ) : null}
        </div>
      ))}
      <ConfirmDelete
        open={deleting !== null}
        title={t("deleteDocumentTitle")}
        body={t("deleteDocumentBody")}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          const result = await runAction(() => deleteDocumentAction({ documentId: deleting.id }));
          if (!result) return;
          if (result.ok) toast.success(t("documentDeleted"));
          else toast.error(tErrors(result.error));
          setDeleting(null);
          router.refresh();
        }}
      />
    </Card>
  );
}

function DocumentStatus({ document: d }: { document: DocumentRow }) {
  const t = useTranslations("memory");
  if (d.status === "processing") {
    return (
      <Badge variant="neutral">
        <Spinner className="size-3" />
        {t("statusProcessing")}
      </Badge>
    );
  }
  if (d.status === "failed") {
    return <Badge variant="destructive">{d.errorCode === "no_text" ? t("statusNoText") : t("statusFailed")}</Badge>;
  }
  return (
    <span className="flex items-center gap-1.5">
      {d.truncated ? <Badge variant="warning">{t("partlyIndexed")}</Badge> : null}
      {d.errorCode?.startsWith("words_only") ? <Badge variant="warning">{t("wordsOnly")}</Badge> : null}
      <Badge variant="success">{t("statusReady", { count: d.chunkCount ?? 0 })}</Badge>
    </span>
  );
}

function SuggestionsList({ suggestions, canWrite }: { suggestions: SuggestionRow[]; canWrite: boolean }) {
  const t = useTranslations("memory");
  if (suggestions.length === 0) return <EmptyState icon={<LightbulbIcon />} title={t("noSuggestions")} />;
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-muted-foreground">{canWrite ? t("suggestionsIntro") : t("suggestionsWaiting")}</p>
      {suggestions.map((s) => (
        <SuggestionCard key={s.id} suggestion={s} canWrite={canWrite} />
      ))}
    </div>
  );
}

export function SuggestionCard({
  suggestion,
  canWrite,
  onDecided,
}: {
  suggestion: { id: string; kind?: "new_entry" | "promotion"; title: string; content: string; proposer?: string | null };
  canWrite: boolean;
  onDecided?: (approved: boolean) => void;
}) {
  const t = useTranslations("memory");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [title, setTitle] = React.useState(suggestion.title);
  const [content, setContent] = React.useState(suggestion.content);
  const [busy, startBusy] = useActionTransition();
  const [done, setDone] = React.useState<null | "approved" | "rejected">(null);

  const decide = (approve: boolean) =>
    startBusy(async () => {
      const result = await decideSuggestionAction({ suggestionId: suggestion.id, approve, title, content });
      if (!result.ok) {
        toast.error(tErrors(result.error));
        return;
      }
      setDone(approve ? "approved" : "rejected");
      toast.success(approve ? t("suggestionApproved") : t("suggestionRejected"));
      onDecided?.(approve);
      router.refresh();
    });

  return (
    <Card className={cn("space-y-3 p-4", done && "opacity-60")}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Badge variant="brand">
          <SparklesIcon />
          {suggestion.kind === "promotion" ? t("kindPromotion") : t("kindNewEntry")}
        </Badge>
        {suggestion.proposer ? <span>{t("requestedBy", { name: suggestion.proposer })}</span> : null}
      </div>
      {canWrite && !done ? (
        <>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} aria-label={t("entryTitle")} />
          <Textarea value={content} onChange={(e) => setContent(e.target.value)} rows={4} maxLength={20000} aria-label={t("entryContent")} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => decide(false)}>
              <XIcon />
              {t("reject")}
            </Button>
            <Button size="sm" disabled={busy || !title.trim() || !content.trim()} onClick={() => decide(true)}>
              {busy ? <Spinner /> : <CheckIcon />}
              {t("approve")}
            </Button>
          </div>
        </>
      ) : (
        <div>
          <p className="text-sm font-medium">{title}</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{content}</p>
          {done ? <p className="mt-2 text-xs text-muted-foreground">{done === "approved" ? t("suggestionApproved") : t("suggestionRejected")}</p> : null}
        </div>
      )}
    </Card>
  );
}

function ConfirmDelete({ open, title, body, onCancel, onConfirm }: { open: boolean; title: string; body: string; onCancel: () => void; onConfirm: () => Promise<void> }) {
  const t = useTranslations("memory");
  return <ConfirmDialog open={open} onOpenChange={(o) => !o && onCancel()} title={title} body={body} confirmLabel={t("delete")} destructive onConfirm={onConfirm} />;
}

/** Freshness and trust of an entry (Consciousness 2.0): last confirmed, valid until, confidence, stale. */
function EntryFreshness({ entry }: { entry: EntryRow }) {
  const t = useTranslations("consciousness.control");
  const format = useFormatter();
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  const fresh = freshness({ kind: entry.kind, updatedAt: entry.updatedAt, confirmedAt: entry.confirmedAt, expiresAt: entry.expiresAt, attributes: entry.attributes });
  const parts = [
    entry.confirmedAt ? t("confirmedOn", { date: date(entry.confirmedAt) }) : null,
    entry.expiresAt ? t("validUntil", { date: date(entry.expiresAt) }) : null,
    entry.sourceType === "auto" && entry.confidence !== null ? t("confidence", { confidence: Math.round(entry.confidence * 100) }) : null,
  ].filter((p): p is string => Boolean(p));
  if (parts.length === 0 && !fresh.stale) return null;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground" data-testid="entry-freshness">
      {parts.map((p) => (
        <span key={p}>{p}</span>
      ))}
      {fresh.stale ? <Badge variant="outline">{fresh.overdue ? t("type.overdue") : t("staleBadge")}</Badge> : null}
    </p>
  );
}

/** Earlier texts of an edited entry, read when opened (with the reader's rights). */
function EntryVersions({ entryId }: { entryId: string }) {
  const t = useTranslations("consciousness.control");
  const format = useFormatter();
  const [versions, setVersions] = React.useState<EntryVersion[] | null | undefined>(undefined);
  return (
    <details
      className="mt-2 text-xs"
      onToggle={(event) => {
        if ((event.currentTarget as HTMLDetailsElement).open && versions === undefined) void entryVersionsAction({ entryId }).then(setVersions);
      }}
    >
      <summary className="inline-flex cursor-pointer items-center gap-1 rounded text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        <HistoryIcon className="size-3.5" />
        {t("versions")}
      </summary>
      {versions === undefined ? (
        <p className="motion-fade-late mt-2 text-muted-foreground">{t("loading")}</p>
      ) : !versions || versions.length === 0 ? (
        <p className="motion-fade mt-2 text-muted-foreground">{t("noVersions")}</p>
      ) : (
        <ul className="motion-fade mt-2 space-y-2 border-l pl-3">
          {versions.map((v) => (
            <li key={v.id}>
              <p className="whitespace-pre-wrap text-foreground/80">{v.content}</p>
              <p className="text-[11px] text-muted-foreground">
                {t("replacedOn", { date: format.dateTime(new Date(v.replacedAt), { dateStyle: "medium" }), editor: v.editor ?? t("someone") })}
              </p>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

/** A fact past its "valid until" date, on the memory's history: current again (writers of the memory). */
export function RestoreExpiredButton({ entryId }: { entryId: string }) {
  const t = useTranslations("consciousness.control");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [busy, startBusy] = useActionTransition();
  return (
    <Button
      size="sm"
      variant="ghost"
      className="ml-2 h-6 px-1.5 text-xs"
      disabled={busy}
      onClick={() =>
        startBusy(async () => {
          const result = await runAction(() => setFactExpiredAction({ entryId, expired: false }));
          if (!result) return;
          if (!result.ok) return void toast.error(tErrors(result.error));
          toast.success(t("restored"));
          router.refresh();
        })
      }
    >
      {t("restore")}
    </Button>
  );
}
