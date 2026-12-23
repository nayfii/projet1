"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { UserPlusIcon } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { WhenOpened } from "@/components/ui/when-opened";
import { cn } from "@/lib/utils";
import type { Participant } from "../server/queries";

const PeopleDialog = React.lazy(() => import("./people-dialog").then((m) => ({ default: m.PeopleDialog })));

/**
 * In the conversation header: who takes part (a dot when they are here). A click opens the list of
 * people and their rights; "Ajouter" only for those who may manage participants.
 */
export function ParticipantsBar({
  participants,
  online,
  onAdd,
  canManage,
  conversationId,
  meId,
  onChanged,
}: {
  participants: Participant[];
  online: Set<string>;
  onAdd: () => void;
  canManage: boolean;
  conversationId: string | null;
  meId: string;
  onChanged: () => void;
}) {
  const t = useTranslations("collaboration");
  const [open, setOpen] = React.useState(false);
  return (
    <div className="flex items-center gap-1.5">
      {participants.length > 1 ? (
        <button type="button" onClick={() => setOpen(true)} className="rounded-full" aria-label={t("participants", { count: participants.length })}>
          <span className="flex -space-x-1">
            {/* Five faces, three on a phone (the header's model name needs the room); the rest as a number. */}
            {participants.slice(0, 5).map((p, i) => (
              <span key={p.userId} className={cn("relative", i >= 3 && "max-sm:hidden")}>
                <Avatar name={p.name} src={p.avatarUrl} className="size-6 ring-2 ring-background" />
                {online.has(p.userId) ? <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-success ring-2 ring-background" /> : null}
              </span>
            ))}
            {participants.length > 3 ? (
              <span className="flex size-6 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-background sm:hidden">
                {`+${participants.length - 3}`}
              </span>
            ) : null}
            {participants.length > 5 ? (
              <span className="hidden size-6 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-background sm:flex">
                {`+${participants.length - 5}`}
              </span>
            ) : null}
          </span>
        </button>
      ) : null}
      {canManage ? (
        <Button variant="ghost" size="sm" onClick={onAdd} className="gap-1.5 text-muted-foreground">
          <UserPlusIcon />
          <span className="sr-only sm:not-sr-only">{t("add")}</span>
        </Button>
      ) : null}
      <WhenOpened open={open}>
        <PeopleDialog
          open={open}
          onOpenChange={setOpen}
          participants={participants}
          online={online}
          canManage={canManage}
          conversationId={conversationId}
          meId={meId}
          onChanged={onChanged}
        />
      </WhenOpened>
    </div>
  );
}

/** "Nathalie écrit…" */
export function TypingLine({ names }: { names: string[] }) {
  const t = useTranslations("collaboration");
  if (names.length === 0) return null;
  return <p className="px-1 text-xs text-muted-foreground">{names.length === 1 ? t("typingOne", { name: names[0] }) : t("typingMany", { count: names.length })}</p>;
}
