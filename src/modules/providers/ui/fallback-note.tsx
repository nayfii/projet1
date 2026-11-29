import { useTranslations } from "next-intl";
import { RouteIcon } from "lucide-react";
import { modelDisplay } from "../catalog";
import type { ProviderId } from "../types";

/**
 * Under an answer another model wrote because the one chosen had an outage (Mission 09, failover):
 * "Claude Sonnet 5.5 indisponible : réponse par ChatGPT GPT-6.1 Sol." Plain and cheap (no state, no effect),
 * so it never weighs on the answer's rendering.
 */
export function FallbackNote({ model }: { model: { provider: ProviderId; label: string; fallbackFrom?: { provider: ProviderId; label: string } } }) {
  const t = useTranslations("chat");
  if (!model.fallbackFrom) return null;
  const from = modelDisplay(model.fallbackFrom.provider, model.fallbackFrom.label);
  const to = modelDisplay(model.provider, model.label);
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="fallback-note">
      <RouteIcon className="size-3.5 shrink-0" aria-hidden />
      {t("fallbackNote", { from: `${from.brand} ${from.name}`, to: `${to.brand} ${to.name}` })}
    </p>
  );
}
