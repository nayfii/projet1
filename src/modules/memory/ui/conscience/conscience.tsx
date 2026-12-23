"use client";

import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowUpIcon, BrainIcon, DownloadIcon, FileTextIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { runAction } from "@/lib/action-client";
import { cn } from "@/lib/utils";
import { DOCUMENT_ACCEPT } from "@/modules/documents/file-types";
import { MAX_HISTORY_TURNS, MAX_MESSAGE_CHARS, unsourced, type ConscienceError, type ConscienceTurn, type Where } from "../../assistant";
import type { Decision } from "../../decisions";
import { askConscienceAction, careForMemoriesAction, closeGapAction } from "../../server/assistant-actions";
import { uploadMemoryDocument } from "../upload-document";
import { DecisionQueue } from "./decisions";
import { useWhereLabel, WherePicker } from "./where-picker";

// Loaded with the first answer, not with the page: what it did, and the panel that shows a source.
const Outcome = React.lazy(() => import("./outcome").then((m) => ({ default: m.Outcome })));
const SourceSheet = React.lazy(() => import("../source-sheet").then((m) => ({ default: m.SourceSheet })));

type Turn =
  | { id: number; kind: "message"; message: string; state: "thinking" | "done"; turn?: ConscienceTurn; error?: ConscienceError | "offline" }
  | { id: number; kind: "document"; file: File; state: "asking" | "sending" | "done"; where?: Where; error?: string };

/** Exchanges kept in sight; the earlier ones fold, so the page stays calm. */
const IN_SIGHT = 2;

/**
 * Conscience, the memory you talk to (docs/CONSCIOUSNESS.md §11). One box to find, add, correct or forget; what it
 * answers and what it did appear right under it, the newest first, so the box never moves. Then the one question it
 * has for this person, if any. The discussion lives in this page only: nothing of it is stored.
 */
export function Conscience({ suggestions, destinations, decisions, more }: { suggestions: string[]; destinations: Where[]; decisions: Decision[]; more: number }) {
  const t = useTranslations("consciousness.assistant");
  const [text, setText] = React.useState("");
  const [turns, setTurns] = React.useState<Turn[]>([]);
  const [source, setSource] = React.useState<{ turn: number; position: number } | null>(null);
  const [all, setAll] = React.useState(false);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const files = React.useRef<HTMLInputElement>(null);
  const next = React.useRef(1);
  /** The question of Conscience's own that this person is answering in the box. */
  const answering = React.useRef<{ spaceId: string; id: string } | null>(null);
  const thinking = turns.some((x) => x.kind === "message" && x.state === "thinking");

  // It looks after the memories while the page is open; what it did shows at the next visit.
  React.useEffect(() => {
    careForMemoriesAction().catch(() => undefined);
  }, []);

  const change = (id: number, patch: Partial<Turn>) => setTurns((list) => list.map((x) => (x.id === id ? ({ ...x, ...patch } as Turn) : x)));

  const ask = async (raw: string) => {
    const message = raw.trim().slice(0, MAX_MESSAGE_CHARS);
    if (!message || thinking) return;
    const id = next.current++;
    const history = turns
      .flatMap((x) => (x.kind === "message" && x.state === "done" && !x.error ? [{ message: x.message, reply: x.turn?.reply ?? null, read: x.turn?.read ?? [] }] : []))
      .slice(0, MAX_HISTORY_TURNS)
      .reverse();
    setTurns((list) => [{ id, kind: "message", message, state: "thinking" }, ...list]);
    setAll(false);
    setText("");
    const result = await runAction(() => askConscienceAction({ message, history }));
    if (!result?.ok) {
      // Nothing was lost: what they wrote comes back to the box (unless they have started something else).
      setText((now) => now || message);
      change(id, { state: "done", error: result ? result.error : "offline" });
    } else {
      change(id, { state: "done", turn: result.turn });
      // Filed: that question is answered, and is not asked again.
      const gap = answering.current;
      if (gap && result.turn.outcomes.some((o) => o.type === "filed" && o.where.spaceId === gap.spaceId)) {
        answering.current = null;
        void runAction(() => closeGapAction(gap));
      }
    }
    box.current?.focus();
  };

  const addFiles = (list: FileList | null) => {
    const added = Array.from(list ?? []).slice(0, 5).map((file): Turn => ({ id: next.current++, kind: "document", file, state: "asking" }));
    if (added.length) setTurns((list) => [...added, ...list]);
  };
  const store = async (id: number, file: File, where: Where) => {
    change(id, { state: "sending", where });
    const sent = await uploadMemoryDocument(where.spaceId, file);
    change(id, sent.ok ? { state: "done" } : { state: "done", error: sent.error });
  };

  // A question asked in the discussion is answered there: the queue below does not ask it again.
  const shown = all ? turns : turns.slice(0, IN_SIGHT);
  const askedAbove = new Set(shown.flatMap((x) => (x.kind === "message" ? (x.turn?.outcomes ?? []).flatMap((o) => ("suggestionId" in o ? [o.suggestionId] : [])) : [])));
  const shownSource = source ? turns.find((x) => x.id === source.turn && x.kind === "message") : undefined;

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <div
          className="rounded-[28px] border bg-card transition-[border-color,box-shadow] duration-[var(--dur-micro)] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/15"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            addFiles(e.dataTransfer.files);
          }}
        >
          <textarea
            ref={box}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void ask(text);
            }}
            rows={1}
            maxLength={MAX_MESSAGE_CHARS}
            placeholder={t("placeholder")}
            aria-label={t("placeholder")}
            className="block max-h-60 min-h-[52px] w-full resize-none bg-transparent px-5 pt-4 pb-1 text-[15px] leading-6 outline-none [field-sizing:content] placeholder:text-muted-foreground"
          />
          <div className="flex items-center gap-1 px-2.5 pb-2.5">
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={t("add")} className="size-9 rounded-full">
                  <PlusIcon className="size-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-72">
                <DropdownMenuItem disabled={destinations.length === 0} onSelect={() => files.current?.click()}>
                  <FileTextIcon />
                  {t("addDocument")}
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/memory/import">
                    <DownloadIcon />
                    {t("import")}
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <input ref={files} type="file" multiple accept={DOCUMENT_ACCEPT} className="hidden" data-testid="conscience-file" onChange={(e) => (addFiles(e.target.files), (e.target.value = ""))} />
            <div className="flex-1" />
            <Button size="icon" variant="brand" aria-label={t("send")} disabled={!text.trim() || thinking} onClick={() => void ask(text)} className="size-9 rounded-full disabled:bg-foreground/15 disabled:text-background disabled:opacity-100">
              <ArrowUpIcon className="size-[18px]" />
            </Button>
          </div>
        </div>

        {turns.length === 0 ? (
          <div className="flex flex-wrap gap-2" data-testid="conscience-suggestions">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                className="rounded-full border px-3.5 py-2 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                onClick={() => {
                  // A beginning ("Retiens que…") is completed by the person; a question is asked at once.
                  if (!s.endsWith("…")) return void ask(s);
                  setText(s.slice(0, -1) + " ");
                  box.current?.focus();
                }}
              >
                {s}
              </button>
            ))}
          </div>
        ) : null}

        <div aria-live="polite" className={cn("space-y-6", turns.length > 0 && "pt-4")}>
          {shown.map((x, i) => (
            <article key={x.id} className={cn("animate-message-in space-y-4", i > 0 && "border-t pt-6")} data-testid="conscience-turn">
              {x.kind === "message" ? (
                <>
                  <p className="ml-auto w-fit max-w-[80%] rounded-[22px] bg-[var(--bubble)] px-4 py-2 text-[14px] leading-relaxed whitespace-pre-wrap">{x.message}</p>
                  <div className="flex gap-3">
                    <Mark working={x.state === "thinking"} />
                    <div className="min-w-0 flex-1 pt-0.5">
                      {x.state === "thinking" ? <p className="text-shimmer w-fit text-[14px] font-medium">{t("thinking")}</p> : <Answer turn={x.turn} error={x.error} onSource={(position) => setSource({ turn: x.id, position })} />}
                    </div>
                  </div>
                </>
              ) : (
                <DocumentTurn file={x.file} state={x.state} where={x.where} error={x.error} destinations={destinations} onPick={(where) => void store(x.id, x.file, where)} />
              )}
            </article>
          ))}
        </div>
        {turns.length > shown.length ? (
          <Button size="sm" variant="ghost" className="-ml-2.5 text-muted-foreground" onClick={() => setAll(true)}>
            {t("earlier", { count: turns.length - shown.length })}
          </Button>
        ) : null}
      </div>

      <DecisionQueue
        decisions={decisions.filter((d) => !askedAbove.has(d.id))}
        more={more}
        onAnswer={(gap) => {
          answering.current = { spaceId: gap.where.spaceId, id: gap.id };
          setText(gap.start);
          box.current?.focus();
        }}
      />

      {source ? (
        <React.Suspense fallback={null}>
          <SourceSheet source={(shownSource?.kind === "message" ? shownSource.turn?.sources.find((s) => s.position === source.position) : null) ?? null} onClose={() => setSource(null)} />
        </React.Suspense>
      ) : null}
    </div>
  );
}

/** Conscience itself, beside what it says; it breathes while it looks. */
function Mark({ working = false }: { working?: boolean }) {
  return (
    <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-full border", working && "motion-pulse")}>
      <BrainIcon className="size-3.5" />
    </span>
  );
}

function Answer({ turn, error, onSource }: { turn?: ConscienceTurn; error?: string; onSource: (position: number) => void }) {
  const t = useTranslations("consciousness.assistant");
  const label = useWhereLabel();
  if (error || !turn) {
    const known = ["quota_exceeded", "rate_limited", "no_model_available", "provider_restricted", "offline"].includes(error ?? "") ? error : "provider_error";
    return <p className="text-[14px] text-muted-foreground" role="alert">{t(`error.${known as "provider_error"}`)}</p>;
  }
  return (
    <div className="space-y-4" data-testid="conscience-answer">
      {turn.reply ? <Reply text={turn.reply} cited={new Set(turn.sources.map((s) => s.position))} onSource={onSource} /> : null}
      {turn.sources.length > 0 ? (
        <div className="motion-stagger-pop flex flex-wrap gap-1.5" data-testid="conscience-sources">
          {turn.sources.map((s) => (
            <button key={s.position} type="button" onClick={() => onSource(s.position)} className="flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
              <span className="font-semibold text-foreground">{s.position}</span>
              <span className="truncate">
                {s.title} · {label({ kind: s.spaceKind ?? "company", name: s.clientName })}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {unsourced(turn) ? <p className="text-[13px] text-muted-foreground">{t("unsourced")}</p> : null}
      {turn.outcomes.length > 0 ? (
        <React.Suspense fallback={null}>
          <div className="space-y-5">
            {turn.outcomes.map((o, i) => (
              <Outcome key={i} outcome={o} />
            ))}
          </div>
        </React.Suspense>
      ) : null}
      {!turn.reply && turn.outcomes.length === 0 ? <p className="text-[14px] text-muted-foreground">{t("nothingDone")}</p> : null}
      {turn.withheld.length > 0 ? <p className="text-[13px] text-muted-foreground">{t("withheld", { memories: turn.withheld.map(label).join(", ") })}</p> : null}
    </div>
  );
}

/** The answer as plain text; each [S1] becomes a small number that opens the passage. Never read as markup. */
function Reply({ text, cited, onSource }: { text: string; cited: ReadonlySet<number>; onSource: (position: number) => void }) {
  const t = useTranslations("consciousness.assistant");
  return (
    <p className="text-[15px] leading-relaxed whitespace-pre-wrap">
      {text.split(/(\s*\[S\d{1,2}\])/).map((part, i) => {
        const n = Number(/^\s*\[S(\d{1,2})\]$/.exec(part)?.[1] ?? NaN);
        if (Number.isNaN(n)) return part;
        if (!cited.has(n)) return null;
        return (
          <button key={i} type="button" aria-label={t("openSource", { n })} onClick={() => onSource(n)} className="mx-0.5 inline-flex size-[18px] items-center justify-center rounded bg-brand-soft align-[2px] text-[10.5px] font-semibold text-brand transition-colors hover:bg-accent">
            {n}
          </button>
        );
      })}
    </p>
  );
}

function DocumentTurn({ file, state, where, error, destinations, onPick }: { file: File; state: "asking" | "sending" | "done"; where?: Where; error?: string; destinations: Where[]; onPick: (where: Where) => void }) {
  const t = useTranslations("consciousness.assistant");
  const tMemory = useTranslations("memory");
  const label = useWhereLabel();
  return (
    <div className="space-y-3" data-testid="conscience-document">
      <p className="ml-auto flex w-fit max-w-[80%] items-center gap-2 rounded-[22px] bg-[var(--bubble)] px-4 py-2 text-[14px]">
        <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{file.name}</span>
      </p>
      {state === "asking" ? (
        <>
          <p className="text-[14px]">{t("askWhereDocument")}</p>
          <WherePicker choices={destinations} onPick={onPick} />
        </>
      ) : state === "sending" ? (
        <p className="text-shimmer w-fit text-[14px] font-medium">{t("reading")}</p>
      ) : error ? (
        <p className="text-[14px] text-muted-foreground" role="alert">{tMemory(`uploadErrors.${error as "upload_failed"}`, { name: file.name })}</p>
      ) : where ? (
        <p className="text-[14px]">
          {t.rich("documentFiled", {
            where: () => (
              <Link href={`/memory/${where.spaceId}`} className="font-medium underline-offset-4 hover:underline">
                {label(where)}
              </Link>
            ),
          })}
        </p>
      ) : null}
    </div>
  );
}
