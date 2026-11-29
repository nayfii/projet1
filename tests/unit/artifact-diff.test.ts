import { describe, expect, it } from "vitest";
import { compareVersions, MAX_COMPARE_CHARS, type TextPart } from "@/modules/artifacts/diff";

/** CHAT_PARITY 16.3: two versions compared by word (documents), line (code) or cell (spreadsheets). */

const side = (parts: TextPart[], keep: "added" | "removed") => parts.filter((p) => p.change !== keep).map((p) => p.value).join("");

describe("comparing two versions of an artifact", () => {
  it("identical versions: nothing to show", () => {
    expect(compareVersions("document", "# Titre", "# Titre")).toEqual({ as: "same" });
  });

  it("a document by word: the parts give back both versions exactly; words added and removed are counted", () => {
    const before = "# Facture\n\nTotal HT : 1200 €. Payable à 30 jours.";
    const after = "# Facture\n\nTotal HT : 1800 €. Payable à réception.";
    const diff = compareVersions("document", before, after);
    if (diff.as !== "text") throw new Error(diff.as);
    expect(diff.unit).toBe("word");
    expect(side(diff.parts, "added")).toBe(before);
    expect(side(diff.parts, "removed")).toBe(after);
    expect(diff.parts.filter((p) => p.change === "removed").map((p) => p.value.trim()).filter(Boolean)).toEqual(expect.arrayContaining(["1200"]));
    expect(diff.parts.filter((p) => p.change === "added").map((p) => p.value.trim()).filter(Boolean)).toEqual(expect.arrayContaining(["1800"]));
    expect(diff.added).toBeGreaterThanOrEqual(2);
    expect(diff.removed).toBeGreaterThanOrEqual(2);
  });

  it("code and apps by line", () => {
    const diff = compareVersions("code", "a = 1\nb = 2\nc = 3", "a = 1\nb = 20\nc = 3\nd = 4");
    if (diff.as !== "text") throw new Error(diff.as);
    expect(diff.unit).toBe("line");
    expect(diff.parts.filter((p) => p.change === "removed").map((p) => p.value)).toEqual(["b = 2\n"]);
    expect(diff.parts.filter((p) => p.change === "added").map((p) => p.value)).toEqual(["b = 20\n", "d = 4\n"]);
    expect(diff.added).toBe(2);
    expect(diff.removed).toBe(1);
    expect(compareVersions("html", "<p>a</p>", "<p>b</p>").as).toBe("text");
  });

  it("a spreadsheet by cell: changed, added and removed rows, a renamed column", () => {
    const before = "| Poste | Janvier |\n|---|---:|\n| Publicité | 1200 |\n| Salons | 0 |\n| Divers | 50 |";
    const after = "| Poste | Février |\n|---|---:|\n| Publicité | 1300 |\n| Salons | 0 |\n| Formation | 400 |\n| Voyages | 90 |";
    const diff = compareVersions("sheet", before, after);
    if (diff.as !== "table") throw new Error(diff.as);
    const [table] = diff.tables;
    expect(table.header).toEqual([
      { before: "Poste", after: "Poste" },
      { before: "Janvier", after: "Février" },
    ]);
    expect(table.rows.map((r) => r.change)).toEqual(["changed", "same", "changed", "added"]);
    expect(table.rows[0].cells).toEqual([
      { before: "Publicité", after: "Publicité" },
      { before: "1200", after: "1300" },
    ]);
    expect(table.rows[3].cells.map((c) => c.after)).toEqual(["Voyages", "90"]);
    expect([diff.added, diff.removed, diff.changed]).toEqual([1, 0, 2]);
    // The same tables: nothing to show.
    expect(compareVersions("sheet", before, `${before}\n`)).toEqual({ as: "same" });
    // A table removed.
    const removed = compareVersions("sheet", `${before}\n\n${before}`, before);
    expect(removed.as === "table" && removed.removed).toBe(3);
  });

  it("too long to compare in the page: said, not computed", () => {
    expect(compareVersions("document", "a".repeat(MAX_COMPARE_CHARS), "b")).toEqual({ as: "too_large" });
  });
});
