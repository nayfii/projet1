"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { BriefcaseIcon, EllipsisIcon, PencilIcon, Share2Icon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useActionTransition } from "@/lib/action-client";
import { deleteMeetingAction, linkMeetingAction, renameMeetingAction, shareMeetingAction } from "../server/actions";
import type { MeetingDetail } from "../server/queries";
import { forgetMeeting } from "./part-store";

type Targets = { clients: { id: string; name: string; restricted: boolean }[]; projects: { id: string; name: string }[] };

const NONE = "none";

/** The creator's controls: rename, link to a client or project (rights follow it), share, delete. */
export function MeetingActions({ meeting, targets, colleagues }: { meeting: MeetingDetail; targets: Targets; colleagues: { userId: string; name: string }[] }) {
  const t = useTranslations("meetings");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const [open, setOpen] = React.useState<"rename" | "link" | "share" | null>(null);
  const [busy, start] = useActionTransition();
  const [confirm, confirmDialog] = useConfirm();
  const [title, setTitle] = React.useState(meeting.title);
  const [link, setLink] = React.useState(meeting.clientId ? `client:${meeting.clientId}` : meeting.projectId ? `project:${meeting.projectId}` : NONE);
  const [shared, setShared] = React.useState<Set<string>>(() => new Set(meeting.sharedWith.map((s) => s.userId)));

  const done = (ok: boolean, message: string) => {
    if (ok) {
      setOpen(null);
      toast.success(message);
      router.refresh();
    } else toast.error(t("errors.action_failed"));
  };

  const remove = async () => {
    const ok = await confirm({ title: t("delete.title"), body: t("delete.body"), confirmLabel: t("delete.confirm"), destructive: true });
    if (!ok) return;
    start(async () => {
      const result = await deleteMeetingAction({ meetingId: meeting.id });
      if (!result.ok) return void toast.error(t("errors.action_failed"));
      await forgetMeeting(meeting.id);
      toast.success(t("delete.done"));
      router.push("/meetings");
    });
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label={t("actions.more")} data-testid="meeting-more">
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setOpen("rename")}>
            <PencilIcon />
            {t("actions.rename")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setOpen("link")}>
            <BriefcaseIcon />
            {t("actions.link")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setOpen("share")}>
            <Share2Icon />
            {t("actions.share")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void remove()} className="text-destructive focus:text-destructive">
            <Trash2Icon />
            {t("actions.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {confirmDialog}

      <Dialog open={open === "rename"} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent closeLabel={tCommon("close")}>
          <DialogHeader>
            <DialogTitle>{t("actions.rename")}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const result = await renameMeetingAction({ meetingId: meeting.id, title });
                done(result.ok, t("actions.renamed"));
              });
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="meeting-title">{t("actions.titleLabel")}</Label>
              <Input id="meeting-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={busy || !title.trim()}>
                {busy ? <Spinner /> : null}
                {tCommon("save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={open === "link"} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent closeLabel={tCommon("close")}>
          <DialogHeader>
            <DialogTitle>{t("actions.link")}</DialogTitle>
            <DialogDescription>{t("actions.linkBody")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="meeting-link">{t("actions.linkLabel")}</Label>
            <Select value={link} onValueChange={setLink}>
              <SelectTrigger id="meeting-link" aria-label={t("actions.linkLabel")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t("actions.private")}</SelectItem>
                {targets.clients.map((c) => (
                  <SelectItem key={c.id} value={`client:${c.id}`}>
                    {c.restricted ? t("actions.clientRestricted", { name: c.name }) : t("actions.clientOption", { name: c.name })}
                  </SelectItem>
                ))}
                {targets.projects.map((p) => (
                  <SelectItem key={p.id} value={`project:${p.id}`}>
                    {t("actions.projectOption", { name: p.name })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              disabled={busy}
              onClick={() =>
                start(async () => {
                  const [kind, id] = link === NONE ? [null, null] : link.split(":");
                  const result = await linkMeetingAction({ meetingId: meeting.id, clientId: kind === "client" ? id : null, projectId: kind === "project" ? id : null });
                  done(result.ok, link === NONE ? t("actions.unlinked") : t("actions.linked"));
                })
              }
            >
              {busy ? <Spinner /> : null}
              {tCommon("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={open === "share"} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent closeLabel={tCommon("close")} className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("actions.share")}</DialogTitle>
            <DialogDescription>{t("actions.shareBody")}</DialogDescription>
          </DialogHeader>
          {colleagues.length ? (
            <ul className="max-h-72 space-y-1 overflow-y-auto">
              {colleagues.map((c) => {
                const id = `share-${c.userId}`;
                return (
                  <li key={c.userId} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-accent">
                    <Checkbox
                      id={id}
                      checked={shared.has(c.userId)}
                      onCheckedChange={(checked) =>
                        setShared((prev) => {
                          const next = new Set(prev);
                          if (checked) next.add(c.userId);
                          else next.delete(c.userId);
                          return next;
                        })
                      }
                    />
                    <Label htmlFor={id} className="flex-1 cursor-pointer font-normal">
                      {c.name}
                    </Label>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("actions.noColleagues")}</p>
          )}
          <DialogFooter>
            <Button
              disabled={busy}
              onClick={() =>
                start(async () => {
                  const result = await shareMeetingAction({ meetingId: meeting.id, userIds: [...shared] });
                  done(result.ok, t("actions.sharedDone"));
                })
              }
            >
              {busy ? <Spinner /> : null}
              {tCommon("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
