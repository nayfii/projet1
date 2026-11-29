import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { CalendarClockIcon } from "lucide-react";

/**
 * Shown on every page of the member app and the administration while the company's deletion is scheduled
 * (Mission 07 part 2): when it happens and why the AI and connected apps stopped. The Owner gets the way back.
 * A server component (nothing to load in the browser); the strip is there from the first frame, never animated in.
 */
export async function CompanyDeletionBanner({ dueAt, owner }: { dueAt: string | null | undefined; owner: boolean }) {
  if (!dueAt) return null;
  const t = await getTranslations("dataRights.banner");
  const format = await getFormatter();
  return (
    <div role="status" data-testid="deletion-banner" className="mx-4 mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-warning-soft px-4 py-2.5 text-[13px] md:mx-6">
      <CalendarClockIcon className="size-4 shrink-0 text-warning" aria-hidden />
      <span className="min-w-0 flex-1">{t("body", { date: format.dateTime(new Date(dueAt), { dateStyle: "long" }) })}</span>
      {owner ? (
        <Link href="/admin/company" className="font-medium underline-offset-4 hover:underline">
          {t("owner")}
        </Link>
      ) : null}
    </div>
  );
}
