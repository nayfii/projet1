import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { slidesOf } from "@/modules/artifacts/parse";
import { markdownToBlocks } from "@/modules/exports/blocks";
import { DOCUMENT_PAGE_POLICY, toHtml, toPptx } from "@/modules/exports/server/render";

/** CHAT_PARITY 16.4: a presentation as a PowerPoint file, a document as a self-contained web page. */

const DECK = [
  "# Lancement du produit",
  "- Objectif : **200 clients** en 3 mois",
  "- Budget : 18 000 €",
  "",
  "---",
  "",
  "# Calendrier",
  "1. Mars : annonce",
  "2. Avril : salons",
  "",
  "| Mois | Action | Budget |",
  "|---|---|---:|",
  "| Mars | Annonce | 4 000 |",
  "| Avril | Salons | 9 000 |",
  "",
  "---",
  "",
  "# Le processus",
  "```mermaid",
  "flowchart TD",
  "  A[Brief] --> B[Validation]",
  "```",
].join("\n");

const slideXml = (files: Record<string, Uint8Array>) =>
  Object.keys(files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]))
    .map((name) => strFromU8(files[name]));
const texts = (xml: string) => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]);

describe("a presentation as a PowerPoint file", () => {
  it("is a PowerPoint package with one slide per slide: titles, points, tables, a diagram as its source", async () => {
    const file = await toPptx("Lancement", slidesOf(DECK).map((s) => markdownToBlocks(s)));
    expect(file.subarray(0, 2).toString()).toBe("PK");
    const files = unzipSync(new Uint8Array(file));
    expect(strFromU8(files["[Content_Types].xml"])).toContain("presentationml");
    const slides = slideXml(files);
    expect(slides).toHaveLength(3);
    expect(texts(slides[0])).toEqual(expect.arrayContaining(["Lancement du produit", "200 clients", "Budget : 18 000 €"]));
    // Points are bullets; the bold run stays bold.
    expect(slides[0]).toMatch(/<a:buChar /);
    expect(slides[0]).toMatch(/<a:rPr[^>]*b="1"[^>]*>(?:(?!<\/a:r>)[\s\S])*<a:t>200 clients<\/a:t>/);
    // A numbered list and a real table.
    expect(slides[1]).toMatch(/<a:buAutoNum /);
    expect(slides[1]).toContain("<a:tbl>");
    expect(texts(slides[1])).toEqual(expect.arrayContaining(["Mois", "Avril"]));
    expect(texts(slides[1]).join("")).toContain("9 000"); // a cell's words may come as several runs of one paragraph
    // A diagram goes in as its source, in a fixed font (PowerPoint draws no Mermaid).
    expect(texts(slides[2]).join("\n")).toContain("flowchart TD");
    expect(slides[2]).toContain('typeface="Courier New"');
    expect(strFromU8(files["docProps/core.xml"])).toContain("<dc:title>Lancement</dc:title>");
  });

  it("a long slide gets a smaller type; an empty deck still makes one slide with its title", async () => {
    const long = `# Beaucoup de texte\n${Array.from({ length: 14 }, (_, i) => `- Point ${i + 1} : ${"une phrase assez longue pour remplir la ligne ".repeat(2)}`).join("\n")}`;
    const [slide] = slideXml(unzipSync(new Uint8Array(await toPptx("Long", [markdownToBlocks(long)]))));
    const sizes = [...slide.matchAll(/sz="(\d+)"/g)].map((m) => Number(m[1]) / 100);
    expect(Math.min(...sizes)).toBeLessThan(20);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
    const empty = slideXml(unzipSync(new Uint8Array(await toPptx("Vide", []))));
    expect(empty).toHaveLength(1);
    expect(texts(empty[0])).toContain("Vide");
  });
});

describe("a document as a web page", () => {
  it("escapes the text (never the model's HTML), keeps tables and code, loads and runs nothing", () => {
    const page = toHtml(
      "Facture <script>",
      markdownToBlocks("# Facture\n\n**Client :** <img src=x onerror=alert(1)> Martin\n\n| Poste | Total |\n|---|---:|\n| Atelier | 1 200 |\n\n```js\nalert(1)\n```"),
      "fr",
    );
    expect(page).toContain('<html lang="fr">');
    expect(page).toContain(`<meta http-equiv="Content-Security-Policy" content="${DOCUMENT_PAGE_POLICY}">`);
    expect(DOCUMENT_PAGE_POLICY).toContain("default-src 'none'");
    expect(DOCUMENT_PAGE_POLICY).not.toContain("script-src");
    expect(page).toContain("<title>Facture &lt;script&gt;</title>");
    expect(page).toContain("<h1>Facture</h1>");
    expect(page).toContain("<strong>Client :</strong>");
    expect(page).not.toMatch(/<img|<script/);
    expect(page).toContain('<td class="n">1 200</td>');
    expect(page).toContain("<pre><code>alert(1)</code></pre>");
    // No heading in the document: the title is its heading.
    expect(toHtml("Note", markdownToBlocks("Un paragraphe."), "en")).toContain("<h1>Note</h1>\n<p>Un paragraphe.</p>");
  });
});
