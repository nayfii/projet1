"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { BrainIcon, GlobeIcon, ImageIcon, MicIcon, RouteIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { saveAiFeaturesAction } from "../server/actions";
import { useActionTransition } from "@/lib/action-client";

/**
 * Company switches: client memory fed automatically, voice dictation, web search, images, and whether a model
 * someone chose may be replaced by another allowed one while its provider is down (Auto always may). Each saves at once.
 */
export function AiFeatures({ initial }: { initial: { autoClientMemory: boolean; dictation: boolean; webSearch: boolean; images: boolean; fallback: boolean } }) {
  const t = useTranslations("aiFeatures");
  const tErrors = useTranslations("errors");
  const [state, setState] = useState(initial);
  const [pending, startTransition] = useActionTransition();

  const save = (key: "autoClientMemory" | "dictation" | "webSearch" | "images" | "fallback", value: boolean) => {
    const previous = state;
    setState((s) => ({ ...s, [key]: value }));
    startTransition(async () => {
      const result = await saveAiFeaturesAction({ [key]: value });
      if (result.ok) toast.success(t("saved"));
      else {
        setState(previous);
        toast.error(tErrors(result.error));
      }
    });
  };

  const rows = [
    { key: "autoClientMemory" as const, icon: BrainIcon, title: t("autoMemoryTitle"), body: t("autoMemoryBody") },
    { key: "dictation" as const, icon: MicIcon, title: t("dictationTitle"), body: t("dictationBody") },
    { key: "webSearch" as const, icon: GlobeIcon, title: t("webSearchTitle"), body: t("webSearchBody") },
    { key: "images" as const, icon: ImageIcon, title: t("imagesTitle"), body: t("imagesBody") },
    { key: "fallback" as const, icon: RouteIcon, title: t("fallbackTitle"), body: t("fallbackBody") },
  ];

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-medium">{t("title")}</h2>
        <p className="text-[13px] text-muted-foreground">{t("description")}</p>
      </div>
      <Card className="divide-y">
        {rows.map(({ key, icon: Icon, title, body }) => (
          <label key={key} className="flex items-start justify-between gap-4 p-4">
            <span className="flex items-start gap-3">
              <Icon className="mt-0.5 size-4 text-muted-foreground" />
              <span>
                <span className="block text-sm font-medium">{title}</span>
                <span className="block text-[13px] text-muted-foreground">{body}</span>
              </span>
            </span>
            <Switch checked={state[key]} disabled={pending} onCheckedChange={(v) => save(key, v)} aria-label={title} />
          </label>
        ))}
      </Card>
    </section>
  );
}
