"use client";

import * as React from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { CalendarIcon, MailIcon } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { runAction } from "@/lib/action-client";
import type { AppsBriefingView } from "@/modules/integrations/server/briefing";
import { loadAppsBriefingAction } from "../server/briefing-actions";

/** The card's loading shape (also the page's while it works out whether there is anything to ask). */
export function AppsBriefingSkeleton() {
  return (
    <div className="motion-fade-late space-y-3 px-5 pb-5 pt-1" aria-busy="true" data-testid="home-apps-loading">
      {[0, 1].map((i) => (
        <div key={i} className="space-y-1.5">
          <Skeleton className="h-3.5 w-2/5" />
          <Skeleton className="h-3 w-4/5" />
        </div>
      ))}
    </div>
  );
}

/**
 * "Agenda et e-mails" (Mission 26, scenario G). Without a connected app, the page gives it already settled
 * (`settled`, from our own records) and it shows with the page; with one, it is asked once the page is shown, so a
 * mailbox or a calendar that answers slowly never holds the page (each provider is cut at 4 s on our server).
 * Without a connected app it says why, in plain words; never invented events or e-mails.
 */
export function AppsBriefingCard({ settled = null }: { settled?: AppsBriefingView | null }) {
  const t = useTranslations("home.apps");
  const format = useFormatter();
  const [asked, setAsked] = React.useState<AppsBriefingView | null | "failed">(null);
  const view = settled ?? asked;
  const ask = settled === null;

  React.useEffect(() => {
    if (!ask) return;
    let live = true;
    void runAction(() => loadAppsBriefingAction())
      .then((result) => live && setAsked(result ?? "failed"))
      .catch(() => live && setAsked("failed"));
    return () => {
      live = false;
    };
  }, [ask]);

  if (view === null) return <AppsBriefingSkeleton />;
  if (view === "failed") return <p className="px-5 pb-5 pt-1 text-xs text-muted-foreground">{t("failed")}</p>;

  const plugins = (
    <Link href="/integrations" className="font-medium text-foreground underline-offset-4 hover:underline">
      {t("plugins")}
    </Link>
  );
  return (
    <div className="pb-3">
      {(["calendar", "email"] as const).map((kind) => {
        const state = view[kind];
        const Icon = kind === "calendar" ? CalendarIcon : MailIcon;
        const app = state.app ?? "";
        return (
          <div key={kind} className="px-5 py-2" data-testid={`home-apps-${kind}`} data-state={state.state}>
            <p className="mb-1 flex items-center gap-2 text-[13px] font-medium">
              <Icon className="size-3.5 text-muted-foreground" />
              {t(`${kind}.title`)}
            </p>
            {state.state === "ok" ? (
              state.items.length ? (
                <ul className="space-y-1">
                  {state.items.map((e) => {
                    const when = e.at && !Number.isNaN(Date.parse(e.at)) ? format.dateTime(new Date(e.at), kind === "calendar" ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" }) : null;
                    const line = (
                      <>
                        <span className="block truncate">{e.title || t("noTitle")}</span>
                        <span className="block truncate text-xs text-muted-foreground">{[when, e.meta].filter(Boolean).join(" · ")}</span>
                      </>
                    );
                    return (
                      <li key={e.id} className="text-[13px]">
                        {e.link ? (
                          <a href={e.link} target="_blank" rel="noreferrer" className="block rounded-md hover:underline">
                            {line}
                          </a>
                        ) : (
                          line
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">{t(`${kind}.empty`, { app })}</p>
              )
            ) : state.state === "error" ? (
              <p className="text-xs text-muted-foreground">
                {t(state.reason === "expired" ? "expired" : "unreachable", { app })} {plugins}
              </p>
            ) : state.state === "not_connected" ? (
              <p className="text-xs text-muted-foreground">
                {t(`${kind}.connect`)} {plugins}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">{t(`${kind}.unavailable`)}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
