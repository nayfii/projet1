import { describe, expect, it } from "vitest";
import { distinctiveWord, distinctiveWords } from "@/lib/distinctive-name";
import { detectListTerms, type ListTerm } from "@/modules/hide/detectors/lists";

describe("the word people say for a client", () => {
  it("is its first word that is not a kind of company", () => {
    expect(["Atlas Conseil", "Cabinet Lefèvre", "La Maison du Café Vert", "Nike", "3M France", "SARL Dupont & Fils"].map(distinctiveWord)).toEqual(["Atlas", "Lefèvre", "Café", null, null, "Dupont"]);
  });
  it("counts only when one client has it", () => {
    expect(distinctiveWords(["Dupont Paris", "Garage Dupont", "Atlas Conseil"])).toEqual([null, null, "Atlas"]);
  });
});

describe("Hide protects it like the whole name", () => {
  const terms: ListTerm[] = [
    { term: "Atlas Conseil", category: "client" },
    { term: "Atlas", category: "client", short: true, aliasOf: "Atlas Conseil" },
    { term: "Vega", category: "term" },
    { term: "Vega", category: "client", short: true, aliasOf: "Maison Vega" },
  ];
  const found = (text: string) => detectListTerms(text, terms).map((s) => `${text.slice(s.start, s.end)}:${s.category}`);
  it("written as a name, with its capital; not the common word", () => {
    expect(found("Le budget d'Atlas passe à 60 000 €.")).toEqual(["Atlas:client"]);
    expect(found("ATLAS et Atlas Conseil")).toEqual(["ATLAS:client", "Atlas Conseil:client"]);
    expect(found("un atlas routier, l'Atlasien")).toEqual([]);
  });
  it("a term of the company's own list keeps its own category", () => {
    expect(found("vega et Vega")).toEqual(["vega:term", "Vega:term"]);
  });
});
