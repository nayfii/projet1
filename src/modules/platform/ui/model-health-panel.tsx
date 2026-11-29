import { getFormatter, getTranslations } from "next-intl/server";
import { GaugeIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { modelDisplay } from "@/modules/providers/catalog";
import { classifyModel, type ModelStatus, type ModelTraffic } from "../health";

const BADGE: Record<ModelStatus, "success" | "warning" | "destructive"> = { operational: "success", degraded: "warning", down: "destructive" };

/**
 * Each text model over the last 24 hours (Mission 09, Model Gateway): requests, outages (what makes Auto and the
 * failover choose another model), time to the first character and to the end, and the share of input read from
 * the providers' prompt cache (as the providers reported it). Counts and times only.
 */
export async function ModelHealthPanel({ models, labels, now }: { models: ModelTraffic[]; labels: Map<string, string>; now: number }) {
  const t = await getTranslations("platformHealth.models");
  const format = await getFormatter();
  const n = (v: number) => format.number(v, { maximumFractionDigits: 0 });
  const ms = (v: number | null) => (v === null ? "—" : v < 1000 ? t("milliseconds", { ms: n(v) }) : t("seconds", { s: format.number(v / 1000, { maximumFractionDigits: 1 }) }));
  const percent = (part: number, whole: number) => (whole > 0 ? format.number(part / whole, { style: "percent", maximumFractionDigits: 1 }) : "—");
  return (
    <Card className="mt-6 p-5" data-testid="model-health">
      <h2 className="flex items-center gap-2 font-medium">
        <GaugeIcon className="size-4 text-muted-foreground" />
        {t("title")}
      </h2>
      <p className="mt-1 text-[13px] text-muted-foreground">{t("description")}</p>
      {models.length === 0 ? (
        <p className="mt-4 text-[13px] text-muted-foreground">{t("noTraffic")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="mt-3 w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-[12px] text-muted-foreground">
                <th className="py-1 font-normal">{t("model")}</th>
                <th className="py-1 text-right font-normal">{t("requests")}</th>
                <th className="py-1 text-right font-normal">{t("outages")}</th>
                <th className="py-1 text-right font-normal">{t("firstToken")}</th>
                <th className="py-1 text-right font-normal">{t("latency")}</th>
                <th className="py-1 text-right font-normal">{t("cached")}</th>
                <th className="py-1 text-right font-normal">{t("status")}</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {models.map((m) => {
                const shown = modelDisplay(m.provider, labels.get(m.model_id) ?? m.model_id);
                const status = classifyModel(m, now);
                return (
                  <tr key={m.model_id} data-testid={`model-health-${m.model_id}`}>
                    <td className="py-1">
                      <span className="font-medium">{shown.brand}</span> <span className="text-muted-foreground">{shown.name}</span>
                    </td>
                    <td className="py-1 text-right">{n(m.requests)}</td>
                    <td className={m.outages > 0 ? "py-1 text-right text-warning" : "py-1 text-right"}>{t("outagesValue", { count: n(m.outages), rate: percent(m.outages, m.requests) })}</td>
                    <td className="py-1 text-right">{t("pair", { a: ms(m.first_token_p50_ms), b: ms(m.first_token_p95_ms) })}</td>
                    <td className="py-1 text-right">{ms(m.latency_p50_ms)}</td>
                    <td className="py-1 text-right">{percent(m.cached_input_tokens, m.input_tokens)}</td>
                    <td className="py-1 text-right">
                      <Badge variant={BADGE[status]}>{t(`state.${status}`)}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-[13px] text-muted-foreground">{t("note")}</p>
    </Card>
  );
}
