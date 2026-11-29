"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Button } from "./button";
import { Spinner } from "./form";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./dialog";
import { useActionTransition } from "@/lib/action-client";

export type ConfirmOptions = {
  title: string;
  body?: React.ReactNode;
  confirmLabel: string;
  /** Red button for what deletes or cuts someone off. */
  destructive?: boolean;
};

/**
 * The product's confirmation (never the browser's grey `confirm()`): a title, what will happen, and
 * Annuler / the action. `onConfirm` may be async: the button waits, the dialog closes when it is done.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  destructive,
  onConfirm,
}: ConfirmOptions & { open: boolean; onOpenChange: (open: boolean) => void; onConfirm: () => void | Promise<void> }) {
  const tCommon = useTranslations("common");
  const [busy, startBusy] = useActionTransition();
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="max-w-md" closeLabel={tCommon("close")}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {body ? <DialogDescription>{body}</DialogDescription> : null}
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {tCommon("cancel")}
          </Button>
          <Button variant={destructive ? "destructive" : "default"} disabled={busy} onClick={() => startBusy(onConfirm)}>
            {busy ? <Spinner /> : null}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * `window.confirm()` with the product's dialog: `if (await confirm({ … })) …`. Render the returned
 * element once in the component.
 */
export function useConfirm(): [(options: ConfirmOptions) => Promise<boolean>, React.ReactNode] {
  // The last request stays shown while the dialog closes (no empty title during its exit).
  const [request, setRequest] = React.useState<{ options: ConfirmOptions; resolve: (ok: boolean) => void; open: boolean } | null>(null);
  const confirm = React.useCallback((options: ConfirmOptions) => new Promise<boolean>((resolve) => setRequest({ options, resolve, open: true })), []);
  const settle = (ok: boolean) => {
    request?.resolve(ok);
    setRequest((r) => (r ? { ...r, open: false } : r));
  };
  const element = request ? (
    <ConfirmDialog {...request.options} open={request.open} onOpenChange={(open) => !open && settle(false)} onConfirm={() => settle(true)} />
  ) : null;
  return [confirm, element];
}
