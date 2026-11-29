import type { MermaidConfig } from "mermaid";
import { DIAGRAM_LIMIT } from "../../blocks/diagram";
import { memo } from "./idle";

/**
 * Mermaid in the page (docs/CHAT_PARITY.md CP-09, step 15.1). Loaded on the first diagram (`import("mermaid")`: its
 * own chunks, never the chat's first load), configured by us only, one diagram at a time, each SVG kept per
 * (text, colours) so that a diagram drawn once is there at once the next time.
 *
 * Security (docs/SECURITY.md "AI output in the page"): `securityLevel: "strict"` — labels sanitised by Mermaid's
 * DOMPurify, HTML in labels encoded, no click handlers, no links; the settings a diagram could change are locked
 * (`secure`; the block's validator already removed directives and front matter). Mermaid needs no `eval` and no
 * script of its own: its SVG carries only inline styles, which the page's policy allows.
 */

type Rgb = [number, number, number];

/** The colours of a diagram, read from the theme's tokens (`appearance.css`), as hex (Mermaid computes shades from them). */
export type DiagramTheme = { dark: boolean; font: string; colors: Record<string, string>; signature: string };

const hex = ([r, g, b]: Rgb) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** A token's colour as the browser draws it, laid over `under` (translucent glass in Atmosphère). */
function tokenColors(tokens: Record<string, string>, under = "--background"): Record<string, Rgb> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.appendChild(probe);
  const css = (token: string) => {
    probe.style.color = token.startsWith("--") ? `var(${token})` : token;
    return getComputedStyle(probe).color;
  };
  const base = css(under);
  const out: Record<string, Rgb> = {};
  for (const [name, token] of Object.entries(tokens)) {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = "#000";
    context.fillStyle = base;
    context.fillRect(0, 0, 1, 1);
    context.fillStyle = css(token);
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    out[name] = [r, g, b];
  }
  probe.remove();
  return out;
}

const mix = (a: Rgb, b: Rgb, share: number): Rgb => [0, 1, 2].map((i) => Math.round(a[i] * share + b[i] * (1 - share))) as Rgb;

/** The current theme's diagram colours (cheap to call again: read once per change of theme). */
let current: { key: string; theme: DiagramTheme } | null = null;
export function readDiagramTheme(): DiagramTheme {
  const root = document.documentElement;
  const key = ["data-scheme", "data-theme", "data-ambient", "data-glass-tone"].map((a) => root.getAttribute(a)).join("|");
  if (current?.key === key) return current.theme;
  const c = tokenColors({
    page: "--background",
    card: "--card",
    text: "--foreground",
    muted: "--muted-foreground",
    line: "--border",
    soft: "--muted",
    accent: "--accent",
    c1: "--chart-1",
    c2: "--chart-2",
    c3: "--chart-3",
  });
  const dark = root.getAttribute("data-scheme") !== "light";
  // Soft tints of the chart colours for filled shapes (mind map branches, pie slices): text stays readable on them.
  const tint = (color: Rgb, share: number) => hex(mix(color, c.card, share));
  const colors: Record<string, string> = {
    background: hex(c.card),
    mainBkg: hex(c.card),
    primaryColor: hex(c.card),
    primaryTextColor: hex(c.text),
    primaryBorderColor: hex(c.line),
    secondaryColor: hex(c.soft),
    secondaryTextColor: hex(c.text),
    secondaryBorderColor: hex(c.line),
    tertiaryColor: hex(c.accent),
    tertiaryTextColor: hex(c.text),
    tertiaryBorderColor: hex(c.line),
    textColor: hex(c.text),
    titleColor: hex(c.text),
    lineColor: hex(c.muted),
    nodeBorder: hex(c.line),
    clusterBkg: hex(c.soft),
    clusterBorder: hex(c.line),
    edgeLabelBackground: hex(c.card),
    noteBkgColor: hex(c.soft),
    noteTextColor: hex(c.text),
    noteBorderColor: hex(c.line),
    actorBkg: hex(c.card),
    actorBorder: hex(c.line),
    actorTextColor: hex(c.text),
    actorLineColor: hex(c.muted),
    signalColor: hex(c.muted),
    signalTextColor: hex(c.text),
    labelBoxBkgColor: hex(c.soft),
    labelBoxBorderColor: hex(c.line),
    labelTextColor: hex(c.text),
    loopTextColor: hex(c.text),
    activationBkgColor: hex(c.soft),
    activationBorderColor: hex(c.line),
    sequenceNumberColor: hex(c.card),
    sectionBkgColor: tint(c.c1, 0.12),
    altSectionBkgColor: hex(c.card),
    sectionBkgColor2: tint(c.c3, 0.12),
    taskBkgColor: tint(c.c1, 0.45),
    taskBorderColor: hex(c.c1),
    taskTextColor: hex(c.text),
    taskTextLightColor: hex(c.text),
    taskTextOutsideColor: hex(c.text),
    taskTextDarkColor: hex(c.text),
    activeTaskBkgColor: tint(c.c3, 0.45),
    activeTaskBorderColor: hex(c.c3),
    doneTaskBkgColor: hex(c.soft),
    doneTaskBorderColor: hex(c.line),
    critBkgColor: tint(c.c2, 0.45),
    critBorderColor: hex(c.c2),
    gridColor: hex(c.line),
    todayLineColor: hex(c.c2),
    pie1: tint(c.c1, 0.7),
    pie2: tint(c.c2, 0.7),
    pie3: tint(c.c3, 0.7),
    pie4: tint(c.c1, 0.4),
    pie5: tint(c.c2, 0.4),
    pie6: tint(c.c3, 0.4),
    pieTitleTextColor: hex(c.text),
    pieSectionTextColor: hex(c.text),
    pieLegendTextColor: hex(c.text),
    pieStrokeColor: hex(c.card),
    pieOuterStrokeColor: hex(c.line),
  };
  // Mind maps and timelines colour each branch from a scale: the neutral card, then soft tints.
  const scale = [hex(c.card), tint(c.c1, 0.28), tint(c.c2, 0.28), tint(c.c3, 0.28), tint(c.c1, 0.16), tint(c.c2, 0.16), tint(c.c3, 0.16)];
  for (let i = 0; i < 12; i++) {
    colors[`cScale${i}`] = scale[i % scale.length];
    colors[`cScaleLabel${i}`] = hex(c.text);
    colors[`cScalePeer${i}`] = hex(c.line);
  }
  const font = getComputedStyle(document.body).fontFamily || "sans-serif";
  const theme = { dark, font, colors, signature: `${dark}|${font}|${Object.values(colors).join(",")}` };
  current = { key, theme };
  return theme;
}

/** Settings a diagram's text can never change (the validator also removed its directives and front matter). */
const LOCKED = ["secure", "securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "suppressErrorRendering", "theme", "themeVariables", "themeCSS", "fontFamily", "darkMode", "htmlLabels", "dompurifyConfig", "look", "layout", "handDrawnSeed", "deterministicIds", "deterministicIDSeed", "fontSize"];

function config(theme: DiagramTheme): MermaidConfig {
  return {
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    darkMode: theme.dark,
    fontFamily: theme.font,
    themeVariables: { ...theme.colors, fontFamily: theme.font, fontSize: "14px" },
    // Gantt charts are wide: larger text and bars so that they stay readable once fitted to the answer's width.
    gantt: { fontSize: 13, sectionFontSize: 13, barHeight: 24, barGap: 6 },
    maxTextSize: DIAGRAM_LIMIT,
    maxEdges: 400,
    suppressErrorRendering: true,
    secure: LOCKED,
  } as MermaidConfig;
}

type Mermaid = (typeof import("mermaid"))["default"];
let library: Promise<Mermaid> | null = null;
/** Start loading Mermaid (once). */
export const loadMermaid = () => (library ??= import("mermaid").then((m) => m.default));

/** Drawn diagrams by (colours, text): the SVG, or null when Mermaid refused the text. */
const drawn = memo<string | null>(60);
const keyOf = (text: string, theme: DiagramTheme) => `${theme.signature}\u0000${text}`;

/** A diagram already drawn with these colours (undefined: not yet). */
export const drawnDiagram = (text: string, theme: DiagramTheme) => drawn.get(keyOf(text, theme));

let queue: Promise<unknown> = Promise.resolve();
let configured = "";
let counter = 0;

/** Draws a diagram (one at a time: Mermaid keeps one configuration). Null when Mermaid refuses it. */
export function drawDiagram(text: string, theme: DiagramTheme): Promise<string | null> {
  const key = keyOf(text, theme);
  if (drawn.has(key)) return Promise.resolve(drawn.get(key) ?? null);
  const job = queue.then(async () => {
    if (drawn.has(key)) return drawn.get(key) ?? null;
    const mermaid = await loadMermaid();
    if (configured !== theme.signature) {
      mermaid.initialize(config(theme));
      configured = theme.signature;
    }
    if (!(await mermaid.parse(text, { suppressErrors: true }))) return drawn.set(key, null);
    const id = `cendr-diagram-${++counter}`;
    try {
      const { svg } = await mermaid.render(id, text);
      return drawn.set(key, svg);
    } catch {
      return drawn.set(key, null);
    } finally {
      // What Mermaid may leave behind when it fails (its measuring element).
      for (const leftover of [id, `d${id}`, `i${id}`]) document.getElementById(leftover)?.remove();
    }
  });
  queue = job.catch(() => null);
  return job;
}

/** Follows the theme: a new value whenever the interface's colours change (Clair, Sombre, Atmosphère and its palette). */
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;
let version = 0;
export function subscribeTheme(listener: () => void) {
  listeners.add(listener);
  if (!observer && typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(() => {
      version++;
      for (const l of listeners) l();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-scheme", "data-theme", "data-ambient", "data-glass-tone"] });
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      observer?.disconnect();
      observer = null;
    }
  };
}
export const themeVersion = () => version;
