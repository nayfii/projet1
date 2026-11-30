"use client";

import * as React from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;

function DialogContent({
  className,
  children,
  closeLabel,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { closeLabel: string }) {
  // Closed, the focus goes back where it was when the dialog opened (WCAG 2.4.3). Radix knows only its own Trigger: a
  // dialog opened with a shortcut (search, Ctrl K) left the keyboard on the page's body. With a Trigger, that is where
  // the focus was, so nothing changes; an element gone meanwhile (a menu's item), or a field inside that took the focus
  // first (`autoFocus`: prefer letting the dialog focus its first field), leaves Radix's own choice.
  const before = React.useRef<HTMLElement | null>(null);
  return (
    <DialogPrimitive.Portal>
      {/* A tinted veil, no blur: blurring the whole screen behind a dialog cost frames while it opened. */}
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[oklch(0.1_0.02_var(--tint-h)/0.32)] duration-[var(--dur-complex)] ease-[var(--ease-out)] data-[state=closed]:duration-[var(--dur-micro)] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
      {/* Firm frosted glass, ready at once (a dialog opens instantly, even the first time). */}
      <DialogPrimitive.Content
        className={cn(
          "glass-solid fixed left-1/2 top-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 rounded-[22px] border p-6 text-popover-foreground duration-[var(--dur-complex)] ease-[var(--ease-out)] data-[state=closed]:duration-[var(--dur-micro)]",
          "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.97] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98]",
          className,
        )}
        onOpenAutoFocus={(e) => {
          const active = document.activeElement;
          const inside = e.currentTarget instanceof Node && e.currentTarget.contains(active);
          before.current = active instanceof HTMLElement && active !== document.body && !inside ? active : null;
          onOpenAutoFocus?.(e);
        }}
        onCloseAutoFocus={(e) => {
          onCloseAutoFocus?.(e);
          const back = before.current;
          before.current = null;
          if (e.defaultPrevented || !back?.isConnected) return;
          e.preventDefault();
          back.focus();
        }}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="absolute right-4 top-4 rounded-full p-1.5 text-muted-foreground transition-colors duration-[var(--dur-micro)] hover:bg-accent hover:text-foreground">
          <XIcon className="size-4" />
          <span className="sr-only">{closeLabel}</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-1.5 pr-6", className)} {...props} />;
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props} />;
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={cn("text-base font-semibold tracking-tight", className)} {...props} />;
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn("text-sm text-muted-foreground", className)} {...props} />;
}

export { Dialog, DialogTrigger, DialogClose, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription };
