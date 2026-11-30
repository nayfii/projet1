/**
 * Contrast from the design tokens (docs/ACCESSIBILITY.md §2): reads the custom properties of `src/app/appearance.css`
 * the way the browser cascades them on <html>, resolves `var()`, `calc()` and `color-mix()`, converts hex, rgb() and
 * oklch() to sRGB, and computes WCAG 2.2 contrast ratios. Test code only: nothing here ships to the browser.
 */

export type Rgba = { r: number; g: number; b: number; a: number };

/** The attributes the root layout writes on <html> (src/app/layout.tsx). */
export type HtmlState = { theme: "light" | "dark" | "system" | "atmosphere"; scheme: "light" | "dark"; glassTone: "clear" | "tinted"; ambient?: string };

type Rule = { selector: string; specificity: [number, number, number]; order: number; decls: Map<string, string> };

// ── CSS: the rules that set custom properties on <html> ────────────────────────────────────────────────────────────

/** Strips comments and collects top-level rules whose selector targets <html> alone (no @media, @supports or @layer). */
export function rootRules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  let depth = 0;
  let start = 0;
  let order = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") {
      if (depth === 0) {
        const prelude = text.slice(start, i).trim();
        const end = matchingBrace(text, i);
        if (!prelude.startsWith("@")) {
          const body = text.slice(i + 1, end);
          for (const selector of prelude.split(",").map((s) => s.trim())) {
            const specificity = rootSpecificity(selector);
            if (specificity) rules.push({ selector, specificity, order: order++, decls: declarations(body) });
          }
        }
        i = end;
        start = end + 1;
        continue;
      }
      depth++;
    } else if (c === "}") {
      depth--;
    }
  }
  return rules;
}

function matchingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i;
  }
  throw new Error("unbalanced braces in the stylesheet");
}

function declarations(body: string): Map<string, string> {
  const decls = new Map<string, string>();
  for (const part of body.split(";")) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    const name = part.slice(0, at).trim();
    if (name.startsWith("--")) decls.set(name, part.slice(at + 1).trim());
  }
  return decls;
}

/** A compound selector made only of `html`, `:root`, `[attr="v"]` and `:not([attr="v"])`; null for anything else. */
function rootSpecificity(selector: string): [number, number, number] | null {
  if (!/^(html)?(:root|\[[^\]]+\]|:not\(\[[^\]]+\]\))+$/.test(selector) || !selector.includes(":root")) return null;
  const classes = (selector.match(/:root|\[[^\]]+\]/g) ?? []).length;
  return [0, classes, selector.startsWith("html") ? 1 : 0];
}

function attributeOf(state: HtmlState, name: string): string | undefined {
  if (name === "data-theme") return state.theme;
  if (name === "data-scheme") return state.scheme;
  if (name === "data-glass-tone") return state.glassTone;
  if (name === "data-ambient") return state.ambient;
  return undefined;
}

function matches(selector: string, state: HtmlState): boolean {
  const negated = new Set<string>();
  for (const m of selector.matchAll(/:not\((\[[^\]]+\])\)/g)) negated.add(m[1]);
  for (const m of selector.matchAll(/\[([a-z-]+)="([^"]*)"\]/g)) {
    const holds = attributeOf(state, m[1]) === m[2];
    if (negated.has(m[0]) ? holds : !holds) return false;
  }
  return true;
}

/** The custom properties of <html> in that state, cascaded by specificity then source order. */
export function tokensFor(css: string, state: HtmlState): Map<string, string> {
  const winning = rootRules(css)
    .filter((r) => matches(r.selector, state))
    .sort((a, b) => compareSpecificity(a.specificity, b.specificity) || a.order - b.order);
  const tokens = new Map<string, string>();
  for (const rule of winning) for (const [k, v] of rule.decls) tokens.set(k, v);
  return tokens;
}

function compareSpecificity(a: [number, number, number], b: [number, number, number]) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

// ── Values ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Replaces every `var(--x[, fallback])` by its value, recursively. */
export function substitute(value: string, tokens: Map<string, string>, depth = 0): string {
  if (depth > 20) throw new Error(`var() cycle in ${value}`);
  let out = "";
  let i = 0;
  while (i < value.length) {
    const at = value.indexOf("var(", i);
    if (at < 0) {
      out += value.slice(i);
      break;
    }
    out += value.slice(i, at);
    const end = closingParen(value, at + 3);
    const inner = value.slice(at + 4, end);
    const comma = topLevelComma(inner);
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    const fallback = comma < 0 ? undefined : inner.slice(comma + 1).trim();
    const raw = tokens.get(name) ?? fallback;
    if (raw === undefined) throw new Error(`undefined token ${name}`);
    out += substitute(raw, tokens, depth + 1);
    i = end + 1;
  }
  return out;
}

function closingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  throw new Error(`unbalanced parentheses in ${text}`);
}

function topLevelComma(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (text[i] === "," && depth === 0) return i;
  }
  return -1;
}

/** Evaluates `calc(a * b)` and `calc(a + b)` on plain numbers (all the tokens use). */
function evaluateCalc(value: string): string {
  let out = value;
  for (let guard = 0; out.includes("calc(") && guard < 50; guard++) {
    out = out.replace(/calc\(([^()]*)\)/g, (_, expr: string) => {
      const m = expr.trim().match(/^(-?[\d.]+)\s*([*/+-])\s*(-?[\d.]+)$/);
      if (!m) throw new Error(`unsupported calc(${expr})`);
      const [a, op, b] = [Number(m[1]), m[2], Number(m[3])];
      return String(op === "*" ? a * b : op === "/" ? a / b : op === "+" ? a + b : a - b);
    });
  }
  return out;
}

/** The colour a token resolves to in that state (sRGB, with its alpha). */
export function tokenColor(tokens: Map<string, string>, expression: string): Rgba {
  return parseColor(evaluateCalc(substitute(expression, tokens)));
}

export function parseColor(input: string): Rgba {
  const value = input.trim();
  if (value === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  if (value.startsWith("#")) return hex(value);
  const fn = value.match(/^([a-z-]+)\(([\s\S]*)\)$/);
  if (!fn) throw new Error(`unsupported colour ${value}`);
  const [, name, args] = fn;
  if (name === "color-mix") return colorMix(args);
  const [channels, alphaPart] = args.split("/");
  const parts = channels.trim().split(/\s+/);
  const alpha = alphaPart === undefined ? 1 : number(alphaPart.trim(), 1);
  if (name === "oklch") return { ...oklchToSrgb(number(parts[0], 1), number(parts[1], 0.4), number(parts[2], 360)), a: alpha };
  if (name === "rgb" || name === "rgba") return { r: number(parts[0], 255) / 255, g: number(parts[1], 255) / 255, b: number(parts[2], 255) / 255, a: alpha };
  throw new Error(`unsupported colour function ${name}`);
}

function number(text: string, percentScale: number): number {
  return text.endsWith("%") ? (Number(text.slice(0, -1)) / 100) * percentScale : Number(text);
}

function hex(value: string): Rgba {
  let h = value.slice(1);
  if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) : 1 };
}

/** `color-mix(in <space>, A p%, B [q%])` with premultiplied alpha (CSS Color 5); srgb, oklab and oklch. */
function colorMix(args: string): Rgba {
  const first = topLevelComma(args);
  const space = args.slice(0, first).replace(/^\s*in\s+/, "").trim();
  const rest = args.slice(first + 1);
  const second = topLevelComma(rest);
  const [a, pa] = mixPart(rest.slice(0, second));
  const [b, pb] = mixPart(rest.slice(second + 1));
  let wa = pa ?? (pb === undefined ? 0.5 : 1 - pb);
  let wb = pb ?? 1 - wa;
  const sum = wa + wb;
  const scale = sum < 1 ? sum : 1;
  wa /= sum;
  wb /= sum;
  const alpha = a.a * wa + b.a * wb;
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
  // A transparent side lends nothing but its alpha (its colour channels are "missing" after premultiplication).
  if (b.a === 0) return { ...a, a: alpha * scale };
  if (a.a === 0) return { ...b, a: alpha * scale };
  if (space === "srgb") {
    const mix = (x: number, y: number) => (x * a.a * wa + y * b.a * wb) / alpha;
    return { r: mix(a.r, b.r), g: mix(a.g, b.g), b: mix(a.b, b.b), a: alpha * scale };
  }
  if (space === "oklab" || space === "oklch") {
    const la = srgbToOklab(a);
    const lb = srgbToOklab(b);
    const mix = (x: number, y: number) => (x * a.a * wa + y * b.a * wb) / alpha;
    return { ...oklabToSrgb(mix(la.L, lb.L), mix(la.A, lb.A), mix(la.B, lb.B)), a: alpha * scale };
  }
  throw new Error(`unsupported color-mix space ${space}`);
}

function mixPart(text: string): [Rgba, number | undefined] {
  const m = text.trim().match(/^([\s\S]*?)(?:\s+(-?[\d.]+)%)?$/);
  return [parseColor(m![1]), m![2] === undefined ? undefined : Number(m![2]) / 100];
}

// ── Colour spaces ──────────────────────────────────────────────────────────────────────────────────────────────────

function oklchToSrgb(L: number, C: number, H: number) {
  const h = (H * Math.PI) / 180;
  return oklabToSrgb(L, C * Math.cos(h), C * Math.sin(h));
}

function oklabToSrgb(L: number, A: number, B: number) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const b = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  // Out-of-gamut values are clipped, as the browser paints them on an sRGB screen.
  return { r: encode(r), g: encode(g), b: encode(b) };
}

function srgbToOklab(c: Rgba) {
  const [r, g, b] = [decode(c.r), decode(c.g), decode(c.b)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    A: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    B: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const encode = (x: number) => clamp(x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
const decode = (x: number) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));

// ── WCAG ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Paints `top` over `bottom` (source-over, in sRGB as browsers composite). */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const ch = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: ch(top.r, bottom.r), g: ch(top.g, bottom.g), b: ch(top.b, bottom.b), a };
}

/** Paints layers bottom first: `flatten(page, card, text)`. The first layer must be opaque. */
export function flatten(...layers: Rgba[]): Rgba {
  return layers.slice(1).reduce((below, layer) => over(layer, below), layers[0]);
}

export function luminance(c: Rgba): number {
  return 0.2126 * decode(c.r) + 0.7152 * decode(c.g) + 0.0722 * decode(c.b);
}

/** WCAG 2.2 contrast ratio between two opaque colours, 1 to 21. */
export function contrast(a: Rgba, b: Rgba): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

export function toHex(c: Rgba): string {
  const h = (x: number) => Math.round(clamp(x) * 255).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}
