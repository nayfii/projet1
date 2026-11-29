import { describe, expect, it } from "vitest";
import {
  artifactKey,
  artifactSource,
  artifactsIn,
  codeExtension,
  collectArtifacts,
  editMessage,
  hasOpenArtifact,
  parseTables,
  readArtifact,
  serializeArtifact,
  slidesOf,
  tablesToMarkdown,
  textBeforeArtifacts,
} from "@/modules/artifacts/parse";
import { htmlArtifactDocument, MAX_HTML_ARTIFACT_CHARS } from "@/modules/artifacts/html";
import { readBlock } from "@/modules/conversations/blocks/registry";
import { markdownToBlocks } from "@/modules/exports/blocks";
import { prepareUntrustedHtml, selfContainedPolicy } from "@/modules/render/untrusted-html";

const invoice = (total: number) =>
  ["Voici la facture.", "", "````artifact-document", "id: facture-martin", "title: Facture — Boulangerie Martin", "", "# Facture", "", "```", "code inside", "```", "", `Total : ${total} €`, "````", "", "À vérifier : la TVA."].join("\n");

describe("artifacts (provider-independent blocks)", () => {
  it("reads the finished blocks of an answer: kind, id, title, content (code fences inside kept)", () => {
    const [a] = artifactsIn(invoice(1200));
    expect(a).toMatchObject({ kind: "document", key: "facture-martin", title: "Facture — Boulangerie Martin", lang: null });
    expect(a.body).toContain("```\ncode inside\n```");
    expect(a.body.endsWith("Total : 1200 €")).toBe(true);
  });

  it("leaves out a block still being written, and says one is open", () => {
    const partial = "Voici :\n\n````artifact-slides\nid: deck\ntitle: Plan\n\n# Un";
    expect(artifactsIn(partial)).toEqual([]);
    expect(hasOpenArtifact(partial)).toBe(true);
    expect(hasOpenArtifact(invoice(1))).toBe(false);
  });

  it("an artifact shown as an example inside another code block is code, as the page shows it (one scanner, 14.2)", () => {
    const example = ["Le format :", "", "`````markdown", "````artifact-document", "id: exemple", "", "# Exemple", "````", "`````", "", invoice(900)].join("\n");
    expect(artifactsIn(example).map((a) => a.key)).toEqual(["facture-martin"]);
    expect(textBeforeArtifacts(example)).toContain("`````markdown");
    // Windows line ends are read like the others.
    expect(artifactsIn(invoice(5).replace(/\n/g, "\r\n"))[0]).toMatchObject({ key: "facture-martin", body: expect.stringContaining("Total : 5 €") });
    expect(artifactsIn(invoice(5).replace(/\n/g, "\r\n"))[0].body).not.toContain("\r");
  });

  it("works without an id or title (from the first heading) and with three backticks", () => {
    const [a] = artifactsIn("```artifact-sheet\n# Budget été\n| A | B |\n|---|---|\n| 1 | 2 |\n```");
    expect(a.title).toBe("Budget été");
    expect(a.key).toBe("budget-ete");
    expect(artifactKey("  Éloïse & Co — 2027 ")).toBe("eloise-co-2027");
  });

  it("numbers versions across the conversation: the AI's and a person's edit, by id", () => {
    const versions = collectArtifacts([
      { id: "m1", role: "assistant", content: invoice(1200), createdAt: "2026-11-07T10:00:00Z" },
      { id: "m2", role: "user", content: editMessage("J'ai modifié « Facture ».", { ...artifactsIn(invoice(1200))[0], body: "# Facture\n\nTotal : 1300 €" }), createdAt: "2026-11-07T10:05:00Z" },
      { id: "m3", role: "assistant", content: invoice(1800), createdAt: "2026-11-07T10:06:00Z" },
    ]).get("facture-martin")!;
    expect(versions.map((v) => [v.version, v.role, v.messageId])).toEqual([
      [1, "assistant", "m1"],
      [2, "user", "m2"],
      [3, "assistant", "m3"],
    ]);
    expect(versions[1].body).toContain("1300");
    expect(textBeforeArtifacts(`J'ai modifié « Facture ».\n\n${serializeArtifact(versions[1])}`)).toBe("J'ai modifié « Facture ».");
  });

  it("round-trips through its source (what a card reads)", () => {
    const a = artifactsIn(invoice(5))[0];
    expect(readArtifact("document", artifactSource(a))).toMatchObject({ key: a.key, title: a.title, body: a.body });
  });

  it("splits slides on lines of dashes", () => {
    expect(slidesOf("# Un\n- a\n\n---\n\n# Deux\n\n----\n# Trois")).toEqual(["# Un\n- a", "# Deux", "# Trois"]);
  });

  it("edits spreadsheet tables and writes them back (numbers right-aligned, pipes escaped)", () => {
    const tables = parseTables("| Poste | Janvier |\n|---|---:|\n| Pub | 1200 |\n| Salons \\| stands | 0 |");
    expect(tables).toEqual([{ header: ["Poste", "Janvier"], rows: [["Pub", "1200"], ["Salons | stands", "0"]] }]);
    tables[0].rows[0][1] = "1 500";
    expect(tablesToMarkdown(tables)).toBe("| Poste | Janvier |\n|---|---:|\n| Pub | 1 500 |\n| Salons \\| stands | 0 |");
  });

  it("names code files by their language", () => {
    expect(codeExtension("Python")).toBe("py");
    expect(codeExtension("sql")).toBe("sql");
    expect(codeExtension(null)).toBe("txt");
  });
});

describe("HTML artifacts: apps, sites, dashboards, prototypes (CHAT_PARITY 16.1)", () => {
  const page = [
    "<!doctype html><html><head><title>App</title>",
    '<link rel="stylesheet" href="https://cdn.example/a.css"><link rel="preload" href="/api/attachments/x">',
    '<script src="https://cdn.example/t.js"></script><SCRIPT SRC=//cdn.example/u.js></SCRIPT>',
    '<base href="https://outside.example/"><meta http-equiv="refresh" content="0;url=https://outside.example">',
    '<meta http-equiv="Content-Security-Policy" content="default-src *">',
    "</head><body><p id=s>…</p><script>document.getElementById('s').textContent = 'ok'</script></body></html>",
  ].join("");
  const answer = ["Voici l'outil.", "", "````artifact-html", "id: outil", "title: Outil", "", page, "````"].join("\n");

  it("is one more kind of artifact, versioned and found like the others", () => {
    const [a] = artifactsIn(answer);
    expect(a).toMatchObject({ kind: "html", key: "outil", title: "Outil", lang: null });
    expect(a.body).toBe(page);
    expect(readBlock("artifact-html", "id: outil\n\n<p>x</p>")?.id).toBe("artifact");
    // In a Word or PDF export of the answer, its source (a page cannot be printed as text).
    expect(markdownToBlocks(answer).find((b) => b.type === "code")).toEqual({ type: "code", text: page });
  });

  it("is served without what would reach outside or loosen its policy, through the preparation shared with Motion Design", () => {
    const served = htmlArtifactDocument(page)!;
    expect(served).not.toMatch(/<link|<base|http-equiv|<script[^>]*src/i);
    expect(served).toContain("<script>document.getElementById('s').textContent = 'ok'</script>");
    expect(served.startsWith('<!doctype html><html><head><meta charset="utf-8"><title>App</title>')).toBe(true);
    // The same steps as a composition's (one helper).
    expect(served).toBe(prepareUntrustedHtml(page, { head: '<meta charset="utf-8">' }));
    // A fragment gets a whole page around it.
    expect(htmlArtifactDocument("<p>Bonjour</p>")).toBe('<!doctype html><html><head><meta charset="utf-8"></head><body><p>Bonjour</p></body></html>');
  });

  it("keeps the no-network policy inside the downloaded file; refuses a page too large to show", () => {
    expect(htmlArtifactDocument(page, { download: true })).toContain(`<meta http-equiv="Content-Security-Policy" content="${selfContainedPolicy()}">`);
    expect(htmlArtifactDocument(page)).not.toContain("Content-Security-Policy");
    expect(htmlArtifactDocument("x".repeat(MAX_HTML_ARTIFACT_CHARS + 1))).toBeNull();
    expect(htmlArtifactDocument("x".repeat(MAX_HTML_ARTIFACT_CHARS))).not.toBeNull();
  });
});
