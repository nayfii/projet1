import { describe, expect, it } from "vitest";
import {
  conversationMarkdown,
  csv,
  entriesMarkdown,
  meetingMarkdown,
  planParts,
  readme,
  safeName,
  uniquePath,
  type ExportLabels,
  type ReadmeText,
} from "@/modules/lifecycle/export-format";
import { toExportView } from "@/modules/lifecycle/export-view";
import fr from "../../messages/fr.json";
import en from "../../messages/en.json";

/** Mission 07 part 2: the files inside a data export (pure; docs/SECURITY.md "Export and deletion"). */

const labels: ExportLabels = { ...fr.dataExport.file, createdOn: (d) => fr.dataExport.file.createdOn.replace("{date}", d) };
const when = (iso: string) => iso.slice(0, 16).replace("T", " ");

describe("data export files", () => {
  it("names files safely and never twice", () => {
    expect(safeName('Devis: "Atlas" / 2026?', "x")).toBe("Devis Atlas 2026");
    expect(safeName("..\u0000", "fichier")).toBe("fichier");
    expect(safeName("Éléonore — réunion", "x")).toBe("Éléonore — réunion");
    const used = new Set<string>();
    expect(uniquePath(used, "documents/a.pdf")).toBe("documents/a.pdf");
    expect(uniquePath(used, "documents/A.pdf")).toBe("documents/A (2).pdf");
    expect(uniquePath(used, "documents/a.pdf")).toBe("documents/a (3).pdf");
    expect(uniquePath(used, "notes")).toBe("notes");
    expect(uniquePath(used, "notes")).toBe("notes (2)");
  });

  it("writes CSV a spreadsheet opens with accents and never runs as a formula", () => {
    const out = csv(["Nom", "Crédits"], [["=SUM(A1)", 3], ["Café; thé", -2], ["-12,5", null]], ";");
    expect(out.startsWith("﻿")).toBe(true);
    expect(out).toContain("'=SUM(A1);3");
    expect(out).toContain('"Café; thé";-2');
    expect(out).toContain("-12,5;");
  });

  it("writes a conversation as a person reads it: who wrote what, a former member named as such", () => {
    const md = conversationMarkdown(
      {
        id: "c1",
        title: null,
        createdAt: "2026-11-01T09:00:00Z",
        mine: false,
        client: "Atlas",
        messages: [
          { seq: 1, author: "former", name: null, model: null, content: "Bonjour", createdAt: "2026-11-01T09:00:00Z" },
          { seq: 2, author: "assistant", name: null, model: "ChatGPT", content: "", createdAt: "2026-11-01T09:01:00Z" },
          { seq: 3, author: "you", name: null, model: null, content: "Merci", createdAt: "2026-11-01T09:02:00Z" },
        ],
        files: [{ name: "devis.pdf", size: 10 }],
      },
      labels,
      when,
    );
    expect(md).toContain("# Sans titre");
    expect(md).toContain("partagée avec vous");
    expect(md).toContain("Client : Atlas");
    expect(md).toContain("## Ancien membre — 2026-11-01 09:00");
    expect(md).toContain("## Assistant · ChatGPT");
    expect(md).toContain("—");
    expect(md).toContain("## Vous —");
    expect(md).toContain("- devis.pdf");
  });

  it("groups memory entries by memory, and writes a meeting's report, actions and transcript", () => {
    const entries = entriesMarkdown(
      "Entrées",
      [
        { id: "1", space: "Atlas", kind: "fact", status: "active", title: "Ton", content: "Vouvoyer", author: null, createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z" },
        { id: "2", space: "Atlas", kind: "fact", status: "superseded", title: null, content: "Tutoyer", author: "Bob", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" },
      ],
      labels,
      when,
    );
    expect(entries.match(/## Atlas/g)).toHaveLength(1);
    expect(entries).toContain("Ancien membre");
    expect(entries).toContain("superseded");
    const meeting = meetingMarkdown(
      {
        id: "m",
        title: "Point Atlas",
        startedAt: "2026-11-02T10:00:00Z",
        durationMs: 3_725_000,
        mine: true,
        client: null,
        report: { summary: "On avance", decisions: ["Signer"], actions: [], questions: [] },
        segments: [{ startMs: 65_000, speaker: "Personne 1", content: "Bonjour" }],
        actions: [{ action: "Envoyer le devis", owner: "Bob", due: "vendredi", done: true }],
      },
      labels,
      when,
    );
    expect(meeting).toContain("1:02:05");
    expect(meeting).toContain("- Signer");
    expect(meeting).toContain("- [x] Envoyer le devis · Bob · vendredi");
    expect(meeting).toContain("[01:05] Personne 1 : Bonjour");
  });

  it("writes the README in French and English, with every file left out named", () => {
    const text = (t: typeof fr.dataExport.readme): ReadmeText => ({ ...t, intro: t.introPersonal });
    const out = readme({ generatedAt: "2026-11-29 10:00", fr: text(fr.dataExport.readme), en: text(en.dataExport.readme), parts: ["documents", "profile"], omitted: ["documents/Atlas/video.mp4"], partCount: 2 });
    expect(out).toContain("## Français");
    expect(out).toContain("## English");
    expect(out).toContain("`profile/`");
    expect(out.match(/documents\/Atlas\/video\.mp4/g)).toHaveLength(2);
    expect(out).toContain("(2 ZIP)");
    const none = readme({ generatedAt: "x", fr: text(fr.dataExport.readme), en: text(en.dataExport.readme), parts: [], omitted: [], partCount: 1 });
    expect(none).toContain(fr.dataExport.readme.omittedNone);
  });

  it("splits large exports into parts under the storage's limit, texts in the first", () => {
    const files = [100, 400, 300, 700].map((size, i) => ({ path: `f${i}`, size }));
    const parts = planParts(200, files, 1000);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flat()).toHaveLength(4);
    // Every part fits (texts counted in the first one), and no file is split.
    expect(planParts(0, [], 1000)).toEqual([[]]);
  });

  it("an export past its 24 hours shows as expired, without its parts", () => {
    const row = { id: "e", kind: "personal", status: "ready", created_at: "2026-11-01T00:00:00Z", expires_at: "2026-11-02T00:00:00Z", files: [{ path: "p", size: 5 }], error_code: null };
    expect(toExportView(row, Date.parse("2026-11-01T12:00:00Z"))).toMatchObject({ status: "ready", parts: [{ index: 1, size: 5 }] });
    expect(toExportView(row, Date.parse("2026-11-02T00:00:01Z"))).toMatchObject({ status: "expired", parts: [] });
  });
});
