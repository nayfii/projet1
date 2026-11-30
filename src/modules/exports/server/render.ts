import "server-only";
import { AlignmentType, BorderStyle, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import { cellNumber, plain, tablesOf, type Block, type Inline } from "../blocks";

/**
 * Exports of an AI answer (CLAUDE.md §4.7: "exportable"): Word and PDF for documents, CSV and Excel
 * for tables. Built on our server from the answer's text; nothing is sent elsewhere.
 */

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];
const runs = (parts: Inline[]) =>
  parts.map((p) => new TextRun({ text: p.text, bold: p.bold, italics: p.italic, font: p.code ? "Courier New" : undefined, break: p.text === "\n" ? 1 : undefined }));

export async function toDocx(title: string, blocks: Block[]): Promise<Buffer> {
  const children = [new Paragraph({ text: title, heading: HeadingLevel.TITLE })];
  for (const b of blocks) {
    if (b.type === "heading") children.push(new Paragraph({ children: runs(b.inlines), heading: HEADINGS[Math.min(b.level, 4) - 1] }));
    else if (b.type === "paragraph") children.push(new Paragraph({ children: runs(b.inlines), spacing: { after: 120 } }));
    else if (b.type === "quote") children.push(new Paragraph({ children: runs(b.inlines), indent: { left: 400 } }));
    else if (b.type === "code") children.push(...b.text.split("\n").map((line) => new Paragraph({ children: [new TextRun({ text: line, font: "Courier New" })] })));
    else if (b.type === "rule") children.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "CCCCCC", space: 1 } } }));
    else if (b.type === "list")
      b.items.forEach((item, i) =>
        children.push(new Paragraph({ children: [new TextRun(b.ordered ? `${i + 1}. ` : "• "), ...runs(item)], indent: { left: 360, hanging: 260 } })),
      );
    else if (b.type === "table") {
      const row = (cells: string[], header: boolean) =>
        new TableRow({
          tableHeader: header,
          children: cells.map(
            (c) =>
              new TableCell({
                children: [new Paragraph({ children: [new TextRun({ text: c, bold: header })], alignment: cellNumber(c) !== null ? AlignmentType.RIGHT : AlignmentType.LEFT })],
              }),
          ),
        });
      children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [row(b.header, true), ...b.rows.map((r) => row(r, false))] }) as unknown as Paragraph);
      children.push(new Paragraph({ text: "" }));
    }
  }
  const doc = new Document({ creator: "Cendr", title, styles: { default: { document: { run: { font: "Calibri", size: 22 } } } }, sections: [{ children }] });
  return Packer.toBuffer(doc);
}

/** Characters outside the PDF standard fonts' encoding become close equivalents. */
const pdfText = (text: string) =>
  text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[  ]/g, " ")
    .replace(/[→]/g, "->")
    // The marks of answer blocks (a quiz's right choices, a comparison's best value and recommended option).
    .replace(/[✓✔]/g, "[x]")
    .replace(/★/g, "[*]")
    .replace(/[^\x09\x0a\x20-\x7e -ÿŒœ€]/g, "");

/**
 * A PDF of the blocks. `slides`: a presentation, one landscape page per slide ("---" between slides),
 * larger type, no separate title line (each slide starts with its own).
 */
export function toPdf(title: string, blocks: Block[], options: { slides?: boolean } = {}): Promise<Buffer> {
  const slides = options.slides === true;
  // Type sizes grow by half on slides.
  const k = slides ? 1.5 : 1;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: slides ? "landscape" : "portrait", margin: 56, info: { Title: pdfText(title) } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const width = doc.page.width - 112;
    const write = (parts: Inline[], size = 11, indent = 0) => {
      doc.fontSize(size * k);
      parts.forEach((p, i) => {
        doc.font(p.code ? "Courier" : p.bold && p.italic ? "Helvetica-BoldOblique" : p.bold ? "Helvetica-Bold" : p.italic ? "Helvetica-Oblique" : "Helvetica");
        doc.text(pdfText(p.text), { continued: i < parts.length - 1, width: width - indent, indent: i === 0 ? indent : 0 });
      });
      if (parts.length === 0) doc.text("");
    };
    if (!slides) doc.font("Helvetica-Bold").fontSize(18).text(pdfText(title)).moveDown(0.8);
    for (const b of blocks) {
      if (b.type === "heading") {
        doc.moveDown(0.4);
        write(b.inlines.map((p) => ({ ...p, bold: true })), b.level <= 1 ? 15 : b.level === 2 ? 13 : 12);
        doc.moveDown(0.3);
      } else if (b.type === "paragraph" || b.type === "quote") {
        write(b.inlines, 11, b.type === "quote" ? 16 : 0);
        doc.moveDown(0.5);
      } else if (b.type === "code") {
        doc.font("Courier").fontSize(9).text(pdfText(b.text), { width }).moveDown(0.5);
      } else if (b.type === "rule") {
        if (slides) doc.addPage();
        else doc.moveTo(56, doc.y).lineTo(56 + width, doc.y).strokeColor("#cccccc").stroke().moveDown(0.5);
      } else if (b.type === "list") {
        b.items.forEach((item, i) => write([{ text: b.ordered ? `${i + 1}. ` : "- " }, ...item], 11, 12));
        doc.moveDown(0.5);
      } else if (b.type === "table") {
        const cols = Math.max(b.header.length, ...b.rows.map((r) => r.length));
        const colW = width / cols;
        const drawRow = (cells: string[], header: boolean) => {
          doc.font(header ? "Helvetica-Bold" : "Helvetica").fontSize(9);
          const heights = cells.map((c) => doc.heightOfString(pdfText(c), { width: colW - 8 }));
          const h = Math.max(14, ...heights) + 6;
          if (doc.y + h > doc.page.height - 56) doc.addPage();
          const top = doc.y;
          cells.forEach((c, i) => {
            doc.rect(56 + i * colW, top, colW, h).strokeColor("#d0d0d0").lineWidth(0.5).stroke();
            doc.text(pdfText(c), 56 + i * colW + 4, top + 3, { width: colW - 8, align: cellNumber(c) !== null ? "right" : "left" });
          });
          doc.x = 56;
          doc.y = top + h;
        };
        drawRow(b.header, true);
        b.rows.forEach((r) => drawRow(r, false));
        doc.moveDown(0.8);
      }
    }
    doc.end();
  });
}

/** A text cell that a spreadsheet would run as a formula (=, +, -, @) is kept as text. Numbers stay numbers. */
const inert = (v: string) => (/^[=+\-@\t\r]/.test(v) && cellNumber(v) === null ? `'${v}` : v);

/** The answer's tables as CSV (";" for French Excel, "," otherwise), UTF-8 with a BOM so accents open right. */
export function toCsv(blocks: Block[], separator: ";" | ","): string {
  const quote = (raw: string) => {
    const v = inert(raw);
    return v.includes(separator) || /["\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const tables = tablesOf(blocks);
  const lines = tables.flatMap((t, i) => [...(i > 0 ? [""] : []), t.header, ...t.rows].map((row) => (Array.isArray(row) ? row.map(quote).join(separator) : row)));
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** The answer's tables as an Excel workbook, one sheet per table, numbers as numbers. */
export async function toXlsx(blocks: Block[], sheetName: (index: number) => string): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  tablesOf(blocks).forEach((t, i) => {
    const sheet = book.addWorksheet(sheetName(i).slice(0, 31));
    sheet.addRow(t.header).font = { bold: true };
    for (const r of t.rows) sheet.addRow(r.map((c) => cellNumber(c) ?? c));
    sheet.columns.forEach((column, c) => {
      column.width = Math.min(48, Math.max(10, ...[t.header[c] ?? "", ...t.rows.map((r) => r[c] ?? "")].map((v) => v.length + 2)));
    });
  });
  return Buffer.from(await book.xlsx.writeBuffer());
}

export const titleOf = (blocks: Block[], fallback: string) => {
  const heading = blocks.find((b) => b.type === "heading");
  return heading && heading.type === "heading" ? plain(heading.inlines) || fallback : fallback;
};

// ─── PowerPoint and HTML (CHAT_PARITY 16.4) ─────────────────────────────────

/** Widescreen 16:9, in inches (PowerPoint's default size). */
const SLIDE = { w: 13.333, h: 7.5, margin: 0.6 } as const;
const BODY_SIZES = [20, 18, 16, 14, 12] as const;

type Run = { text: string; options?: Record<string, unknown> };

/** A paragraph's inline parts as text runs (bold, italic, code), the last one ending the paragraph. */
function pptxRuns(parts: Inline[], paragraph: Record<string, unknown> = {}): Run[] {
  const runs: Run[] = parts
    .filter((p) => p.text !== "")
    .map((p) => ({ text: p.text === "\n" ? "" : p.text, options: { ...paragraph, bold: p.bold || undefined, italic: p.italic || undefined, fontFace: p.code ? "Courier New" : undefined, breakLine: p.text === "\n" || undefined } }));
  if (runs.length === 0) runs.push({ text: "", options: { ...paragraph } });
  runs[runs.length - 1].options = { ...runs[runs.length - 1].options, breakLine: true };
  return runs;
}

/** The text blocks of a slide as paragraphs (lists as bullets or numbers, code in a fixed font), and how long they are. */
function slideParagraphs(blocks: Block[]): { runs: Run[]; lengths: number[] } {
  const runs: Run[] = [];
  const lengths: number[] = [];
  for (const b of blocks) {
    if (b.type === "heading") {
      runs.push(...pptxRuns(b.inlines.map((p) => ({ ...p, bold: true })), { paraSpaceBefore: 6 }));
      lengths.push(plain(b.inlines).length);
    } else if (b.type === "paragraph" || b.type === "quote") {
      runs.push(...pptxRuns(b.inlines, b.type === "quote" ? { italic: true, indentLevel: 1 } : {}));
      lengths.push(plain(b.inlines).length);
    } else if (b.type === "list") {
      for (const item of b.items) {
        runs.push(...pptxRuns(item, { bullet: b.ordered ? { type: "number" } : true }));
        lengths.push(plain(item).length + 4);
      }
    } else if (b.type === "code") {
      for (const line of b.text.split("\n")) {
        runs.push({ text: line, options: { fontFace: "Courier New", breakLine: true } });
        lengths.push(line.length);
      }
    }
  }
  return { runs, lengths };
}

/** The largest body size whose lines fit the box (estimated: a character ≈ half the size wide, a line 1.3 × high). */
function fittingSize(lengths: number[], width: number, height: number): number {
  for (const size of BODY_SIZES) {
    const perLine = Math.max(1, Math.floor((width * 72) / (size * 0.5)));
    const lines = lengths.reduce((n, len) => n + Math.max(1, Math.ceil(len / perLine)), 0);
    if (lines * size * 1.3 <= height * 72) return size;
  }
  return BODY_SIZES.at(-1)!;
}

/**
 * A presentation as a PowerPoint file (pptxgenjs, MIT): one slide per slide of the artifact ("---" between them), its
 * first heading as the slide's title, points as bullets, tables as PowerPoint tables (a long one continues on the
 * next slides), code in a fixed font. Charts become their table and diagrams their source upstream (`blocks.ts`).
 * Text too long for a slide gets a smaller size, down to 12 pt. Built on our server; pptxgenjs is loaded on the first
 * PowerPoint asked for.
 */
export async function toPptx(title: string, slides: Block[][]): Promise<Buffer> {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.title = title;
  pptx.author = "Cendr";
  const width = SLIDE.w - 2 * SLIDE.margin;
  const font = { fontFace: "Calibri", color: "1F1F1F" };
  for (const blocks of slides.length ? slides : [[{ type: "heading", level: 1, inlines: [{ text: title }] } as Block]]) {
    const heading = blocks[0]?.type === "heading" ? blocks[0] : null;
    const rest = heading ? blocks.slice(1) : blocks;
    const tables = rest.filter((b): b is Extract<Block, { type: "table" }> => b.type === "table");
    const { runs, lengths } = slideParagraphs(rest.filter((b) => b.type !== "table"));
    const slide = pptx.addSlide();
    let y = SLIDE.margin;
    if (heading) {
      slide.addText(plain(heading.inlines), { ...font, x: SLIDE.margin, y, w: width, h: 0.9, fontSize: 30, bold: true, valign: "middle", fit: "shrink" });
      y += 1.1;
    }
    const room = SLIDE.h - SLIDE.margin - y;
    if (runs.length) {
      const height = tables.length ? Math.min(room * 0.4, Math.max(0.6, lengths.length * 0.42)) : room;
      slide.addText(runs as never, { ...font, color: "2B2B2B", x: SLIDE.margin, y, w: width, h: height, fontSize: fittingSize(lengths, width, height), valign: "top", paraSpaceAfter: 6, fit: "shrink" });
      y += height + 0.2;
    }
    tables.forEach((table, i) => {
      // A second table on the same slide goes to a slide of its own, under the same title.
      const target = i === 0 ? slide : pptx.addSlide();
      const top = i === 0 ? y : SLIDE.margin;
      const columns = Math.max(table.header.length, ...table.rows.map((r) => r.length));
      const row = (cells: string[], header: boolean) =>
        Array.from({ length: columns }, (_, c) => ({
          text: cells[c] ?? "",
          options: { bold: header, fill: header ? { color: "F1F1F3" } : undefined, align: cellNumber(cells[c] ?? "") !== null ? ("right" as const) : ("left" as const) },
        }));
      target.addTable([row(table.header, true), ...table.rows.map((r) => row(r, false))], {
        ...font,
        x: SLIDE.margin,
        y: top,
        w: width,
        fontSize: table.rows.length > 12 ? 11 : 13,
        border: { type: "solid", pt: 0.5, color: "C8C8CC" },
        autoPage: true,
        autoPageRepeatHeader: true,
        autoPageHeaderRows: 1,
      });
    });
  }
  return Buffer.from((await pptx.write({ outputType: "nodebuffer" })) as Uint8Array);
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function htmlInlines(parts: Inline[]): string {
  return parts
    .map((p) => {
      if (p.text === "\n") return "<br>";
      let html = escapeHtml(p.text);
      if (p.code) html = `<code>${html}</code>`;
      if (p.italic) html = `<em>${html}</em>`;
      if (p.bold) html = `<strong>${html}</strong>`;
      return html;
    })
    .join("");
}

/** A downloaded page shows the document and nothing else: no script, nothing loaded from anywhere. */
export const DOCUMENT_PAGE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

const PAGE_STYLE = [
  "body{margin:0;background:#fff;color:#1f1f1f;font:16px/1.65 system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif}",
  "main{max-width:760px;margin:0 auto;padding:48px 24px}",
  "h1,h2,h3,h4{line-height:1.3;margin:1.6em 0 .5em}h1{font-size:1.9em;margin-top:0}h2{font-size:1.4em}h3{font-size:1.15em}",
  "table{border-collapse:collapse;width:100%;margin:1em 0}th,td{border:1px solid #d4d4d8;padding:6px 10px;text-align:left;vertical-align:top}th{background:#f4f4f5}td.n{text-align:right;font-variant-numeric:tabular-nums}",
  "pre{background:#f4f4f5;padding:12px 14px;border-radius:8px;overflow:auto}code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.92em}",
  "blockquote{margin:1em 0;padding-left:14px;border-left:3px solid #d4d4d8;color:#52525b}hr{border:0;border-top:1px solid #e4e4e7;margin:2em 0}",
].join("");

/**
 * A document as one self-contained web page: its text escaped (never the model's HTML), the page's own style, a
 * policy that loads nothing and runs nothing. Built from the same blocks as Word and PDF (16.4).
 */
export function toHtml(title: string, blocks: Block[], lang: "fr" | "en"): string {
  const body = blocks
    .map((b) => {
      switch (b.type) {
        case "heading":
          return `<h${Math.min(b.level, 4)}>${htmlInlines(b.inlines)}</h${Math.min(b.level, 4)}>`;
        case "paragraph":
          return `<p>${htmlInlines(b.inlines)}</p>`;
        case "quote":
          return `<blockquote><p>${htmlInlines(b.inlines)}</p></blockquote>`;
        case "code":
          return `<pre><code>${escapeHtml(b.text)}</code></pre>`;
        case "rule":
          return "<hr>";
        case "list": {
          const tag = b.ordered ? "ol" : "ul";
          return `<${tag}>${b.items.map((item) => `<li>${htmlInlines(item)}</li>`).join("")}</${tag}>`;
        }
        case "table": {
          const cell = (c: string) => `<td${cellNumber(c) !== null ? ' class="n"' : ""}>${escapeHtml(c)}</td>`;
          return `<table><thead><tr>${b.header.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map(cell).join("")}</tr>`).join("")}</tbody></table>`;
        }
      }
    })
    .join("\n");
  const heading = blocks[0]?.type === "heading" ? "" : `<h1>${escapeHtml(title)}</h1>\n`;
  return [
    "<!doctype html>",
    `<html lang="${lang}">`,
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${DOCUMENT_PAGE_POLICY}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${PAGE_STYLE}</style>`,
    "</head>",
    `<body><main>\n${heading}${body}\n</main></body>`,
    "</html>",
    "",
  ].join("\n");
}
