"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Field } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Swap } from "@/components/motion/swap";
import { appToolKinds, choosableLevels, TOOL_KIND, type AppTool, type AutonomyLevel } from "../autonomy";

/**
 * Before a run (Mission 23): the connected apps this app may use, whether the person has connected them, and the
 * level of the run — up to the highest their company allows for their role (never above: the server and the
 * database check it again). Shown only for an app that uses connected apps.
 */
export function RunAutonomy({
  tools,
  max,
  connectedKinds,
  value,
  onChange,
}: {
  tools: AppTool[];
  max: AutonomyLevel;
  /** The kinds of data the person's usable connections hold (e-mail, files…). */
  connectedKinds: string[];
  value: AutonomyLevel;
  onChange: (level: AutonomyLevel) => void;
}) {
  const t = useTranslations("tools");
  const kinds = appToolKinds(tools);
  const missing = tools.filter((_, i) => !connectedKinds.includes(kinds[i]));
  return (
    <div className="space-y-2 rounded-lg border px-3 py-3" data-testid="run-autonomy">
      <Field label={t("autonomy.runLabel")} htmlFor="run-autonomy" hint={t("autonomy.runHint")}>
        <Select value={value} onValueChange={(v) => onChange(v as AutonomyLevel)}>
          <SelectTrigger id="run-autonomy" aria-label={t("autonomy.runLabel")} className="sm:max-w-72">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choosableLevels(max).map((level) => (
              <SelectItem key={level} value={level}>
                {t(`autonomy.levels.${level}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        <Swap id={value}>{t(`autonomy.hints.${value}`)}</Swap>
      </p>
      <p className="text-xs text-muted-foreground" data-testid="run-apps">
        {t("autonomy.uses", { apps: tools.map((tool) => t(`appTools.${TOOL_KIND[tool] as "email"}`)).join(", ") })}
      </p>
      {missing.length ? (
        <p className="text-xs text-muted-foreground" data-testid="run-apps-missing">
          {`${missing.map((tool) => t(`appTools.${TOOL_KIND[tool] as "email"}`)).join(", ")} · ${t("autonomy.notConnected")} `}
          <Link href="/integrations" className="font-medium text-foreground underline-offset-2 hover:underline">
            {t("autonomy.openPlugins")}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
