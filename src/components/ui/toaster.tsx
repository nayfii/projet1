"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Toaster as Sonner, toast } from "sonner";
import { CONNECTION_LOST_EVENT, isNetworkError, type ConnectionLostDetail } from "@/lib/action-client";

function Toaster() {
  const t = useTranslations("system");
  // A server action that could not reach us (src/lib/action-client.ts): one notice, however many failed.
  React.useEffect(() => {
    let last = 0;
    const show = (description?: string) => {
      // A background load failing again and again while offline does not stack notices.
      if (!description && Date.now() - last < 4000) return;
      last = Date.now();
      toast.error(t("connectionLost"), { id: "connection-lost", description });
    };
    const onLost = (event: Event) => show((event as CustomEvent<ConnectionLostDetail>).detail?.description);
    // A network failure nobody handled (a load in the background): said, not silent.
    const onUnhandled = (event: PromiseRejectionEvent) => {
      if (!isNetworkError(event.reason)) return;
      event.preventDefault();
      show();
    };
    window.addEventListener(CONNECTION_LOST_EVENT, onLost);
    window.addEventListener("unhandledrejection", onUnhandled);
    return () => {
      window.removeEventListener(CONNECTION_LOST_EVENT, onLost);
      window.removeEventListener("unhandledrejection", onUnhandled);
    };
  }, [t]);
  return (
    <Sonner
      // At the top, like the best-known assistants: never over the message box and its buttons.
      position="top-center"
      toastOptions={{
        classNames: {
          // Solid glass (sonner's own styles are unlayered, hence the !important utilities).
          toast:
            "!rounded-2xl !border !border-[var(--glass-border)] !bg-[var(--glass-solid)] !text-popover-foreground !text-sm ![backdrop-filter:blur(var(--glass-blur))_saturate(var(--glass-saturate))] !shadow-[inset_0_1px_0_0_var(--glass-highlight),0_0_0_1px_var(--glass-ring),0_18px_44px_-20px_var(--glass-shadow-color)]",
          description: "!text-muted-foreground",
        },
      }}
    />
  );
}

export { Toaster };
