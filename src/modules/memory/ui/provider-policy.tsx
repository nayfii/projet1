"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { AssistantAvatar } from "@/modules/avatars/ui/assistant-avatar";
import { setProviderPolicyAction } from "../server/consciousness-actions";
import { runAction } from "@/lib/action-client";

const PROVIDERS = ["anthropic", "openai", "google"] as const;

/**
 * Which AI models may receive this memory (Admins with the permissions scope). A model left out
 * never receives it; people are told when an answer was made without it.
 */
export function ProviderPolicy({ spaceId, blocked }: { spaceId: string; blocked: string[] }) {
  const t = useTranslations("consciousness.providers");
  const tErrors = useTranslations("errors");
  const [value, setValue] = React.useState<string[]>(blocked);
  return (
    <div className="space-y-4 px-5 pt-1 pb-5 pl-12">
      <p className="text-[13px] leading-relaxed text-muted-foreground">{t("body")}</p>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        {PROVIDERS.map((p) => {
          const allowed = !value.includes(p);
          return (
            <label key={p} className="flex items-center gap-2 text-[13px]">
              <AssistantAvatar provider={p} size={22} />
              {t(`name.${p}`)}
              <Switch
                checked={allowed}
                aria-label={t(`name.${p}`)}
                onCheckedChange={async (on) => {
                  const next = on ? value.filter((x) => x !== p) : [...value, p];
                  setValue(next);
                  const result = await runAction(() => setProviderPolicyAction({ spaceId, blocked: next as ("openai" | "anthropic" | "google")[] }));
                  if (!result?.ok) {
                    setValue(value);
                    if (result) toast.error(tErrors(result.error));
                  }
                }}
              />
            </label>
          );
        })}
      </div>
    </div>
  );
}
