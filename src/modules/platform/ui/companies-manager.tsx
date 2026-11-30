"use client";

import { useId, useState } from "react";
import { ListMore, ListSearch } from "@/components/ui/list-controls";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { BuildingIcon, ChevronDownIcon, CoinsIcon, PlusIcon, SearchIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, FormMessage, SubmitButton } from "@/components/ui/form";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SELECT_TRIGGER_CLASS, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/ui/tooltip";
import { CopyLinkButton } from "@/modules/organizations/ui/invite-form";
import { createCompanyForCustomerAction, updateCompanyForPlatformAction } from "../server/actions";
import { grantCreditsAction } from "@/modules/usage/server/actions";
import { useActionTransition, useFormAction } from "@/lib/action-client";

type Company = {
  id: string;
  name: string;
  status: "active" | "suspended";
  planId: string | null;
  planName: string | null;
  seatLimit: number | null;
  activeSeats: number;
  pendingInvitations: number;
  ownerEmail: string | null;
  createdAt: string;
  /** Its Owner scheduled its deletion for this date (Mission 07 part 2): our console sees the state and the date only. */
  deletionDueAt?: string | null;
  /** This month: credits used / limit (plan + extra) and estimated AI cost. Metadata only. */
  credits: { used: number; limit: number; estimatedCostUsd: number; requests: number } | null;
};

/**
 * Our companies, a page at a time: the server sends the rows shown (50, then 50 more each time) and searches every
 * company by name or Owner e-mail (`list`: the search, the rows asked for, how many match). Hundreds of rows with
 * their menus made every action on the page slow; thousands sent at once made it take seconds to open.
 */
export function CompaniesManager({
  header,
  list,
  companies,
  plans,
  startWithNew = false,
}: {
  header: { title: string; description: string };
  list: { query: string; shown: number; step: number; total: number };
  companies: Company[];
  plans: { id: string; name: string }[];
  startWithNew?: boolean;
}) {
  const t = useTranslations("platform");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const [creating, setCreating] = useState(startWithNew && plans.length > 0);
  const [granting, setGranting] = useState<Company | null>(null);
  const [pending, startTransition] = useActionTransition();
  const shown = companies;

  const update = (input: Parameters<typeof updateCompanyForPlatformAction>[0]) =>
    startTransition(async () => {
      const result = await updateCompanyForPlatformAction(input);
      if (result.ok) toast.success(t("updated"));
      else toast.error(tErrors(result.error));
    });

  return (
    // One block of the page holding its header and its largest text (a table): it rises without fading (MOTION principle 6).
    <div className="motion-rise space-y-6">
      <PageHeader
        className="pb-2"
        title={header.title}
        description={header.description}
        actions={
          <Button onClick={() => setCreating(true)} disabled={plans.length === 0}>
            <PlusIcon />
            {t("createCompany")}
          </Button>
        }
      />

      {list.query || list.total > 8 ? <ListSearch value={list.query} label={t("searchCompanies")} /> : null}

      {shown.length === 0 && !list.query ? (
        <EmptyState icon={<BuildingIcon />} title={t("noCompanies")} />
      ) : shown.length === 0 ? (
        <EmptyState icon={<SearchIcon />} title={t("noCompanyMatch")} />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-[13px] whitespace-nowrap text-muted-foreground">
                <th className="px-4 py-2.5 font-medium">{t("colCompany")}</th>
                <th className="px-4 py-2.5 font-medium">{t("colPlan")}</th>
                <th className="px-4 py-2.5 font-medium">{t("colSeats")}</th>
                <th className="px-4 py-2.5 font-medium">{t("colCredits")}</th>
                <th className="px-4 py-2.5 font-medium">{t("colCreated")}</th>
                <th className="px-4 py-2.5 font-medium">{t("colStatus")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((c, i) => (
                // The rows "Afficher plus" adds fade in; the others stay as they are.
                <tr key={c.id} className={i >= list.step && i >= list.shown - list.step ? "motion-fade" : undefined}>
                  <td className="px-4 py-3">
                    <div className="max-w-64">
                      {/* No prefetch: one request per company row would crowd the server (and delay every action) on a long list. */}
                      <Link href={`/platform/companies/${c.id}`} prefetch={false} className="block truncate font-medium hover:underline">
                        {c.name}
                      </Link>
                      <p className="truncate text-[13px] text-muted-foreground" title={c.ownerEmail ?? undefined}>
                        {c.ownerEmail ?? t("noOwner")}
                      </p>
                      {c.deletionDueAt ? (
                        <Badge variant="warning" className="mt-1" data-testid="deletion-scheduled">
                          {t("deletionScheduled", { date: format.dateTime(new Date(c.deletionDueAt), { dateStyle: "medium" }) })}
                        </Badge>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <PlanCell planId={c.planId} planName={c.planName} plans={plans} disabled={pending} onChange={(planId) => update({ companyId: c.id, planId })} />
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap tabular-nums">
                    {c.seatLimit ? t("seatsValue", { used: c.activeSeats, limit: c.seatLimit }) : c.activeSeats}
                    {c.pendingInvitations > 0 ? (
                      <span className="ml-1.5 text-[13px] text-muted-foreground">{t("pending", { count: c.pendingInvitations })}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1 whitespace-nowrap">
                      <div className="min-w-0">
                        <p className="tabular-nums">
                          {c.credits
                            ? t("creditsValue", {
                                used: format.number(c.credits.used, { maximumFractionDigits: 0 }),
                                limit: format.number(c.credits.limit, { maximumFractionDigits: 0 }),
                              })
                            : "—"}
                        </p>
                        {c.credits ? (
                          <p className="text-[13px] text-muted-foreground">
                            {t("estimatedCost", { cost: format.number(c.credits.estimatedCostUsd, { style: "currency", currency: "USD" }) })}
                          </p>
                        ) : null}
                      </div>
                      <Tooltip content={t("grantCredits")}>
                        <Button variant="ghost" size="icon-sm" aria-label={t("grantCredits")} onClick={() => setGranting(c)} className="text-muted-foreground">
                          <CoinsIcon />
                        </Button>
                      </Tooltip>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[13px] whitespace-nowrap text-muted-foreground">
                    {format.dateTime(new Date(c.createdAt), { dateStyle: "medium" })}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Badge variant={c.status === "active" ? "success" : "destructive"}>{t(`status_${c.status}`)}</Badge>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() => update({ companyId: c.id, status: c.status === "active" ? "suspended" : "active" })}
                      >
                        {c.status === "active" ? t("suspend") : t("reactivate")}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.total > shown.length ? (
            <ListMore shown={list.shown} step={list.step} summary={t("companiesShown", { shown: shown.length, total: list.total })} label={t("showMoreCompanies")} />
          ) : null}
        </Card>
      )}
      <p className="text-[13px] text-muted-foreground">{t("contentNotice")}</p>

      <Dialog open={granting !== null} onOpenChange={(open) => !open && setGranting(null)}>
        <DialogContent className="max-w-md" closeLabel={tCommon("close")}>
          <DialogHeader>
            <DialogTitle>{t("grantTitle", { company: granting?.name ?? "" })}</DialogTitle>
            <DialogDescription>{t("grantDescription")}</DialogDescription>
          </DialogHeader>
          {granting ? <GrantCreditsForm companyId={granting.id} onDone={() => setGranting(null)} /> : null}
        </DialogContent>
      </Dialog>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent closeLabel={tCommon("close")}>
          <DialogHeader>
            <DialogTitle>{t("createTitle")}</DialogTitle>
            <DialogDescription>{t("createDescription")}</DialogDescription>
          </DialogHeader>
          <CreateCompanyForm plans={plans} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CreateCompanyForm({ plans }: { plans: { id: string; name: string }[] }) {
  const t = useTranslations("platform");
  const tErrors = useTranslations("errors");
  const [state, action] = useFormAction(createCompanyForCustomerAction, null);

  if (state?.ok && state.data) {
    return (
      <div className="space-y-4">
        <FormMessage tone="success">{state.data.emailSent ? t("ownerInvited") : t("ownerNotEmailed")}</FormMessage>
        <CopyLinkButton link={state.data.link} />
      </div>
    );
  }
  return (
    <form action={action} className="space-y-4">
      <Field label={t("companyName")} htmlFor="pc-name">
        <Input id="pc-name" name="name" required maxLength={120} />
      </Field>
      <Field label={t("ownerEmail")} htmlFor="pc-owner">
        <Input id="pc-owner" name="ownerEmail" type="email" required />
      </Field>
      <Field label={t("colPlan")} htmlFor="pc-plan">
        <Select name="planId" defaultValue={plans[0]?.id} required>
          <SelectTrigger id="pc-plan">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {plans.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {state && !state.ok ? <FormMessage>{tErrors(state.error)}</FormMessage> : null}
      <div className="flex justify-end">
        <SubmitButton>{t("create")}</SubmitButton>
      </div>
    </form>
  );
}

/**
 * A company's plan: a stand-in with the trigger's look until it is used, then the menu (opened at once). Fifty rows each
 * mounting a menu with every plan made the page's hydration one long task (PERFORMANCE_BASELINE §4 item 9, §7.18).
 */
function PlanCell({
  planId,
  planName,
  plans,
  disabled,
  onChange,
}: {
  planId: string | null;
  planName: string | null;
  plans: { id: string; name: string }[];
  disabled: boolean;
  onChange: (planId: string) => void;
}) {
  const t = useTranslations("platform");
  const [used, setUsed] = useState(false);
  // The menu it opens once used (a collapsed combobox's list need not exist yet).
  const listId = useId();
  if (!used) {
    return (
      <button
        type="button"
        role="combobox"
        aria-expanded={false}
        aria-controls={listId}
        aria-label={t("colPlan")}
        disabled={disabled}
        data-placeholder={planName ? undefined : ""}
        className={cn(SELECT_TRIGGER_CLASS, "h-8 w-44 text-[13px]")}
        onClick={() => setUsed(true)}
        onKeyDown={(e) => {
          if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault();
            setUsed(true);
          }
        }}
      >
        <span>{planName ?? t("noPlan")}</span>
        <ChevronDownIcon aria-hidden className="size-4 opacity-60" />
      </button>
    );
  }
  return (
    <Select defaultOpen value={planId ?? undefined} disabled={disabled} onValueChange={onChange}>
      <SelectTrigger autoFocus className="h-8 w-44 text-[13px]" aria-label={t("colPlan")}>
        <SelectValue placeholder={t("noPlan")} />
      </SelectTrigger>
      <SelectContent>
        {plans.map((p) => (
          <SelectItem key={p.id} value={p.id}>
            {p.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function GrantCreditsForm({ companyId, onDone }: { companyId: string; onDone: () => void }) {
  const t = useTranslations("platform");
  const tErrors = useTranslations("errors");
  const [pending, startTransition] = useActionTransition();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const credits = Number(form.get("credits"));
        if (!Number.isFinite(credits) || credits <= 0) return;
        startTransition(async () => {
          const pool = form.get("pool") === "video" ? "video" : "standard";
          const result = await grantCreditsAction({ companyId, credits, note: String(form.get("note") ?? "") || undefined, pool });
          if (result.ok) {
            toast.success(t("granted"));
            onDone();
          } else toast.error(tErrors(result.error));
        });
      }}
    >
      <Field label={t("grantCreditsLabel")} htmlFor="grant-credits">
        <Input id="grant-credits" name="credits" type="number" min={1} required autoFocus />
      </Field>
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">{t("grantPool")}</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="pool" value="standard" defaultChecked className="accent-brand" />
            {t("grantPoolStandard")}
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="pool" value="video" className="accent-brand" />
            {t("grantPoolVideo")}
          </label>
        </div>
      </fieldset>
      <Field label={t("grantNote")} htmlFor="grant-note">
        <Input id="grant-note" name="note" maxLength={200} />
      </Field>
      <div className="flex justify-end">
        <SubmitButton pending={pending}>{t("grantCredits")}</SubmitButton>
      </div>
    </form>
  );
}
