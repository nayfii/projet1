"use client";

import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ActivityIcon, HistoryIcon, KeyRoundIcon, MoreHorizontalIcon, SlidersHorizontalIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { MemoryControlCenter } from "../../server/knowledge";

// Opened now and then: its code comes when it is asked for.
const HealthDialog = React.lazy(() => import("./health-dialog").then((m) => ({ default: m.HealthDialog })));

/** "⋯": what governs Conscience, one click away instead of on the page. The rules are for Admins who may set them. */
export function ConsciencePageMenu({ health, governance, now }: { health: MemoryControlCenter | null; governance: boolean; now: string }) {
  const t = useTranslations("consciousness.hub");
  const [open, setOpen] = React.useState(false);
  if (!health && !governance) return null;
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={t("options")} className="size-9 rounded-full">
            <MoreHorizontalIcon className="size-5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {health ? (
            <DropdownMenuItem onSelect={() => setOpen(true)}>
              <ActivityIcon />
              {t("health")}
            </DropdownMenuItem>
          ) : null}
          {governance ? (
            <>
              {health ? <DropdownMenuSeparator /> : null}
              {(
                [
                  ["/admin/permissions", "governancePermissions", KeyRoundIcon],
                  ["/admin/models", "governanceLearning", SlidersHorizontalIcon],
                  ["/admin/activity", "governanceActivity", HistoryIcon],
                ] as const
              ).map(([href, key, Icon]) => (
                <DropdownMenuItem key={href} asChild>
                  <Link href={href}>
                    <Icon />
                    {t(key)}
                  </Link>
                </DropdownMenuItem>
              ))}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {open && health ? (
        <React.Suspense fallback={null}>
          <HealthDialog data={health} now={now} onClose={() => setOpen(false)} />
        </React.Suspense>
      ) : null}
    </>
  );
}
