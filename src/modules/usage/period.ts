/** Usage periods are calendar months in UTC, like monthly credits ("2026-10"). */

/** The current month and the ones before it, newest first. */
export function recentMonths(count: number, now = new Date()): string[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

/** The chosen month among `months` (the first one when the choice is not offered), with its bounds. */
export function monthRange(chosen: unknown, months: string[]): { key: string; from: Date; to: Date; current: boolean } {
  const key = typeof chosen === "string" && months.includes(chosen) ? chosen : months[0];
  const [y, m] = key.split("-").map(Number);
  return { key, from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1)), current: key === months[0] };
}

/** Every day of the month as "YYYY-MM-DD", for charts that show days without activity too. */
export function daysOf(from: Date, to: Date): string[] {
  return Array.from({ length: Math.round((to.getTime() - from.getTime()) / 86_400_000) }, (_, i) =>
    new Date(from.getTime() + i * 86_400_000).toISOString().slice(0, 10),
  );
}

/**
 * "Personnes actives" on the Usage page, counted on one population: people of the team today who used
 * the AI in the period (never more than the team), and apart those who did but no longer have access
 * (deactivated or gone). Usage without a person (an account deleted since) is not a person.
 */
export function activePeople(byUser: { user_id: string | null }[], members: { userId: string; status: string }[]): { inTeam: number; former: number; team: number } {
  const team = new Set(members.filter((m) => m.status === "active").map((m) => m.userId));
  const users = new Set(byUser.flatMap((r) => (r.user_id ? [r.user_id] : [])));
  const inTeam = [...users].filter((id) => team.has(id)).length;
  return { inTeam, former: users.size - inTeam, team: team.size };
}
