import { describe, expect, it } from "vitest";
import { keyFamily } from "@/modules/memory/compare";
import { freshness, STALE_AFTER_DAYS } from "@/modules/memory/freshness";
import { FACT_KINDS, LEARN_FACTS_SYSTEM, parseCandidateFacts, planWrite, type CandidateFact, type KnownFact } from "@/modules/memory/learning";
import { classifyPair, identical, orderedPair, type PairEntry } from "@/modules/memory/maintenance-rules";

/**
 * Consciousness 2.0 (Missions 11–12): kinds, freshness, contradictions at write time and the maintenance's
 * duplicate / contradiction flags. Pure rules; the database side is in tests/integration/consciousness-2.test.ts.
 */

const fact = (o: Partial<CandidateFact>): CandidateFact => ({
  kind: "fact",
  key: "budget",
  title: "Budget",
  content: "Le budget est de 15 000 €.",
  statedBy: "user",
  about: "client",
  confidence: 0.9,
  attributes: {},
  effectiveDate: null,
  ...o,
});
const known = (o: Partial<KnownFact>): KnownFact => ({ id: "k", key: "budget", title: "Budget", content: "Le budget validé est de 15 000 €.", attributes: { amount: 15000 }, kind: "fact", effectiveAt: null, ...o });
const entry = (o: Partial<PairEntry>): PairEntry => ({ id: "a", kind: "note", key: null, title: "", content: "", attributes: {}, ...o });

describe("kinds: tasks and deadlines", () => {
  it("are learned kinds, with a task's state", () => {
    expect(FACT_KINDS).toEqual(expect.arrayContaining(["decision", "task", "deadline"]));
    expect(LEARN_FACTS_SYSTEM).toContain("task:send_proposal");
    expect(LEARN_FACTS_SYSTEM).toContain('"done": true or false');
    const [task] = parseCandidateFacts('[{"kind":"task","key":"task:send_proposal","title":"Envoyer la proposition","content":"Olivier envoie la proposition avant le 12 mars.","stated_by":"user","about":"client","attributes":{"owner":"Olivier","due":"2027-03-12","done":"false"}}]');
    expect(task).toMatchObject({ kind: "task", attributes: { owner: "Olivier", due: "2027-03-12", done: false } });
    expect(parseCandidateFacts('[{"kind":"deadline","key":"deadline:tender","title":"Appel d\'offres","content":"Réponse avant le 3 mars.","attributes":{"due":"2027-03-03","done":true}}]')[0]).toMatchObject({ kind: "deadline", attributes: { done: true } });
  });

  it("a task done replaces the task to do (same subject); the same state again only confirms it", () => {
    const open = known({ id: "t", key: "task:send_proposal", kind: "task", title: "Envoyer la proposition", content: "Envoyer la proposition avant le 12 mars.", attributes: { due: "2027-03-12", done: false } });
    const done = fact({ kind: "task", key: "task:send_proposal", title: "Envoyer la proposition", content: "La proposition a été envoyée.", attributes: { due: "2027-03-12", done: true } });
    expect(planWrite(done, [open])).toEqual({ action: "supersede", existingId: "t" });
    expect(planWrite({ ...done, attributes: { due: "2027-03-12", done: false }, content: "Envoyer la proposition avant le 12 mars." }, [open])).toEqual({ action: "confirm", existingId: "t" });
  });

  it("a short sentence with one word changed is a change, not a repeat", () => {
    const pref = known({ id: "p", key: "preference:report_format", kind: "preference", content: "Atlas préfère des rapports courts.", attributes: {} });
    expect(planWrite(fact({ kind: "preference", key: "preference:report_format", content: "Atlas préfère des rapports longs.", attributes: {} }), [pref])).toEqual({ action: "supersede", existingId: "p" });
    expect(planWrite(fact({ kind: "preference", key: "preference:report_format", content: "Atlas préfère des rapports courts.", attributes: {} }), [pref])).toEqual({ action: "confirm", existingId: "p" });
  });

  it("a deadline brought forward is an update, not an older value", () => {
    const later = known({ id: "d", key: "deadline:tender", kind: "deadline", content: "Réponse à l'appel d'offres avant le 15 mars.", attributes: { due: "2027-03-15" }, effectiveAt: "2027-03-15T00:00:00Z" });
    expect(planWrite(fact({ kind: "deadline", key: "deadline:tender", content: "Réponse avant le 1er mars.", attributes: { due: "2027-03-01" }, effectiveDate: "2027-03-01" }), [later])).toEqual({ action: "supersede", existingId: "d" });
  });
});

describe("contradictions at write time: shown to a person, never overwritten", () => {
  it("a newer value for the same subject still replaces the older one (unchanged rule)", () => {
    expect(planWrite(fact({ content: "Le budget est de 18 000 €.", attributes: { amount: 18000 } }), [known({})])).toEqual({ action: "supersede", existingId: "k" });
  });

  it("an older value than the current one (dated before it) is a contradiction", () => {
    const current = known({ effectiveAt: "2026-11-10T00:00:00Z" });
    expect(planWrite(fact({ content: "Le budget était de 12 000 € en 2025.", attributes: { amount: 12000 }, effectiveDate: "2025-06-01" }), [current])).toEqual({
      action: "conflict",
      existingId: "k",
      reason: "older_value",
    });
    // Dated after: an update.
    expect(planWrite(fact({ content: "Le budget est de 18 000 €.", attributes: { amount: 18000 }, effectiveDate: "2026-12-01" }), [current]).action).toBe("supersede");
  });

  it("the same kind of subject under another key with another value is a contradiction", () => {
    const decision = known({ id: "h", key: "decision:hosting_provider", kind: "decision", title: "Hébergement", content: "Hébergement chez OVH, décidé le 3 mai.", attributes: { date: "2026-05-03" } });
    const other = fact({ kind: "decision", key: "decision:hosting", title: "Hébergement", content: "Hébergement chez Scaleway, décidé le 9 juin.", attributes: { date: "2026-06-09" } });
    expect(planWrite(other, [decision])).toEqual({ action: "conflict", existingId: "h", reason: "similar_values" });
    expect(planWrite(fact({ key: "budget_annuel", content: "Budget annuel : 52 000 €.", attributes: { amount: 52000 } }), [known({})])).toMatchObject({ action: "conflict", reason: "similar_values" });
    // One subject, one decision at a time: another decision of the same family, even without figures.
    const scaleway = known({ id: "s", key: "decision:hosting_provider", kind: "decision", title: "Hébergement", content: "Décision : hébergement chez Scaleway.", attributes: {} });
    expect(planWrite(fact({ kind: "decision", key: "decision:hosting", title: "Hébergement", content: "Décision : hébergement chez OVH.", attributes: {} }), [scaleway])).toMatchObject({ action: "conflict", existingId: "s" });
    // The same decision said again only confirms it.
    expect(planWrite(fact({ kind: "decision", key: "decision:hosting", title: "Hébergement", content: "Décision : hébergement chez Scaleway.", attributes: {} }), [scaleway])).toEqual({ action: "confirm", existingId: "s" });
  });

  it("not a contradiction: another subject, two people, or no values to compare", () => {
    expect(planWrite(fact({ key: "launch_date", content: "Lancement le 12 mars." }), [known({})])).toEqual({ action: "insert" });
    const jean = known({ id: "c", key: "contact:jean_dupont", kind: "contact", content: "Jean Dupont, directeur marketing.", attributes: { person: "Jean Dupont" } });
    expect(planWrite(fact({ kind: "contact", key: "contact:jean_martin", content: "Jean Martin, acheteur.", attributes: { person: "Jean Martin" } }), [jean])).toEqual({ action: "insert" });
    const tone = known({ id: "p", key: "preference:report_format", kind: "preference", content: "Atlas préfère des rapports courts.", attributes: {} });
    expect(planWrite(fact({ kind: "preference", key: "preference:report_day", content: "Atlas veut ses rapports le lundi.", attributes: {} }), [tone])).toEqual({ action: "insert" });
  });

  it("key families", () => {
    expect(keyFamily("decision:hosting_provider")).toBe("decision:hosting");
    expect(keyFamily("budget_annuel")).toBe("budget");
    expect(keyFamily("budget")).toBe("budget");
  });
});

describe("freshness", () => {
  const now = new Date("2026-11-29T12:00:00Z");
  const days = (n: number) => new Date(now.getTime() - n * 24 * 3600_000).toISOString();

  it("a fact not changed nor confirmed for longer than its kind allows is stale; a confirmation refreshes it", () => {
    expect(freshness({ kind: "fact", updatedAt: days(STALE_AFTER_DAYS.fact + 1) }, now).stale).toBe(true);
    expect(freshness({ kind: "fact", updatedAt: days(STALE_AFTER_DAYS.fact - 1) }, now).stale).toBe(false);
    const confirmed = freshness({ kind: "fact", updatedAt: days(400), confirmedAt: days(3) }, now);
    expect(confirmed).toMatchObject({ stale: false, freshAt: days(3), ageDays: 3 });
  });

  it("decisions, deadlines and notes are dated: they never go stale", () => {
    for (const kind of ["decision", "deadline", "note"]) expect(freshness({ kind, updatedAt: days(2000) }, now).stale).toBe(false);
  });

  it("a task past its due date and not done is overdue; done, or confirmed today, it is not", () => {
    expect(freshness({ kind: "task", updatedAt: days(10), attributes: { due: "2026-11-20" } }, now)).toMatchObject({ overdue: true, stale: true });
    expect(freshness({ kind: "task", updatedAt: days(10), attributes: { due: "2026-11-20", done: true } }, now).overdue).toBe(false);
    expect(freshness({ kind: "task", updatedAt: days(10), confirmedAt: days(0.5), attributes: { due: "2026-11-20" } }, now).overdue).toBe(false);
  });

  it("past its valid-until date: expired, not stale", () => {
    expect(freshness({ kind: "fact", updatedAt: days(400), expiresAt: days(1) }, now)).toMatchObject({ expired: true, stale: false });
  });
});

describe("maintenance flags: duplicates and contradictions between two current entries", () => {
  it("two current values for one subject are a contradiction; the same value twice is a duplicate", () => {
    const a = entry({ id: "a", kind: "fact", key: "contract_end", title: "Fin de contrat", content: "Le contrat se termine le 30 juin." });
    expect(classifyPair(a, entry({ id: "b", kind: "fact", key: "contract_end", title: "Fin de contrat", content: "Le contrat se termine le 31 décembre." }), 0.9)).toEqual({ kind: "contradiction", reason: "same_subject" });
    expect(classifyPair(a, entry({ id: "b", kind: "fact", key: "contract_end", title: "Fin du contrat", content: "Le contrat se termine le 30 juin." }), 0.99)).toEqual({ kind: "duplicate", reason: "same_content" });
  });

  it("close entries of one kind whose values differ are a contradiction", () => {
    expect(
      classifyPair(entry({ content: "Atlas : budget annuel validé de 48 000 euros.", title: "Budget Atlas" }), entry({ id: "b", content: "Atlas : budget annuel validé de 52 000 euros.", title: "Budget Atlas" }), 0.97),
    ).toEqual({ kind: "contradiction", reason: "similar_values" });
  });

  it("the same thing written twice is a duplicate", () => {
    expect(
      classifyPair(entry({ title: "Rapports", content: "Atlas préfère des rapports hebdomadaires courts, envoyés le lundi." }), entry({ id: "b", title: "Rapports", content: "Atlas préfère des rapports hebdomadaires courts, envoyés le lundi !" }), 0.99),
    ).toEqual({ kind: "duplicate", reason: "same_content" });
    expect(classifyPair(entry({ content: "Remise maximale : 12 % pour les Ventes." }), entry({ id: "b", content: "Les Ventes accordent une remise maximale de 12 %." }), 0.96)).toEqual({ kind: "duplicate", reason: "same_content" });
  });

  it("related but different: no flag (two people, two texts without values, different topics)", () => {
    expect(classifyPair(entry({ kind: "contact", content: "Jean Dupont, 06 12 34 56 78." }), entry({ id: "b", kind: "contact", content: "Jean Martin, 06 98 76 54 32." }), 0.93)).toBeNull();
    expect(classifyPair(entry({ content: "Atlas préfère des rapports courts." }), entry({ id: "b", content: "Atlas aime les réunions courtes le matin." }), 0.91)).toBeNull();
    expect(classifyPair(entry({ content: "Le stand du salon de Lyon porte le numéro 42." }), entry({ id: "b", content: "Budget du salon : 3 000 €." }), 0.9)).toBeNull();
  });

  it("orders a pair like the database (entry_a < entry_b)", () => {
    expect(orderedPair("b0000000-0000-0000-0000-000000000000", "a0000000-0000-0000-0000-000000000000")).toEqual([
      "a0000000-0000-0000-0000-000000000000",
      "b0000000-0000-0000-0000-000000000000",
    ]);
  });
});

describe("maintenance: the contrary is a contradiction, not a duplicate", () => {
  it("the same sentence with and without a no", () => {
    expect(classifyPair(entry({ title: "Rapports", content: "Atlas veut des rapports courts chaque lundi matin." }), entry({ id: "b", title: "Rapports", content: "Atlas ne veut pas des rapports courts chaque lundi matin." }), 0.97)).toEqual({ kind: "contradiction", reason: "similar_values" });
  });
});

describe("identical entries: the only ones put together without asking", () => {
  it("same words whatever the case, accents, punctuation; never one word, one figure or one kind apart", () => {
    const a = entry({ kind: "preference", content: "Vega préfère le téléphone, le matin." });
    expect(identical(a, entry({ id: "b", kind: "preference", content: "vega prefere le téléphone le matin" }))).toBe(true);
    expect(identical(a, entry({ id: "b", kind: "preference", content: "Vega préfère le téléphone le soir." }))).toBe(false);
    expect(identical(a, entry({ id: "b", kind: "fact", content: "Vega préfère le téléphone, le matin." }))).toBe(false);
    expect(identical(entry({ content: "Remise de 10 %" }), entry({ id: "b", content: "Remise de 1,0 %" }))).toBe(false);
    expect(identical(entry({ content: "Remise", attributes: { amount: 1 } }), entry({ id: "b", content: "Remise", attributes: { amount: 2 } }))).toBe(false);
    expect(identical(entry({ content: "…" }), entry({ id: "b", content: "!" }))).toBe(false);
  });

  it("the same words filed under two titles, two subjects or two states say two things (flaw hunt, 2026-12-23)", () => {
    const at = (title: string, over = {}) => entry({ title, key: null, content: "12 rue des Lilas, 69003 Lyon", ...over });
    expect(identical(at("Adresse de livraison"), at("Adresse de facturation", { id: "b" }))).toBe(false);
    expect(identical(at("Adresse", { key: "delivery_address" }), at("Adresse", { id: "b", key: "billing_address" }))).toBe(false);
    expect(identical(at("Adresse", { key: "address" }), at("adresse", { id: "b" }))).toBe(true);
    const done = entry({ kind: "task", content: "Envoyer le devis", attributes: { done: true } });
    expect(identical(done, entry({ id: "b", kind: "task", content: "Envoyer le devis" }))).toBe(false);
  });
});
