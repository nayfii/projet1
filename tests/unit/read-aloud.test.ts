import { describe, expect, it } from "vitest";
import { answerLanguage, localVoice, sentences, speechChunks as chunksOf, speechText as textOf } from "@/modules/conversations/speech";
import { markdownToBlocks } from "@/modules/exports/blocks";

/** Read aloud (docs/CHAT_PARITY.md 17.1): the text a voice reads, cut into sentences, its language and the voice. */

const speechText = (markdown: string, l: Parameters<typeof textOf>[1]) => textOf(markdownToBlocks(markdown), l);
const speechChunks = (markdown: string, l: Parameters<typeof chunksOf>[1]) => chunksOf(markdownToBlocks(markdown), l);
const labels = { table: (rows: number, columns: number) => `Tableau de ${rows} lignes et ${columns} colonnes.`, code: "Bloc de code." };

describe("the text read aloud", () => {
  it("reads headings, paragraphs, list items and quotes; announces tables and code; leaves citations and links' addresses out", () => {
    const answer = [
      "## Résumé",
      "",
      "Le chiffre d'affaires est de **12 M€** [S1] selon [le rapport](https://example.com/r) [W2].",
      "",
      "- Premier point",
      "- Second point [A1]",
      "",
      "| Mois | CA |",
      "|---|---|",
      "| Janvier | 1 |",
      "| Février | 2 |",
      "",
      "```python",
      "print('bonjour')",
      "```",
      "",
      "> Une citation.",
    ].join("\n");
    expect(speechText(answer, labels)).toEqual([
      "Résumé",
      "Le chiffre d'affaires est de 12 M€ selon le rapport.",
      "Premier point",
      "Second point",
      "Tableau de 2 lignes et 2 colonnes.",
      "Bloc de code.",
      "Une citation.",
    ]);
  });

  it("reads an artifact's content and a chart as its table, like the downloads", () => {
    const text = speechText("Voici le document.\n\n````artifact-document\nid: note\ntitle: Note interne\n\nPremière phrase du document.\n````", labels);
    expect(text).toContain("Première phrase du document.");
  });
});

describe("sentences", () => {
  it("cuts at a sentence's end, not after an abbreviation or inside a number", () => {
    expect(sentences("Bonjour M. Dupont. Le taux est de 3.5 %. Et ensuite ? Oui ! « Fin. »")).toEqual(["Bonjour M. Dupont.", "Le taux est de 3.5 %.", "Et ensuite ?", "Oui !", "« Fin. »"]);
    expect(sentences("See e.g. the report. Then act.")).toEqual(["See e.g. the report.", "Then act."]);
  });

  it("cuts a long sentence at its commas, then at a space, never above the limit", () => {
    const long = Array.from({ length: 20 }, (_, i) => `élément numéro ${i}`).join(", ") + ".";
    const parts = sentences(long, 80);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.length <= 80)).toBe(true);
    expect(parts.join(" ")).toBe(long);
    const word = sentences("a".repeat(500), 100);
    expect(word.every((p) => p.length <= 100)).toBe(true);
    expect(word.join("")).toBe("a".repeat(500));
  });

  it("gives every sentence of an answer in order", () => {
    expect(speechChunks("Un. Deux.\n\n- Trois. Quatre.", labels)).toEqual(["Un.", "Deux.", "Trois.", "Quatre."]);
    expect(speechChunks("", labels)).toEqual([]);
  });
});

describe("language and voice", () => {
  it("tells French from English by its common words, else keeps the person's language", () => {
    expect(answerLanguage("Voici le résumé de la réunion et les décisions prises pour le client.", "en")).toBe("fr");
    expect(answerLanguage("Here is the summary of the meeting and the decisions for the client.", "fr")).toBe("en");
    expect(answerLanguage("OK 42", "fr")).toBe("fr");
    expect(answerLanguage("OK 42", "en")).toBe("en");
  });

  it("uses only the device's own voices: the person's region first, then the default, never a network voice", () => {
    const voices = [
      { name: "Online FR", lang: "fr-FR", localService: false, default: true },
      { name: "Thomas", lang: "fr-FR", localService: true, default: false },
      { name: "Amélie", lang: "fr_CA", localService: true, default: false },
      { name: "Samantha", lang: "en-US", localService: true, default: true },
    ];
    expect(localVoice(voices, "fr", "fr-CA")?.name).toBe("Amélie");
    expect(localVoice(voices, "fr", "fr-BE")?.name).toBe("Thomas");
    expect(localVoice(voices, "en", null)?.name).toBe("Samantha");
    expect(localVoice(voices.slice(0, 1), "fr", "fr-FR")).toBeNull();
    expect(localVoice([], "en")).toBeNull();
  });
});
