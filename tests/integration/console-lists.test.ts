import { beforeAll, describe, expect, it } from "vitest";
import { createCompany, createUser, makePlatformAdmin, sql, type TestUser } from "../helpers/supabase";

/**
 * Mission 28 pass 2 (docs/PERFORMANCE_BASELINE.md §7.18, migration 20261130600001): our console reads its companies a
 * page at a time with the search in the database (`platform_companies_page`, over `platform_list_companies`), and the
 * credits of the companies shown only (`platform_company_credits_of`). Only our team may call them; a company's people
 * get an error, not an empty answer; the columns are metadata (names, plans, counts, credits), never content; the
 * search is literal (LIKE's wildcards typed by a person match themselves).
 */
let platform: TestUser, owner: TestUser, other: TestUser, third: TestUser;
let company: string, otherCompany: string;
const run = Date.now().toString(36);

beforeAll(async () => {
  [platform, owner, other, third] = await Promise.all([
    createUser("lists-platform", "Platform"),
    createUser("lists-owner", "Owner"),
    createUser("lists-other", "Other"),
    createUser("lists-third", "Third"),
  ]);
  await makePlatformAdmin(platform);
  company = await createCompany(owner, `Liste ${run} 100% Bio`);
  otherCompany = await createCompany(other, `Liste ${run} Atelier_Nord`);
  // What "Atelier_Nord" would match if "_" were a wildcard.
  await createCompany(third, `Liste ${run} AtelierXNord`);
});

describe("our console's companies, page by page", () => {
  it("pages the list newest first with the number of matching companies, searched by name or Owner e-mail", async () => {
    const { data: page, error } = await platform.client.rpc("platform_companies_page", { p_query: `Liste ${run}`, p_limit: 2, p_offset: 0 });
    expect(error).toBeNull();
    expect(page).toHaveLength(2);
    expect(page![1].id).toBe(otherCompany);
    expect(Number(page![0].total)).toBe(3);
    const last = await platform.client.rpc("platform_companies_page", { p_query: `Liste ${run}`, p_limit: 2, p_offset: 2 });
    expect(last.data!.map((r) => r.id)).toEqual([company]);
    // By the Owner's e-mail.
    const byEmail = await platform.client.rpc("platform_companies_page", { p_query: owner.email, p_limit: 50 });
    expect(byEmail.data!.map((r) => r.id)).toEqual([company]);
    // Without a search: the newest companies, and every company counted (others may be created meanwhile).
    const [{ n }] = await sql<{ n: number }>("select count(*)::int as n from public.companies");
    const all = await platform.client.rpc("platform_companies_page", { p_limit: 5 });
    expect(all.data).toHaveLength(5);
    expect(Number(all.data![0].total)).toBeGreaterThanOrEqual(n);
    // Metadata only.
    expect(Object.keys(all.data![0]).sort()).toEqual(
      ["active_seats", "created_at", "deletion_due_at", "id", "name", "owner_email", "pending_invitations", "plan_id", "plan_name", "seat_limit", "status", "total"].sort(),
    );
  });

  it("matches what a person types literally (a % or a _ is not a wildcard)", async () => {
    const percent = await platform.client.rpc("platform_companies_page", { p_query: "100%", p_limit: 50 });
    expect(percent.data!.map((r) => r.id)).toContain(company);
    expect(percent.data!.every((r) => r.name.includes("100%"))).toBe(true);
    const underscore = await platform.client.rpc("platform_companies_page", { p_query: `${run} Atelier_Nord`, p_limit: 50 });
    expect(underscore.data!.map((r) => r.id)).toEqual([otherCompany]);
    const none = await platform.client.rpc("platform_companies_page", { p_query: `${run}%%%zz`, p_limit: 50 });
    expect(none.data).toEqual([]);
  });

  it("reads this month's credits of the companies asked for only", async () => {
    const { data, error } = await platform.client.rpc("platform_company_credits_of", { p_companies: [company, otherCompany] });
    expect(error).toBeNull();
    expect(data!.map((r) => r.company_id).sort()).toEqual([company, otherCompany].sort());
    expect(Object.keys(data![0]).sort()).toEqual(["company_id", "credit_limit", "credits_used", "estimated_cost_usd", "granted", "requests"]);
    // The former function still answers for every company (it calls the new one).
    const every = await platform.client.rpc("platform_company_credits").in("company_id", [company]);
    expect(every.data!.map((r) => r.company_id)).toEqual([company]);
    expect(Number(every.data![0].credit_limit)).toBe(Number(data!.find((r) => r.company_id === company)!.credit_limit));
  });

  it("refuses a company's people, whatever they ask", async () => {
    for (const user of [owner, other]) {
      const page = await user.client.rpc("platform_companies_page", { p_query: `Liste ${run}`, p_limit: 50 });
      expect(page.error).not.toBeNull();
      expect(page.data).toBeNull();
      const credits = await user.client.rpc("platform_company_credits_of", { p_companies: [company] });
      expect(credits.error).not.toBeNull();
      expect(credits.data).toBeNull();
    }
  });
});
