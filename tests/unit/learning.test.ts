import { describe, expect, it } from "vitest";
import { attributesAfterEdit, decideFact, groundedInUserText, LEARN_FACTS_SYSTEM, normalizeSubjectKey, parseCandidateFacts, planWrite, type CandidateFact } from "@/modules/memory/learning";
import { needsSearch } from "@/modules/memory/server/gateway";
import { buildTurnContext } from "@/modules/conversations/system-prompt";
import type { KnowledgePassage } from "@/modules/memory/types";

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

describe("learning rules (Cendr Consciousness)", () => {
  it("normalises subject keys", () => {
    expect(normalizeSubjectKey("Contact: Jean Dupont")).toBe("contact:jean_dupont");
    expect(normalizeSubjectKey("Date de lancement !")).toBe("date_de_lancement");
    expect(normalizeSubjectKey("   ")).toBeNull();
  });

  it("reads the model's answer strictly; malformed items are dropped, one fact per key", () => {
    const facts = parseCandidateFacts(
      'Voici : [{"kind":"decision","key":"Hosting","title":"Hébergement","content":"UE.","stated_by":"user","about":"client","confidence":2,"attributes":{"amount":"15 000,50","date":"bad"}},{"title":""},{"key":"hosting","title":"Hébergement","content":"Europe.","stated_by":"user","about":"client"}]',
    );
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ key: "hosting", content: "Europe.", confidence: 0.5, statedBy: "user" });
    expect(parseCandidateFacts("not json")).toEqual([]);
    const [withAttributes] = parseCandidateFacts('[{"key":"budget","title":"B","content":"C","confidence":2,"attributes":{"amount":"15 000,50","date":"bad","due":"2027-01-31"}}]');
    expect(withAttributes.confidence).toBe(1);
    expect(withAttributes.attributes).toEqual({ amount: 15000.5, due: "2027-01-31" });
  });

  it("only the person writing is private: a client's contact person is about the client (found with a real model)", () => {
    expect(LEARN_FACTS_SYSTEM).toContain('"about": "client|writer|other"');
    expect(LEARN_FACTS_SYSTEM).toContain('a contact person at the client is "client"');
    const about = (value: string) => parseCandidateFacts(`[{"kind":"contact","key":"k","title":"T","content":"C","about":"${value}"}]`)[0].about;
    expect(about("client")).toBe("client");
    expect(about("writer")).toBe("person");
    expect(about("person")).toBe("person"); // older wording: still kept private
    expect(about("other")).toBe("other");
  });

  it("a key built from a Hide placeholder gets the real value back (found with a real model)", () => {
    const names = new Map([["[PERSON_1]", "Jean Dupont"]]);
    const restore = (t: string) => t.replace(/\[[A-Z]+_\d+\]/g, (p) => names.get(p) ?? p);
    const parse = (key: string) => parseCandidateFacts(`[{"kind":"contact","key":"${key}","title":"Contact","content":"[PERSON_1], directeur marketing.","about":"client"}]`, restore)[0];
    expect(parse("contact:person_1").key).toBe("contact:jean_dupont");
    expect(parse("contact_PERSON_1").key).toBe("contact_jean_dupont");
    expect(parse("contact:person_1").content).toBe("Jean Dupont, directeur marketing.");
    // Unknown to this conversation: left as it is (never guessed).
    expect(parse("contact:person_2").key).toBe("contact:person_2");
  });

  it("a new value may name the value it replaces without being taken as made up (found with a real model)", () => {
    const update = fact({ content: "Le budget d'Atlas passe à 18 000 €, en remplacement des 15 000 € précédemment indiqués.", attributes: { amount: 18000 } });
    const known = [{ id: "k", key: "budget", title: "Budget", content: "Le budget d'Atlas est de 15 000 €.", attributes: { amount: 15000 } }];
    expect(decideFact(update, "Mise à jour : le budget d'Atlas passe à 18 000 €.", known)).toBe("learn");
    expect(decideFact(update, "Mise à jour : le budget d'Atlas passe à 18 000 €.")).toBe("confirm");
    // Another subject's figure is still not allowed in.
    expect(decideFact(fact({ key: "launch_budget", content: "15 000 € pour le lancement." }), "budget 18 000 €", known)).toBe("confirm");
  });

  it("a key fact that replaced an older value says so to the model (not a mistake, a change)", () => {
    const passage: KnowledgePassage = {
      position: 1, sourceType: "memory_entry", id: "e", documentId: null, spaceId: "s", spaceKind: "client", clientName: "Atlas",
      title: "Budget", content: "Le budget d'Atlas passe à 18 000 €.", page: null, charStart: null, charEnd: null,
      sourceDate: "2026-11-07", reason: "brief", kind: "fact", replaced: { content: "Le budget d'Atlas est de 15 000 €.", on: "2026-11-07" },
    };
    const prompt = buildTurnContext({ knowledge: [passage] })!;
    expect(prompt).toContain("This replaced on 2026-11-07 an earlier value, no longer true");
    expect(prompt).toContain("15 000 €");
    expect(prompt).toContain("it was not a mistake");
  });

  it("a fact said by the person must be grounded in their message", () => {
    expect(groundedInUserText(fact({}), "Budget validé : 15 000 € pour Atlas")).toBe(true);
    expect(groundedInUserText(fact({ content: "Le budget est de 50 000 €." }), "Budget validé : 15 000 €")).toBe(false);
    expect(groundedInUserText(fact({ content: "Contact : Jean Dupont.", attributes: { person: "Jean Dupont" } }), "parle à Marie Curie")).toBe(false);
  });

  it("decides: learned, to confirm, private or dropped", () => {
    expect(decideFact(fact({}), "budget 15 000 €")).toBe("learn");
    expect(decideFact(fact({ statedBy: "assistant" }), "budget 15 000 €")).toBe("confirm");
    expect(decideFact(fact({ confidence: 0.4 }), "budget 15 000 €")).toBe("confirm");
    expect(decideFact(fact({ about: "person" }), "budget 15 000 €")).toBe("private");
    expect(decideFact(fact({ about: "other" }), "budget 15 000 €")).toBe("drop");
  });

  it("a new value supersedes; the same fact only confirms; a different subject is added", () => {
    const known = [{ id: "old", key: "budget", title: "Budget", content: "Le budget validé est de 15 000 €.", attributes: { amount: 15000 } }];
    expect(planWrite(fact({ content: "Le budget est de 18 000 €.", attributes: { amount: 18000 } }), known)).toEqual({ action: "supersede", existingId: "old" });
    expect(planWrite(fact({ content: "Le budget est de 18 000 €." }), known)).toEqual({ action: "supersede", existingId: "old" });
    expect(planWrite(fact({ content: "Budget validé : 15 000 €.", attributes: { amount: 15000 } }), known)).toEqual({ action: "confirm", existingId: "old" });
    expect(planWrite(fact({ key: "launch_date", content: "Lancement le 12 mars." }), known)).toEqual({ action: "insert" });
  });

  it("skips the search for greetings and thanks", () => {
    expect(needsSearch("merci beaucoup")).toBe(false);
    expect(needsSearch("Quel est le budget ?")).toBe(true);
  });
});

describe("learning: opposites and claims (security review of Conscience, 2026-12-23)", () => {
  const base = { kind: "preference" as const, title: "Rapports", statedBy: "user" as const, about: "client" as const, confidence: 0.9, attributes: {}, effectiveDate: null };
  const wants = "Atlas veut recevoir des rapports hebdomadaires détaillés sur chaque projet en cours.";
  const nolonger = "Atlas ne veut plus recevoir des rapports hebdomadaires détaillés sur chaque projet en cours.";
  const known = [{ id: "k", key: "preference:reports", title: "Rapports", content: wants, attributes: {}, kind: "preference" }];

  it("a preference turned around replaces the old one; it is not taken for a repeat", () => {
    expect(planWrite({ ...base, key: "preference:reports", content: nolonger }, known)).toEqual({ action: "supersede", existingId: "k" });
    expect(planWrite({ ...base, key: "preference:other", content: nolonger }, known)).toMatchObject({ action: "conflict", existingId: "k" });
    expect(planWrite({ ...base, key: "preference:reports", content: wants }, known)).toEqual({ action: "confirm", existingId: "k" });
  });

  it("a fact with nothing of the message in it waits for a yes, even when the model says the person stated it", () => {
    const claim = { ...base, key: "mood", title: "Satisfaction", content: "Atlas est mécontent de nos services." };
    expect(decideFact(claim, "Que sait-on d'Atlas avant le rendez-vous de lundi ?", [], "Atlas")).toBe("confirm");
    // Reworded, but really said: still learned by itself.
    expect(decideFact({ ...base, kind: "decision", key: "decision:hosting", title: "Hébergeur", content: "Atlas a choisi OVH comme hébergeur." }, "Finalement Atlas part sur OVH", [], "Atlas")).toBe("learn");
  });
});

describe("learning: changes that were lost, figures that were not said (flaw hunt, 2026-12-23)", () => {
  const nathalie = { id: "n", key: "contact:nathalie_dupont", title: "Nathalie Dupont", content: "Nathalie Dupont est la directrice financière, 06 11 22 33 44.", attributes: { person: "Nathalie Dupont", role: "directrice financière" }, kind: "contact" };
  const contact = (content: string, attributes = {}) => fact({ kind: "contact", key: nathalie.key, title: "Nathalie Dupont", content, attributes: { person: "Nathalie Dupont", ...attributes } });

  it("anything new about a known person replaces what was known: it is not a repeat because the person is the same", () => {
    for (const content of ["Nathalie Dupont a quitté l'entreprise.", "Nathalie Dupont n'est plus notre contact.", "Nathalie Dupont : nouveau numéro, 06 99 88 77 66."])
      expect(planWrite(contact(content), [nathalie]), content).toEqual({ action: "supersede", existingId: "n" });
    expect(planWrite(contact("Nathalie Dupont est la directrice générale, 06 11 22 33 44.", { role: "directrice générale" }), [nathalie])).toEqual({ action: "supersede", existingId: "n" });
    expect(planWrite(contact(nathalie.content, { role: "Directrice financière" }), [nathalie])).toEqual({ action: "confirm", existingId: "n" });
  });

  it("the same amount with the contrary said of it is a change", () => {
    const known = [{ id: "b", key: "budget", title: "Budget", content: "Le budget de 48 000 € est validé.", attributes: { amount: 48000 } }];
    expect(planWrite(fact({ content: "Le budget de 48 000 € n'est pas validé.", attributes: { amount: 48000 } }), known)).toEqual({ action: "supersede", existingId: "b" });
  });

  it("figures are compared as values: a digit in common proves nothing, another way of writing does", () => {
    const says = (content: string, message: string, attributes = {}) => groundedInUserText(fact({ content, attributes }), message);
    expect(says("Le budget est de 52 000 €.", "Nous avons 2 projets avec Atlas")).toBe(false);
    expect(says("Le budget est de 52 000 €.", "Le budget est de 152 000 €")).toBe(false);
    for (const written of ["52 000 €", "52000 euros", "52.000 €", "52 k€", "52 000,00 €", "52K"]) expect(says("Le budget est de 52 000 €.", `Budget : ${written}`, { amount: 52000 }), written).toBe(true);
    expect(says("Budget de 1 500 000 €.", "on part sur 1,5 M€")).toBe(true);
    expect(says("Livraison le 2027-03-12.", "livraison le 12/03/2027")).toBe(true);
    expect(says("La salle fait 12 mètres.", "la salle fait 12 m de long")).toBe(true);
    expect(says("Son numéro : +33 6 11 22 33 44.", "appelez le 06 11 22 33 44")).toBe(true);
  });

  it("a fact the model turned around waits for a yes", () => {
    const wants = fact({ kind: "preference", key: "reports", title: "Rapports", content: "Le client veut des rapports détaillés.", attributes: {} });
    expect(decideFact(wants, "Le client ne veut plus de rapports détaillés.")).toBe("confirm");
    expect(decideFact(wants, "Le client veut des rapports détaillés.")).toBe("learn");
  });

  it("an entry edited by hand keeps behind it only the values its text still says", () => {
    const attributes = { amount: 48000, currency: "EUR", person: "Nathalie Dupont", due: "2027-03-12", done: false };
    const before = "Budget 48 000 €, validé par Nathalie Dupont pour le 12 mars.";
    expect(attributesAfterEdit(attributes, before, "Budget 52 000 €, validé par Nathalie Dupont pour le 12 mars.")).toEqual({ person: "Nathalie Dupont", done: false });
    expect(attributesAfterEdit(attributes, before, "Le budget de 48 000 € est validé par Nathalie Dupont pour le 12 mars.")).toEqual(attributes);
    expect(attributesAfterEdit(attributes, before, "Budget abandonné.")).toEqual({ done: false });
  });
});
