"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/form";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useActionTransition } from "@/lib/action-client";
import { deleteMyAccountAction } from "../server/actions";

/** Six digits from the authenticator app, asked again before a destructive step. */
export function ConfirmCode({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useTranslations("dataRights");
  return (
    <div className="grid gap-2 text-sm">
      <Label htmlFor="confirm-code">{t("code")}</Label>
      <Input
        id="confirm-code"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="123456"
        className="text-center font-mono tracking-[0.3em]"
      />
    </div>
  );
}

/**
 * "Supprimer mon compte" (Mission 07 part 2): what goes and what stays, said plainly; the person retypes their
 * e-mail (and a fresh code with two-step sign-in on). The company's only Owner is told why they cannot, and what
 * to do instead — no button that would fail.
 */
export function DeleteAccount({ email, twoStep, ownerOf }: { email: string; twoStep: boolean; ownerOf: string | null }) {
  const t = useTranslations("dataRights.account");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const [open, setOpen] = React.useState(false);
  const [typed, setTyped] = React.useState("");
  const [code, setCode] = React.useState("");
  const [pending, start] = useActionTransition();
  const router = useRouter();
  const matches = typed.trim().toLowerCase() === email.trim().toLowerCase();

  return (
    <div className="space-y-3" data-testid="delete-account">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">{t("title")}</h3>
        <p className="text-[13px] text-muted-foreground">{t("body")}</p>
      </div>
      {ownerOf ? (
        <p role="note" className="rounded-xl bg-warning-soft px-3 py-2.5 text-[13px]">
          {t("ownerBlocked", { company: ownerOf })}
        </p>
      ) : (
        <Button size="sm" variant="outline" className="text-destructive" onClick={() => setOpen(true)}>
          {t("action")}
        </Button>
      )}
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent className="max-w-md" closeLabel={tCommon("close")}>
          <DialogHeader>
            <DialogTitle>{t("dialogTitle")}</DialogTitle>
            <DialogDescription>{t("dialogBody")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 text-[13px]">
            <div>
              <p className="font-medium">{t("goesTitle")}</p>
              <p className="text-muted-foreground">{t("goes")}</p>
            </div>
            <div>
              <p className="font-medium">{t("staysTitle")}</p>
              <p className="text-muted-foreground">{t("stays")}</p>
            </div>
          </div>
          <form
            id="delete-account-form"
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!matches) return;
              start(async () => {
                const result = await deleteMyAccountAction({ email: typed, code: twoStep ? code : undefined });
                if (result.ok) {
                  // The session is closed (cookies cleared by the action): the sign-in page, with its notice.
                  router.replace("/login?account=deleted");
                  router.refresh();
                  return;
                }
                toast.error(tErrors(result.error));
              });
            }}
          >
            <div className="grid gap-2 text-sm">
              <Label htmlFor="confirm-email">{t("typeEmail", { email })}</Label>
              <Input id="confirm-email" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
            </div>
            {twoStep ? <ConfirmCode value={code} onChange={setCode} /> : null}
          </form>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
              {tCommon("cancel")}
            </Button>
            <Button type="submit" form="delete-account-form" variant="destructive" disabled={!matches || (twoStep && code.length !== 6) || pending}>
              {pending ? <Spinner /> : null}
              {t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
