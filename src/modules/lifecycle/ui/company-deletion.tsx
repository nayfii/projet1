"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { CalendarClockIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/form";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useActionTransition } from "@/lib/action-client";
import { cancelCompanyDeletionAction, scheduleCompanyDeletionAction } from "../server/actions";
import { ConfirmCode } from "./delete-account";

/**
 * "Supprimer l'entreprise" (Owner only, Mission 07 part 2): the Owner retypes the company's name (and a fresh code
 * with two-step sign-in on); the deletion is then scheduled after the grace period our team set, reversible until
 * that date from here. Meanwhile everybody's AI and connected apps are stopped, and the app says why.
 */
export function CompanyDeletion({ companyName, dueAt, graceDays, twoStep }: { companyName: string; dueAt: string | null; graceDays: number; twoStep: boolean }) {
  const t = useTranslations("dataRights.company");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [typed, setTyped] = React.useState("");
  const [code, setCode] = React.useState("");
  const [pending, start] = useActionTransition();
  const [confirm, confirmDialog] = useConfirm();
  const matches = typed.trim().toLowerCase() === companyName.trim().toLowerCase();

  const cancel = async () => {
    const ok = await confirm({ title: t("cancelTitle"), body: t("cancelBody"), confirmLabel: t("cancel") });
    if (!ok) return;
    start(async () => {
      const result = await cancelCompanyDeletionAction();
      if (result.ok) {
        toast.success(t("cancelled"));
        router.refresh();
      } else toast.error(tErrors(result.error));
    });
  };

  return (
    <div className="space-y-3" data-testid="company-deletion">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">{t("title")}</h3>
        <p className="text-[13px] text-muted-foreground">{t("body", { days: graceDays })}</p>
      </div>
      {dueAt ? (
        <div role="status" className="motion-fade space-y-2 rounded-xl bg-warning-soft px-3 py-2.5 text-[13px]">
          <p className="flex items-center gap-2 font-medium">
            <CalendarClockIcon className="size-4 shrink-0 text-warning" />
            {t("scheduled", { date: format.dateTime(new Date(dueAt), { dateStyle: "long", timeStyle: "short" }) })}
          </p>
          <p className="text-muted-foreground">{t("scheduledBody")}</p>
          <Button size="sm" variant="outline" onClick={cancel} disabled={pending}>
            {pending ? <Spinner /> : null}
            {t("cancel")}
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" className="text-destructive" onClick={() => setOpen(true)}>
          {t("action")}
        </Button>
      )}
      {confirmDialog}
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent className="max-w-md" closeLabel={tCommon("close")}>
          <DialogHeader>
            <DialogTitle>{t("dialogTitle", { name: companyName })}</DialogTitle>
            <DialogDescription>{t("dialogBody", { days: graceDays })}</DialogDescription>
          </DialogHeader>
          <form
            id="company-deletion-form"
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!matches) return;
              start(async () => {
                const result = await scheduleCompanyDeletionAction({ name: typed, code: twoStep ? code : undefined });
                if (result.ok) {
                  toast.success(t("scheduledToast"));
                  setOpen(false);
                  router.refresh();
                } else toast.error(tErrors(result.error));
              });
            }}
          >
            <div className="grid gap-2 text-sm">
              <Label htmlFor="confirm-company">{t("typeName", { name: companyName })}</Label>
              <Input id="confirm-company" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
            </div>
            {twoStep ? <ConfirmCode value={code} onChange={setCode} /> : null}
          </form>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
              {tCommon("cancel")}
            </Button>
            <Button type="submit" form="company-deletion-form" variant="destructive" disabled={!matches || (twoStep && code.length !== 6) || pending}>
              {pending ? <Spinner /> : null}
              {t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
