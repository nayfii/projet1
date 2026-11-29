import { describe, expect, it } from "vitest";
import { keywordQuery, keywordTerms, searchStem } from "@/modules/memory/keywords";
import { matchedTerms, originOf, PER_DOCUMENT, rerank, type RankCandidate } from "@/modules/memory/rerank";
import { citedPositions, toSourceProofs } from "@/modules/memory/citations";
import type { KnowledgePassage } from "@/modules/memory/types";

/**
 * Consciousness 2.0 (Mission 13): the deterministic rerank and "why was this used". Pure; the database's
 * hybrid search is covered by tests/integration/consciousness-2.test.ts and measured by consciousness-eval.
 */

const now = new Date("2026-11-29T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 24 * 3600_000).toISOString();
let n = 0;
const candidate = (o: Partial<RankCandidate>): RankCandidate => ({
  id: `c${++n}`,
  sourceType: "memory_entry",
  documentId: null,
  title: "",
  content: "",
  score: 0.03,
  meaningRank: 1,
  wordsRank: 1,
  similarity: 0.8,
  kind: "note",
  confidence: null,
  origin: "manual",
  freshAt: daysAgo(5),
  validUntil: null,
  ...o,
});

describe("words of a question, matched like the database", () => {
  it("keeps significant words and their search form", () => {
    expect(keywordTerms("Quel est le budget annuel validé d'Atlas ?")).toEqual(["budget", "annuel", "valide", "atlas"]);
    expect(keywordQuery("Quel est le budget annuel ?")).toBe("budget or annuel");
    expect(searchStem("renouvellement")).toBe("renouve");
    expect(searchStem("2027")).toBe("2027");
  });

  it("a word also matches its longer forms (plural, verb forms); numbers match whole", () => {
    expect(matchedTerms(["rapport", "renouvellement", "2027"], "Rapports hebdomadaires ; contrat renouvelé jusqu'en 2027.")).toEqual(["rapport", "renouvellement", "2027"]);
    expect(matchedTerms(["2027"], "Échéance 20270")).toEqual([]);
  });
});

describe("rerank", () => {
  it("prefers the passage holding more of the question's words when the database scores are close", () => {
    const partial = candidate({ title: "Budget", content: "Le budget marketing est en cours de discussion.", score: 0.0328 });
    const full = candidate({ title: "Budget", content: "Le budget annuel validé est de 48 000 euros.", score: 0.0322 });
    const ranked = rerank([partial, full], "Quel est le budget annuel validé ?", { limit: 2, now });
    expect(ranked.map((r) => r.candidate.id)).toEqual([full.id, partial.id]);
    // Disabled: the database's order (the measured baseline), the same reasons.
    expect(rerank([partial, full], "Quel est le budget annuel validé ?", { limit: 2, now, enabled: false }).map((r) => r.candidate.id)).toEqual([partial.id, full.id]);
  });

  it("a stale fact and a low-confidence learned fact weigh less than a fresh one written by a person", () => {
    const old = candidate({ kind: "fact", content: "Réunion mensuelle avec Atlas le premier lundi.", freshAt: daysAgo(400), score: 0.033 });
    const unsure = candidate({ kind: "fact", origin: "auto", confidence: 0.4, content: "Réunion mensuelle avec Atlas le premier jeudi.", score: 0.033 });
    const fresh = candidate({ kind: "fact", content: "Réunion mensuelle avec Atlas le premier mardi.", freshAt: daysAgo(3), score: 0.032 });
    const ranked = rerank([old, unsure, fresh], "Quand a lieu la réunion mensuelle avec Atlas ?", { limit: 3, now });
    expect(ranked[0].candidate.id).toBe(fresh.id);
    expect(ranked.find((r) => r.candidate.id === old.id)!.why.stale).toBe(true);
    expect(ranked.find((r) => r.candidate.id === unsure.id)!.why).toMatchObject({ origin: "learned", confidence: 0.4 });
  });

  it("keeps at most a few passages of one document unless nothing else is left", () => {
    const doc = Array.from({ length: 5 }, (_, i) => candidate({ sourceType: "document_chunk", documentId: "d1", origin: "document", content: `Procédure étape ${i} notes de frais`, score: 0.05 - i * 0.001 }));
    const other = candidate({ content: "Les notes de frais sont remboursées le 5.", score: 0.02 });
    const ranked = rerank([...doc, other], "notes de frais", { limit: 4, now });
    expect(ranked.filter((r) => r.candidate.documentId === "d1")).toHaveLength(PER_DOCUMENT);
    expect(ranked.map((r) => r.candidate.id)).toContain(other.id);
    expect(rerank(doc, "notes de frais", { limit: 5, now })).toHaveLength(5);
  });

  it("only reorders what it was given: never adds a passage", () => {
    const given = [candidate({ content: "A" }), candidate({ content: "B" }), candidate({ content: "C" })];
    const ranked = rerank(given, "anything at all", { limit: 10, now });
    expect(ranked.map((r) => r.candidate.id).sort()).toEqual(given.map((g) => g.id).sort());
    expect(rerank([], "x", { limit: 6, now })).toEqual([]);
  });

  it("says why: how it matched, the words found, freshness, origin", () => {
    const [both] = rerank([candidate({ content: "Budget annuel validé : 48 000 €." })], "budget annuel", { limit: 1, now });
    expect(both.why).toMatchObject({ via: "both", terms: ["budget", "annuel"], stale: false, origin: "person", confidence: null });
    const [meaning] = rerank([candidate({ wordsRank: null, content: "Enveloppe financière de l'année." })], "budget annuel", { limit: 1, now });
    expect(meaning.why).toMatchObject({ via: "meaning", terms: [] });
    const [words] = rerank([candidate({ meaningRank: null, similarity: null, sourceType: "document_chunk", origin: "document", documentId: "d", content: "budget" })], "budget", { limit: 1, now });
    expect(words.why).toMatchObject({ via: "words", origin: "document" });
    expect(originOf("import")).toBe("import");
    // Shown as the person typed them (accents kept).
    const [typed] = rerank([candidate({ content: "Le contrat prévoit une remise annuelle." })], "Que prévoit le contrat ?", { limit: 1, now });
    expect(typed.why.terms).toEqual(["prévoit", "contrat"]);
    expect(originOf("correction")).toBe("person");
  });
});

describe("Source Proof keeps why each source was given", () => {
  it("copies the reasons of the cited passages only", () => {
    const passage = (position: number, why?: KnowledgePassage["why"]): KnowledgePassage => ({
      position, sourceType: "memory_entry", id: `e${position}`, documentId: null, spaceId: "s", spaceKind: "client", clientName: "Atlas",
      title: "T", content: "C", page: null, charStart: null, charEnd: null, sourceDate: null, reason: "search", why,
    });
    const why = { via: "both" as const, terms: ["budget"], freshAt: daysAgo(1), stale: false, validUntil: null, confidence: null, origin: "person" as const };
    const proofs = toSourceProofs([passage(1, why), passage(2)], citedPositions("Voir [S1].", 2));
    expect(proofs).toHaveLength(1);
    expect(proofs[0].why).toEqual(why);
    expect(toSourceProofs([passage(1)], [1])[0].why).toBeNull();
  });
});
