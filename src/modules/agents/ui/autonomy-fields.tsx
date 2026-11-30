"use client";

import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ROLES, settableLevels, type AgentRole, type AutonomyLevel } from "../autonomy";

const DEFAULT = "__default";

/**
 * Administration → Agents et outils (Mission 23): the highest autonomy level per role for one app, up to its
 * ceiling at launch; a role left on "Par défaut" uses the app's own default. Shared by a built-in agent's
 * adaptations and a team tool's autonomy dialog.
 */
export function AutonomyFields({
  cap,
  defaultLevel,
  value,
  onChange,
  idPrefix,
}: {
  cap: AutonomyLevel;
  defaultLevel: AutonomyLevel;
  value: Partial<Record<AgentRole, AutonomyLevel>>;
  onChange: (next: Partial<Record<AgentRole, AutonomyLevel>>) => void;
  idPrefix: string;
}) {
  const t = useTranslations("tools");
  const tRoles = useTranslations("roles");
  const levels = settableLevels(cap);
  return (
    <fieldset className="space-y-3" data-testid="autonomy-fields">
      <legend className="text-sm font-medium">{t("autonomy.adminTitle")}</legend>
      <p className="text-xs text-muted-foreground">
        {t("autonomy.adminHint")} {t("autonomy.defaultIs", { level: t(`autonomy.levels.${defaultLevel}`) })}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {ROLES.map((role) => (
          <div key={role} className="space-y-1">
            <label htmlFor={`${idPrefix}-${role}`} className="text-[13px] text-muted-foreground">
              {tRoles(role)}
            </label>
            <Select
              value={value[role] ?? DEFAULT}
              onValueChange={(v) => {
                const next = { ...value };
                if (v === DEFAULT) delete next[role];
                else next[role] = v as AutonomyLevel;
                onChange(next);
              }}
            >
              <SelectTrigger id={`${idPrefix}-${role}`} aria-label={t("autonomy.roleLevel", { role: tRoles(role) })}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={DEFAULT}>{t("autonomy.defaultLevel")}</SelectItem>
                {levels.map((level) => (
                  <SelectItem key={level} value={level}>
                    {t(`autonomy.levels.${level}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ))}
      </div>
      {cap !== "execute" ? <p className="text-xs text-muted-foreground" data-testid="autonomy-cap">{t("autonomy.capNote")}</p> : null}
    </fieldset>
  );
}
