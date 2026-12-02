"use client";

import { useTranslations } from "next-intl";
import { ChevronDownIcon, CheckIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { modelDisplay, MODEL_CHOICE_AUTO, type ModelTier } from "@/modules/providers/catalog";
import { PROVIDER_IDS, type ProviderId } from "@/modules/providers/types";
import { cn } from "@/lib/utils";
import { AssistantAvatar } from "@/modules/avatars/ui/assistant-avatar";
import { Swap } from "@/components/motion/swap";

export type PickerModel = {
  id: string;
  provider: ProviderId;
  label: string;
  tier: ModelTier;
  /** False when the provider's key is missing on the server. */
  available: boolean;
};

export function ModelPicker({
  value,
  onChange,
  models,
  autoEnabled,
  disabled,
  align = "start",
  placement = "composer",
}: {
  value: string;
  onChange: (choice: string) => void;
  models: PickerModel[];
  autoEnabled: boolean;
  disabled?: boolean;
  align?: "start" | "end";
  /** "header": at the top of the conversation (its name large, the menu opens below); "composer": in a toolbar. */
  placement?: "header" | "composer";
}) {
  const t = useTranslations("chat");
  const current = models.find((m) => m.id === value);
  const isAuto = value === MODEL_CHOICE_AUTO;
  const header = placement === "header";
  // In a narrow composer (workspace open, small window) the logo alone names the model.
  const nameClass = header ? "truncate" : "hidden truncate @sm:inline";
  const shown = isAuto || !current ? null : modelDisplay(current.provider, current.label);
  // The button's name starts with what it shows (WCAG 2.5.3 "label in name"): "Auto, choisir le modèle".
  const name = t("modelPickerNamed", { model: shown ? `${shown.brand} ${shown.name}` : t("auto") });

  return (
    // Not modal: a modal menu sets `pointer-events: none` on <body>, which restyles the whole conversation
    // on open (3–4 frames on desktop, docs/PERFORMANCE_BASELINE.md §4 item 1). Keyboard and focus are the
    // same: focus moves into the menu, arrows move, Escape closes and gives focus back to the trigger.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={name}
        className={cn(
          "flex items-center gap-1.5 transition-colors disabled:opacity-50",
          // In the header the name gives way (truncated) rather than push the row wider than the screen, but never
          // below its logo, the start of its name and its arrow (7 rem): on a phone the header's other controls give
          // way first (chat-header.tsx; e2e/chat-header-phone.spec.ts).
          header
            ? "h-9 min-w-28 max-w-[min(18rem,60vw)] rounded-lg px-2 text-[17px] text-foreground hover:bg-accent data-[state=open]:bg-accent"
            : "h-8 max-w-56 shrink-0 rounded-full pr-2.5 pl-1 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground",
        )}
      >
        {/* Switching model: the new logo and name slide in softly where the old ones were. */}
        <Swap id={isAuto || !current ? "auto" : current.id} className="flex min-w-0 items-center gap-1.5">
          {isAuto || !current ? (
            <>
              <AssistantAvatar provider="auto" size={header ? 20 : 22} />
              <span className={cn(nameClass, "font-medium text-foreground")}>{t("auto")}</span>
            </>
          ) : (
            <>
              <AssistantAvatar provider={current.provider} size={header ? 20 : 22} />
              {/* On a phone the header shows the model's own name: its logo already says whose it is. */}
              <span className={nameClass}>
                <span className={cn("font-medium text-foreground", header && "max-sm:hidden")}>{shown?.brand}</span>{" "}
                <span className={header ? "text-muted-foreground max-sm:font-medium max-sm:text-foreground" : undefined}>{shown?.name}</span>
              </span>
            </>
          )}
        </Swap>
        <ChevronDownIcon className={cn("shrink-0", header ? "size-4 text-muted-foreground" : "size-3.5")} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} side={header ? "bottom" : "top"} className="w-72">
        {autoEnabled ? (
          <>
            <DropdownMenuItem onSelect={() => onChange(MODEL_CHOICE_AUTO)} className="items-start py-2">
              <AssistantAvatar provider="auto" size={26} />
              <span className="flex-1">
                <span className="block font-medium">{t("auto")}</span>
                <span className="block text-xs text-muted-foreground">{t("autoHint")}</span>
              </span>
              {isAuto ? <CheckIcon className="mt-0.5" /> : null}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {PROVIDER_IDS.map((provider) => {
          const group = models.filter((m) => m.provider === provider);
          if (group.length === 0) return null;
          return (
            <div key={provider}>
              <DropdownMenuLabel className="flex items-center gap-2">
                <AssistantAvatar provider={provider} size={22} />
                {modelDisplay(provider, "").brand}
              </DropdownMenuLabel>
              {group.map((m) => (
                <DropdownMenuItem key={m.id} disabled={!m.available} onSelect={() => onChange(m.id)} className="pl-9">
                  <span className="flex-1 truncate">{modelDisplay(m.provider, m.label).name}</span>
                  {m.available ? (
                    <span className={cn("text-xs text-muted-foreground", value === m.id && "hidden")}>{t(`tier.${m.tier}`)}</span>
                  ) : (
                    <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                      {t("notConfigured")}
                    </Badge>
                  )}
                  {value === m.id ? <CheckIcon /> : null}
                </DropdownMenuItem>
              ))}
            </div>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
