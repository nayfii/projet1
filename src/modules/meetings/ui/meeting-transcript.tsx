"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckIcon, PencilIcon, UserPlusIcon, UserRoundXIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActionTransition } from "@/lib/action-client";
import { cn } from "@/lib/utils";
import type { MeetingSegment } from "../server/queries";
import { renameSpeakerAction, setSpeakerAction } from "../server/intelligence-actions";
import { formatClock } from "../rules";

/**
 * The transcript, passage by passage, each with its time (estimated within a recorded part: "≈") and its
 * speaker. Each passage has an address (`#segment-<id>`): Source Proof under an answer opens the meeting
 * there, and the passage is marked while it is the page's target.
 *
 * Speakers (Mission 25): "Personne 1 / Personne 2" from the transcription or the names in an imported file;
 * the creator gives a passage its speaker and renames a speaker everywhere at once. No voice biometrics: a
 * speaker is a label people can read and correct, nothing more.
 */
export function MeetingTranscript({
  meetingId,
  segments,
  canEdit,
  speakerSource,
  separation,
  simulated,
}: {
  meetingId: string;
  segments: MeetingSegment[];
  canEdit: boolean;
  speakerSource: "transcription" | "file" | null;
  separation: "model" | "simulated" | "none";
  simulated: boolean;
}) {
  const t = useTranslations("meetings");
  const router = useRouter();
  const [busy, start] = useActionTransition();
  const [editing, setEditing] = React.useState<string | null>(null);
  const [naming, setNaming] = React.useState<{ kind: "assign"; segmentId: string } | { kind: "rename"; from: string } | null>(null);
  const [name, setName] = React.useState("");

  // The speakers in order of first appearance, with how many passages each has.
  const speakers = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of segments) if (s.speaker) counts.set(s.speaker, (counts.get(s.speaker) ?? 0) + 1);
    return [...counts.entries()].map(([speaker, count]) => ({ speaker, count }));
  }, [segments]);

  const assign = (segmentId: string, speaker: string | null) =>
    start(async () => {
      const result = await setSpeakerAction({ meetingId, segmentIds: [segmentId], speaker });
      if (!result.ok) return void toast.error(t(result.error === "rate_limited" ? "errors.rate_limited" : "errors.action_failed"));
      setEditing(null);
      router.refresh();
    });
  const rename = (from: string, to: string) =>
    start(async () => {
      const result = await renameSpeakerAction({ meetingId, from, to });
      if (!result.ok) return void toast.error(t(result.error === "rate_limited" ? "errors.rate_limited" : "errors.action_failed"));
      toast.success(t("speakers.renamed", { count: result.data?.count ?? 0 }));
      router.refresh();
    });
  const openNaming = (target: NonNullable<typeof naming>) => {
    setName(target.kind === "rename" ? target.from : "");
    setNaming(target);
  };
  const submitName = (e: React.FormEvent) => {
    e.preventDefault();
    if (!naming) return;
    const value = name.trim();
    if (naming.kind === "assign") {
      if (value) assign(naming.segmentId, value);
    } else rename(naming.from, value);
    setNaming(null);
  };

  const note =
    speakerSource === "file"
      ? t("speakers.fromFile")
      : speakerSource === "transcription"
        ? simulated
          ? t("speakers.simulated")
          : t("speakers.fromTranscription")
        : canEdit
          ? separation === "none"
            ? t("speakers.manualOnly")
            : t("speakers.manual")
          : null;

  return (
    <section aria-labelledby="meeting-transcript-title" className="space-y-3" data-testid="meeting-transcript">
      <h2 id="meeting-transcript-title" className="text-base font-semibold">
        {t("transcript.title")}
      </h2>

      {speakers.length || note ? (
        <div className="space-y-2 rounded-xl bg-muted/50 px-3 py-2.5" data-testid="meeting-speakers">
          {speakers.length ? (
            <ul className="flex flex-wrap items-center gap-1.5" aria-label={t("speakers.title")}>
              {speakers.map(({ speaker, count }) => (
                <li key={speaker} className="inline-flex items-center gap-1 rounded-full border bg-card py-0.5 pr-1 pl-2.5 text-xs">
                  <span className="font-medium">{speaker}</span>
                  <span className="tabular-nums text-muted-foreground">{t("speakers.count", { count })}</span>
                  {canEdit ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-6"
                      onClick={() => openNaming({ kind: "rename", from: speaker })}
                      aria-label={t("speakers.renameNamed", { name: speaker })}
                      data-testid="speaker-rename"
                    >
                      <PencilIcon className="size-3" />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {note ? <p className="text-xs leading-5 text-muted-foreground">{note}</p> : null}
          <p className="text-[11px] leading-4 text-muted-foreground">{t("speakers.noBiometrics")}</p>
        </div>
      ) : null}

      <ol className="space-y-1">
        {segments.map((s) => (
          <li
            key={s.id}
            id={`segment-${s.id}`}
            className="flex scroll-mt-24 gap-3 rounded-lg px-3 py-2 transition-colors target:bg-brand-soft [content-visibility:auto] [contain-intrinsic-size:auto_3rem]"
          >
            <span className="w-14 shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground">
              {s.startMs !== null ? `${s.approximate ? "≈ " : ""}${formatClock(s.startMs)}` : `#${s.position}`}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              {canEdit ? (
                <SpeakerChip
                  segment={s}
                  speakers={speakers.map((x) => x.speaker)}
                  open={editing === s.id}
                  busy={busy && editing === s.id}
                  onOpen={(open) => setEditing(open ? s.id : null)}
                  onPick={(speaker) => assign(s.id, speaker)}
                  onNew={() => {
                    setEditing(null);
                    openNaming({ kind: "assign", segmentId: s.id });
                  }}
                />
              ) : s.speaker ? (
                <p className="text-xs font-medium text-muted-foreground">{s.speaker}</p>
              ) : null}
              <p className="text-sm leading-relaxed">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>

      <Dialog open={naming !== null} onOpenChange={(open) => !open && setNaming(null)}>
        <DialogContent closeLabel={t("speakers.close")}>
          <DialogHeader>
            <DialogTitle>{naming?.kind === "rename" ? t("speakers.renameTitle") : t("speakers.newTitle")}</DialogTitle>
            <DialogDescription>{naming?.kind === "rename" ? t("speakers.renameBody", { name: naming.from }) : t("speakers.newBody")}</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={submitName}>
            <div className="space-y-1.5">
              <Label htmlFor="speaker-name">{t("speakers.nameLabel")}</Label>
              <Input id="speaker-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus data-testid="speaker-name" />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={busy || (naming?.kind === "assign" && !name.trim())} data-testid="speaker-save">
                {busy ? <Spinner /> : null}
                {t("speakers.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/**
 * A passage's speaker for its creator: the name (or "+ Personne"), which opens the choice of speakers. The
 * menu's content exists only while it is open (a long transcript keeps one light button per passage); the
 * trigger stays the same element, so focus comes back to it when the menu closes.
 */
function SpeakerChip({
  segment,
  speakers,
  open,
  busy,
  onOpen,
  onPick,
  onNew,
}: {
  segment: MeetingSegment;
  speakers: string[];
  open: boolean;
  busy: boolean;
  onOpen: (open: boolean) => void;
  onPick: (speaker: string | null) => void;
  onNew: () => void;
}) {
  const t = useTranslations("meetings");
  return (
    <DropdownMenu open={open} onOpenChange={onOpen} modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            "-mx-1 inline-flex items-center gap-1 rounded-md px-1 text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            segment.speaker ? "font-medium text-muted-foreground hover:text-foreground" : "text-muted-foreground/80 hover:text-foreground",
          )}
          aria-label={segment.speaker ? t("speakers.change", { name: segment.speaker }) : t("speakers.assign")}
          data-testid="speaker-chip"
        >
          {busy ? <Spinner /> : segment.speaker ? null : <UserPlusIcon className="size-3" />}
          {segment.speaker ?? t("speakers.add")}
        </button>
      </DropdownMenuTrigger>
      {open ? (
        <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
          {speakers.map((speaker) => (
            <DropdownMenuItem key={speaker} onSelect={() => onPick(speaker)}>
              {speaker === segment.speaker ? <CheckIcon /> : <span className="size-4" aria-hidden />}
              {speaker}
            </DropdownMenuItem>
          ))}
          {speakers.length ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem onSelect={onNew}>
            <UserPlusIcon />
            {t("speakers.new")}
          </DropdownMenuItem>
          {segment.speaker ? (
            <DropdownMenuItem onSelect={() => onPick(null)}>
              <UserRoundXIcon />
              {t("speakers.clear")}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      ) : null}
    </DropdownMenu>
  );
}
