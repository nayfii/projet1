"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { UserMinusIcon } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { removeParticipantAction, setParticipantRightAction } from "../server/actions";
import { PARTICIPANT_RIGHTS, type ParticipantRight } from "../rights";
import type { Participant } from "../server/queries";
import { useActionTransition } from "@/lib/action-client";

/** Who is here and with which right; managers and the owner change rights or remove someone. */
export function PeopleDialog({
  open,
  onOpenChange,
  participants,
  online,
  canManage,
  conversationId,
  meId,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  participants: Participant[];
  online: Set<string>;
  canManage: boolean;
  conversationId: string | null;
  meId: string;
  onChanged: () => void;
}) {
  const t = useTranslations("collaboration");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const [busy, startBusy] = useActionTransition();
  const [removing, setRemoving] = React.useState<Participant | null>(null);
  const run = (action: () => Promise<{ ok: boolean; error?: string }>) =>
    startBusy(async () => {
      const result = await action();
      if (!result.ok) toast.error(tErrors((result.error ?? "unknown") as "unknown"));
      else onChanged();
    });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" closeLabel={tCommon("close")}>
        <DialogHeader>
          <DialogTitle>{t("peopleTitle")}</DialogTitle>
          <DialogDescription>{t("peopleBody")}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-1">
          {participants.map((p) => (
            <li key={p.userId} className="flex items-center gap-3 rounded-lg px-2 py-1.5">
              <span className="relative">
                <Avatar name={p.name} src={p.avatarUrl} className="size-8" />
                {online.has(p.userId) ? <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-success ring-2 ring-popover" /> : null}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">
                {p.name}
                {p.userId === meId ? <span className="text-muted-foreground">{` · ${t("you")}`}</span> : null}
              </span>
              {p.role === "owner" || !canManage || !conversationId || p.userId === meId ? (
                <span className="text-xs text-muted-foreground">{t(`right.${p.role}`)}</span>
              ) : (
                <>
                  <select
                    aria-label={t("rightOf", { name: p.name })}
                    value={p.role}
                    disabled={busy}
                    onChange={(e) => run(() => setParticipantRightAction({ conversationId, userId: p.userId, role: e.target.value as ParticipantRight }))}
                    className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
                  >
                    {PARTICIPANT_RIGHTS.map((r) => (
                      <option key={r} value={r}>
                        {t(`right.${r}`)}
                      </option>
                    ))}
                  </select>
                  <Button variant="ghost" size="icon-sm" aria-label={t("removePerson", { name: p.name })} disabled={busy} onClick={() => setRemoving(p)}>
                    <UserMinusIcon />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
        {removing && conversationId ? (
          <div role="alertdialog" className="space-y-3 rounded-lg border border-destructive/30 bg-destructive-soft/50 p-3 text-sm">
            <p>{t("removeConfirm", { name: removing.name })}</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setRemoving(null)}>
                {tCommon("cancel")}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() => {
                  const who = removing;
                  setRemoving(null);
                  run(() => removeParticipantAction({ conversationId, userId: who.userId }));
                }}
              >
                {t("remove")}
              </Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
