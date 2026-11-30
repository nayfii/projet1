"use client";

import * as React from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckIcon, GaugeIcon, SlidersHorizontalIcon, Trash2Icon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ComingSoon } from "@/components/ui/coming-soon";
import { LAUNCH_AGENTS, MEMORY_SCOPES, type MemoryScope } from "../definitions";
import { agentText, type DynamicT } from "../labels";
import { decideToolAction, deleteToolAction, saveAgentAutonomyAction, saveAgentSettingsAction, setToolRolesAction } from "../server/actions";
import type { AgentAutonomy, AgentDetail, AgentSettings } from "../server/queries";
import { maxLevelFor, type AgentRole, type AutonomyLevel } from "../autonomy";
import { AutonomyFields } from "./autonomy-fields";
import { Switch } from "@/components/ui/switch";
import { Field, Spinner } from "@/components/ui/form";
import { Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MODEL_CHOICE_AUTO, modelDisplay } from "@/modules/providers/catalog";
import type { PickerModel } from "@/modules/conversations/ui/model-picker";
import { AgentBadges } from "./agent-badges";
import { useActionTransition } from "@/lib/action-client";

const ROLES = ["owner", "admin", "manager", "member"] as const;

/** Administration → Agents and tools (CLAUDE.md §4.8): approve company-wide tools, choose roles. */
export function AdminAgents({
  pending,
  shared,
  builtins,
  models,
  autoEnabled,
}: {
  pending: AgentDetail[];
  shared: AgentDetail[];
  builtins: AgentDetail[];
  models: PickerModel[];
  autoEnabled: boolean;
}) {
  const t = useTranslations("tools");
  const tErrors = useTranslations("errors");
  const tRoles = useTranslations("roles");
  const format = useFormatter();
  const [busy, startBusy] = useActionTransition();
  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    startBusy(async () => {
      const result = await fn();
      if (!result.ok) toast.error(tErrors((result.error ?? "unknown") as "unknown"));
      else toast.success(done);
    });

  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <h2 className="text-sm font-medium">{t("adminPending", { count: pending.length })}</h2>
        {pending.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-[13px] text-muted-foreground">{t("adminNoPending")}</p>
        ) : (
          pending.map((a) => (
            <Card key={a.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">{a.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("requestedBy", { name: a.creatorName ?? "?", date: format.dateTime(new Date(a.createdAt), { dateStyle: "medium" }) })}
                    {" · "}
                    {t(`departments.${a.department}`)}
                  </p>
                </div>
                <AgentBadges agent={a} />
              </div>
              {a.description ? <p className="text-[13px] text-muted-foreground">{a.description}</p> : null}
              <details className="rounded-lg bg-muted/50 px-3 py-2 text-[13px]">
                <summary className="cursor-pointer font-medium">{t("reviewContent")}</summary>
                <p className="mt-2 text-xs text-muted-foreground">{t("fieldsList", { fields: a.inputFields.map((f) => f.label).join(", ") || "—" })}</p>
                <p className="mt-2 whitespace-pre-wrap leading-relaxed">{a.instructions}</p>
              </details>
              <div className="flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => act(() => decideToolAction({ id: a.id, approve: true }), t("approved"))}>
                  <CheckIcon />
                  {t("approve")}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => decideToolAction({ id: a.id, approve: false }), t("rejectedToast"))}>
                  <XIcon />
                  {t("reject")}
                </Button>
              </div>
            </Card>
          ))
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">{t("adminShared")}</h2>
        <p className="text-[13px] text-muted-foreground">{t("adminSharedHint")}</p>
        {shared.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-[13px] text-muted-foreground">{t("adminNoShared")}</p>
        ) : (
          <Card className="divide-y">
            {shared.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <Link href={`/apps/${a.id}`} className="min-w-0 flex-1 hover:underline">
                  <span className="block truncate text-sm font-medium">{a.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{a.creatorName ? t("by", { name: a.creatorName }) : null}</span>
                </Link>
                <AgentBadges agent={a} />
                <fieldset className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5" aria-label={t("enabledFor", { name: a.name })}>
                  {ROLES.map((role) => (
                    <label key={role} className="flex items-center gap-1.5 text-[13px]">
                      <Checkbox
                        checked={a.enabledRoles.includes(role)}
                        disabled={busy}
                        onCheckedChange={(on) =>
                          act(
                            () => setToolRolesAction({ id: a.id, roles: ROLES.filter((r) => (r === role ? on === true : a.enabledRoles.includes(r))) }),
                            t("rolesSaved"),
                          )
                        }
                      />
                      {tRoles(role)}
                    </label>
                  ))}
                </fieldset>
                <ToolAutonomyButton agent={a} />
                <Button variant="ghost" size="icon-sm" aria-label={t("deleteNamed", { name: a.name })} disabled={busy} onClick={() => act(() => deleteToolAction({ id: a.id }), t("deleted"))}>
                  <Trash2Icon />
                </Button>
              </div>
            ))}
          </Card>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">{t("adminBuiltins")}</h2>
        <p className="text-[13px] text-muted-foreground">{t("adminBuiltinsHint")}</p>
        <Card className="divide-y">
          {builtins.map((a) => (
            <BuiltinRow key={a.id} agent={a} models={models} autoEnabled={autoEnabled} />
          ))}
          {LAUNCH_AGENTS.filter((l) => !builtins.some((b) => b.builtinKey === l.key)).map((a) => (
            <div key={a.key} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <span className="min-w-0 flex-1 truncate">{t(`launch.${a.key}.name`)}</span>
              <span className="text-xs text-muted-foreground">{t(`departments.${a.department}`)}</span>
              <ComingSoon />
            </div>
          ))}
        </Card>
      </section>
    </div>
  );
}

/** What a member may run the app at (the row's summary): the company's level for members, else the default, under the ceiling. */
const memberMax = (a: AgentAutonomy) => maxLevelFor({ cap: a.cap, defaultLevel: a.defaultLevel, companyLevels: a.byRole, role: "member" });

/** A shared team tool's autonomy per role (Mission 23): a small dialog with the same fields as the adaptations. */
function ToolAutonomyButton({ agent }: { agent: AgentDetail }) {
  const t = useTranslations("tools");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const [open, setOpen] = React.useState(false);
  const [saved, setSaved] = React.useState(agent.autonomy.byRole);
  const [levels, setLevels] = React.useState(agent.autonomy.byRole);
  const [busy, startBusy] = useActionTransition();
  return (
    <>
      <Button variant="outline" size="sm" aria-label={t("autonomy.adaptNamed", { name: agent.name })} onClick={() => (setLevels(saved), setOpen(true))}>
        <GaugeIcon />
        {t("autonomy.adapt")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto" closeLabel={tCommon("close")}>
          <DialogHeader>
            <DialogTitle>{t("autonomy.dialogTitle", { name: agent.name })}</DialogTitle>
            <DialogDescription>{t("autonomy.dialogBody")}</DialogDescription>
          </DialogHeader>
          <AutonomyFields cap={agent.autonomy.cap} defaultLevel={agent.autonomy.defaultLevel} value={levels} onChange={setLevels} idPrefix={`tool-autonomy-${agent.id}`} />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {tCommon("cancel")}
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                startBusy(async () => {
                  const result = await saveAgentAutonomyAction({ agentId: agent.id, levels });
                  if (!result.ok) {
                    toast.error(tErrors(result.error));
                    return;
                  }
                  setSaved(levels);
                  toast.success(t("autonomy.saved"));
                  setOpen(false);
                })
              }
            >
              {busy ? <Spinner /> : null}
              {tCommon("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const DEFAULT_SETTINGS = (a: AgentDetail): AgentSettings => ({
  enabled: true,
  enabledRoles: a.enabledRoles,
  instructionsAddition: "",
  tone: "",
  defaultModel: null,
  memoryScope: null,
  creditBudget: null,
  variants: {},
});

/** One built-in agent: on/off and roles in the row, the rest ("Adapter") in a dialog. */
function BuiltinRow({ agent, models, autoEnabled }: { agent: AgentDetail; models: PickerModel[]; autoEnabled: boolean }) {
  const t = useTranslations("tools");
  const tErrors = useTranslations("errors");
  const tRoles = useTranslations("roles");
  const [settings, setSettings] = React.useState<AgentSettings>(agent.settings ?? DEFAULT_SETTINGS(agent));
  const [autonomy, setAutonomy] = React.useState<AgentAutonomy>(agent.autonomy);
  const [editing, setEditing] = React.useState(false);
  const [busy, startBusy] = useActionTransition();
  const text = agentText(agent, t as unknown as DynamicT);
  const hasVariants = agent.variantKeys.length > 0;
  const save = (next: AgentSettings, done: string, levels?: Partial<Record<AgentRole, AutonomyLevel>>) =>
    startBusy(async () => {
      // Variants are sent only for an app that has them; the database keeps them otherwise. The autonomy per role
      // only from the dialog (Mission 23).
      const result = await saveAgentSettingsAction({ agentId: agent.id, settings: { ...next, variants: hasVariants ? next.variants : undefined, autonomy: levels } });
      if (!result.ok) {
        toast.error(tErrors(result.error));
        return;
      }
      setSettings(next);
      if (levels) setAutonomy({ ...autonomy, byRole: levels });
      toast.success(done);
      setEditing(false);
    });
  const adapted = Boolean(
    settings.instructionsAddition || settings.tone || settings.defaultModel || settings.memoryScope || settings.creditBudget || Object.values(settings.variants ?? {}).some((v) => v.trim()),
  );

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{text.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          {t(`departments.${agent.department}`)}
          {adapted ? ` · ${t("adapted")}` : ""}
          {` · ${t("autonomy.summary", { level: t(`autonomy.levels.${memberMax(autonomy)}`) })}`}
        </p>
      </div>
      <fieldset className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5" aria-label={t("enabledFor", { name: text.name })} disabled={busy || !settings.enabled}>
        {ROLES.map((role) => (
          <label key={role} className="flex items-center gap-1.5 text-[13px]">
            <Checkbox
              checked={settings.enabledRoles.includes(role)}
              onCheckedChange={(on) =>
                save({ ...settings, enabledRoles: ROLES.filter((r) => (r === role ? on === true : settings.enabledRoles.includes(r))) }, t("rolesSaved"))
              }
            />
            {tRoles(role)}
          </label>
        ))}
      </fieldset>
      <Switch
        checked={settings.enabled}
        disabled={busy}
        aria-label={t("enableAgent", { name: text.name })}
        onCheckedChange={(on) => save({ ...settings, enabled: on }, on ? t("agentEnabled") : t("agentDisabled"))}
      />
      <Button variant="outline" size="sm" onClick={() => setEditing(true)} aria-label={t("adaptNamed", { name: text.name })}>
        <SlidersHorizontalIcon />
        {t("adapt")}
      </Button>
      {editing ? (
        <AdaptDialog
          name={text.name}
          variantKeys={agent.variantKeys}
          settings={settings}
          autonomy={autonomy}
          models={models}
          autoEnabled={autoEnabled}
          busy={busy}
          onClose={() => setEditing(false)}
          onSave={(next, levels) => save(next, t("adaptSaved"), levels)}
        />
      ) : null}
    </div>
  );
}

const SAME = "__same";

function AdaptDialog({
  name,
  variantKeys,
  settings,
  autonomy,
  models,
  autoEnabled,
  busy,
  onClose,
  onSave,
}: {
  name: string;
  variantKeys: string[];
  settings: AgentSettings;
  /** Mission 23: the app's ceiling and default, and the company's maximum per role (saved with the rest). */
  autonomy: AgentAutonomy;
  models: PickerModel[];
  autoEnabled: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (next: AgentSettings, levels: Partial<Record<AgentRole, AutonomyLevel>>) => void;
}) {
  const t = useTranslations("tools");
  const tCommon = useTranslations("common");
  // Only the kinds of meeting's names (the administration's messages carry this part of "meetings").
  const tTypes = useTranslations("meetings.type");
  const [draft, setDraft] = React.useState(settings);
  const [levels, setLevels] = React.useState(autonomy.byRole);
  // The budget is typed as text and read as a number when saved (empty: no budget beyond the quotas).
  const [budget, setBudget] = React.useState(settings.creditBudget === null ? "" : String(settings.creditBudget));
  const budgetValue = budget.trim() === "" ? null : Number(budget.replace(",", "."));
  const budgetValid = budgetValue === null || (Number.isFinite(budgetValue) && budgetValue > 0 && budgetValue <= 100_000);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto" closeLabel={tCommon("close")}>
        <DialogHeader>
          <DialogTitle>{t("adaptTitle", { name })}</DialogTitle>
          <DialogDescription>{t("adaptBody")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label={t("adaptInstructions")} htmlFor="adapt-instructions" hint={t("adaptInstructionsHint")}>
            <Textarea
              id="adapt-instructions"
              rows={4}
              maxLength={4000}
              value={draft.instructionsAddition}
              onChange={(e) => setDraft({ ...draft, instructionsAddition: e.target.value })}
            />
          </Field>
          <Field label={t("adaptTone")} htmlFor="adapt-tone" hint={t("adaptToneHint")}>
            <Input id="adapt-tone" maxLength={200} value={draft.tone} onChange={(e) => setDraft({ ...draft, tone: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("model")}>
              <Select value={draft.defaultModel ?? SAME} onValueChange={(v) => setDraft({ ...draft, defaultModel: v === SAME ? null : v })}>
                <SelectTrigger aria-label={t("model")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SAME}>{t("modelCompanyDefault")}</SelectItem>
                  {autoEnabled ? <SelectItem value={MODEL_CHOICE_AUTO}>{t("modelAuto")}</SelectItem> : null}
                  {models.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {`${modelDisplay(m.provider, m.label).brand} · ${modelDisplay(m.provider, m.label).name}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("memory")}>
              <Select value={draft.memoryScope ?? SAME} onValueChange={(v) => setDraft({ ...draft, memoryScope: v === SAME ? null : (v as MemoryScope) })}>
                <SelectTrigger aria-label={t("memory")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SAME}>{t("memoryAgentDefault")}</SelectItem>
                  {MEMORY_SCOPES.map((scope) => (
                    <SelectItem key={scope} value={scope}>
                      {t(`memoryScopes.${scope}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field label={t("adaptBudget")} htmlFor="adapt-budget" hint={t("adaptBudgetHint")} error={budgetValid ? undefined : t("adaptBudgetInvalid")}>
            <Input id="adapt-budget" inputMode="decimal" placeholder={t("adaptBudgetNone")} value={budget} onChange={(e) => setBudget(e.target.value)} className="max-w-40" />
          </Field>
          <div className="border-t pt-4">
            <AutonomyFields cap={autonomy.cap} defaultLevel={autonomy.defaultLevel} value={levels} onChange={setLevels} idPrefix="adapt-autonomy" />
          </div>
          {variantKeys.length ? (
            // The Meeting Minutes app: one addition per kind of meeting, used by Cendr Meeting's reports.
            <fieldset className="space-y-3 border-t pt-4" data-testid="adapt-variants">
              <legend className="text-sm font-medium">{t("adaptVariants")}</legend>
              <p className="text-xs text-muted-foreground">{t("adaptVariantsHint")}</p>
              {variantKeys.map((key) => (
                <Field key={key} label={tTypes.has(key as "sales") ? tTypes(key as "sales") : key} htmlFor={`adapt-variant-${key}`}>
                  <Textarea
                    id={`adapt-variant-${key}`}
                    rows={2}
                    maxLength={2000}
                    value={draft.variants?.[key] ?? ""}
                    onChange={(e) => setDraft({ ...draft, variants: { ...(draft.variants ?? {}), [key]: e.target.value } })}
                  />
                </Field>
              ))}
            </fieldset>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {tCommon("cancel")}
          </Button>
          <Button disabled={busy || !budgetValid} onClick={() => onSave({ ...draft, creditBudget: budgetValue }, levels)}>
            {busy ? <Spinner /> : null}
            {tCommon("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
