import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { paletteStyles } from "@/lib/ambient/css";
import { PALETTES } from "@/lib/ambient/palettes";
import { contrast, flatten, parseColor, tokenColor, tokensFor, toHex, type HtmlState, type Rgba } from "../helpers/contrast";

/**
 * WCAG 2.2 AA contrast computed from the design tokens (docs/ACCESSIBILITY.md §2; FEATURE_MATRIX DES-02). The tokens are
 * read from `src/app/appearance.css` as the browser cascades them on <html>, so a token changed there is checked here.
 * Text: 4.5:1 (1.4.3). Focus ring and the switch that is on: 3:1 against what is around them (1.4.11).
 */
const css = readFileSync(path.resolve(__dirname, "../../src/app/appearance.css"), "utf8");

const TEXT = 4.5;
const UI = 3;

const SCHEMES: { name: string; state: HtmlState }[] = [
  { name: "Sombre", state: { theme: "dark", scheme: "dark", glassTone: "clear" } },
  { name: "Clair", state: { theme: "light", scheme: "light", glassTone: "clear" } },
  // "Système" follows the computer: the same tokens as Sombre or Clair (data-scheme decides).
  { name: "Système (sombre)", state: { theme: "system", scheme: "dark", glassTone: "clear" } },
  { name: "Système (clair)", state: { theme: "system", scheme: "light", glassTone: "clear" } },
  // The tinted glass is Atmosphère's: Clair and Sombre stay neutral whatever is chosen.
  { name: "Sombre, verre teinté choisi", state: { theme: "dark", scheme: "dark", glassTone: "tinted" } },
];

/** Every surface level (CLAUDE.md §14), as the layers painted under the text, page first. */
const SURFACES: Record<string, string[]> = {
  "page (level 0)": ["--background"],
  "menu (level 1)": ["--background", "--sidebar-surface"],
  "menu row under the mouse": ["--background", "--sidebar-surface", "--sidebar-hover"],
  "menu row of the current page": ["--background", "--sidebar-surface", "--sidebar-selected"],
  "card, field (level 2)": ["--background", "--card"],
  "message box": ["--background", "--composer"],
  "person's bubble": ["--background", "--bubble"],
  "popover, dialog (level 3)": ["--background", "--popover"],
  "hover, current row (level 4)": ["--background", "--accent"],
  "chip on the page (muted)": ["--background", "--muted"],
  "chip in a card (muted)": ["--background", "--card", "--muted"],
  "secondary button": ["--background", "--secondary"],
};

const TEXT_TOKENS = ["--foreground", "--muted-foreground", "--brand", "--destructive", "--success", "--warning"];

function scheme(state: HtmlState, extraCss = "") {
  const tokens = tokensFor(css + "\n" + extraCss, state);
  const color = (expression: string) => tokenColor(tokens, expression);
  const stack = (layers: string[]) => flatten(...layers.map((l) => color(l.startsWith("--") ? `var(${l})` : l)));
  return { tokens, color, stack };
}

function ratio(text: Rgba, background: Rgba) {
  return contrast(flatten(background, text), background);
}

describe.each(SCHEMES)("$name: text on every surface level", ({ state }) => {
  const { color, stack } = scheme(state);

  it("the levels are opaque (no text on glass outside Atmosphère), so what is under them does not change the result", () => {
    for (const level of ["--background", "--sidebar-surface", "--card", "--composer", "--bubble", "--popover", "--accent", "--muted", "--secondary"]) {
      expect(color(`var(${level})`).a, level).toBeGreaterThan(0.99);
    }
  });

  for (const token of TEXT_TOKENS) {
    it(`${token} reaches 4.5:1 on every level`, () => {
      const failures = Object.entries(SURFACES)
        .map(([name, layers]) => ({ name, value: ratio(color(`var(${token})`), stack(layers)) }))
        .filter((r) => r.value < TEXT)
        .map((r) => `${r.name}: ${r.value.toFixed(2)}`);
      expect(failures).toEqual([]);
    });
  }

  it("the menu's section titles (`.sidebar-label`, 85 % of the secondary text) reach 4.5:1 on the menu, also under the mouse", () => {
    const label = color("color-mix(in oklch, var(--muted-foreground) 85%, transparent)");
    for (const name of ["menu (level 1)", "menu row under the mouse"]) {
      expect(ratio(label, stack(SURFACES[name])), name).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("text on filled buttons and badges reaches 4.5:1", () => {
    const pairs: [string, string][] = [
      ["--primary-foreground", "--primary"],
      ["--brand-foreground", "--brand"],
      ["--destructive-foreground", "--destructive"],
      ["--card-foreground", "--card"],
      ["--popover-foreground", "--popover"],
      ["--secondary-foreground", "--secondary"],
      ["--accent-foreground", "--accent"],
      ["--avatar-foreground", "--avatar-surface"],
    ];
    for (const [text, fill] of pairs) {
      const background = stack(["--background", fill]);
      expect(ratio(color(`var(${text})`), background), `${text} on ${fill}`).toBeGreaterThanOrEqual(TEXT);
      // A filled button under the mouse (`hover:bg-*/90`).
      const hovered = flatten(stack(["--background"]), color(`color-mix(in oklab, var(${fill}) 90%, transparent)`));
      if (fill !== "--card" && fill !== "--popover") expect(ratio(color(`var(${text})`), hovered), `${text} on ${fill} at 90 %`).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("notices: the status colour, the text and the secondary text reach 4.5:1 on their soft fill", () => {
    for (const status of ["destructive", "success", "warning", "brand"]) {
      for (const below of ["page (level 0)", "card, field (level 2)", "popover, dialog (level 3)"]) {
        const fill = flatten(stack(SURFACES[below]), color(`var(--${status}-soft)`));
        expect(ratio(color(`var(--${status})`), fill), `--${status} on --${status}-soft over ${below}`).toBeGreaterThanOrEqual(TEXT);
        expect(ratio(color("var(--foreground)"), fill), `--foreground on --${status}-soft over ${below}`).toBeGreaterThanOrEqual(TEXT);
        if (below !== "popover, dialog (level 3)") {
          expect(ratio(color("var(--muted-foreground)"), fill), `--muted-foreground on --${status}-soft over ${below}`).toBeGreaterThanOrEqual(TEXT);
        }
      }
    }
  });

  it("highlighted code reaches 4.5:1 in a code block and on a card", () => {
    const block = flatten(stack(["--background"]), color("color-mix(in oklab, var(--muted) 60%, transparent)"));
    for (const kind of ["keyword", "string", "number", "comment", "function", "type", "attr", "tag"]) {
      expect(ratio(color(`var(--code-${kind})`), block), `--code-${kind} in a code block`).toBeGreaterThanOrEqual(TEXT);
      expect(ratio(color(`var(--code-${kind})`), stack(["--background", "--card"])), `--code-${kind} on a card`).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("the focus ring reaches 3:1 against every level", () => {
    for (const [name, layers] of Object.entries(SURFACES)) expect(ratio(color("var(--ring)"), stack(layers)), name).toBeGreaterThanOrEqual(UI);
  });

  it("a switch that is on reaches 3:1 against the card and the popover it sits on", () => {
    for (const name of ["card, field (level 2)", "popover, dialog (level 3)", "page (level 0)"]) {
      expect(ratio(color("var(--lg-on)"), stack(SURFACES[name])), name).toBeGreaterThanOrEqual(UI);
    }
  });

  it("the departments' and providers' icons (pastel inks) reach 3:1 on their tint", () => {
    for (const pastel of ["lavender", "peach", "mint", "sky"]) {
      const tint = flatten(stack(["--background", "--card"]), color(`color-mix(in oklab, var(--pastel-${pastel}) 18%, transparent)`));
      expect(ratio(color(`var(--pastel-${pastel}-ink)`), tint), pastel).toBeGreaterThanOrEqual(UI);
    }
  });
});

describe("Sombre and Clair keep the founder's surfaces (CLAUDE.md §14)", () => {
  it.each([
    ["Sombre", SCHEMES[0].state, { "--surface-0": "#09090b", "--surface-1": "#101012", "--surface-2": "#18181b", "--surface-3": "#222225", "--surface-4": "#2c2c30", "--line": "#38383d" }],
    ["Clair", SCHEMES[1].state, { "--surface-0": "#f4f4f5", "--surface-1": "#fafafa", "--surface-2": "#ffffff", "--surface-3": "#ffffff", "--surface-4": "#ebebee", "--line": "#e4e4e7" }],
  ] as const)("%s", (_name, state, levels) => {
    const { color } = scheme(state);
    for (const [token, value] of Object.entries(levels)) expect(toHex(color(`var(${token})`)), token).toBe(value);
  });
});

/**
 * Atmosphère: glass over a living background drawn by the graphics chip. What can be checked from the tokens: text on
 * each glass level over the palette's own base and deep colours (the background under most of the screen and the
 * stand-in gradient before the canvas draws), and on popovers and dialogs (the most opaque glass) over every colour of
 * the palette. What cannot: the moving light itself under a card, the menu or plain text (docs/ACCESSIBILITY.md §2.4).
 */
describe.each(PALETTES.flatMap((p) => (["clear", "tinted"] as const).map((glassTone) => ({ id: p.id, palette: p, glassTone }))))(
  "Atmosphère $id, glass $glassTone",
  ({ palette, glassTone }) => {
    const { color } = scheme({ theme: "atmosphere", scheme: palette.scheme, glassTone, ambient: palette.id }, paletteStyles());
    const background = (key: keyof typeof palette.colors) => parseColor(palette.colors[key]);

    it("text on every glass level over the palette's base and deep colours reaches 4.5:1", () => {
      for (const key of ["base", "deep"] as const) {
        for (const glass of ["--glass-subtle", "--glass-standard", "--glass-elevated", "--glass-solid"]) {
          const surface = flatten(background(key), color(`var(${glass})`));
          for (const token of ["--foreground", "--muted-foreground", "--brand"]) {
            expect(ratio(color(`var(${token})`), surface), `${token} on ${glass} over ${key}`).toBeGreaterThanOrEqual(TEXT);
          }
        }
      }
    });

    it("text in popovers and dialogs reaches 4.5:1 over every colour of the palette", () => {
      for (const key of ["base", "deep", "c1", "c2", "c3", "c4"] as const) {
        const surface = flatten(background(key), color("var(--glass-solid)"));
        for (const token of ["--foreground", "--muted-foreground"]) {
          expect(ratio(color(`var(${token})`), surface), `${token} over ${key}`).toBeGreaterThanOrEqual(TEXT);
        }
      }
    });

    it("text on filled buttons reaches 4.5:1", () => {
      expect(contrast(color("var(--primary-foreground)"), color("var(--primary)"))).toBeGreaterThanOrEqual(TEXT);
      expect(contrast(color("var(--brand-foreground)"), color("var(--brand)"))).toBeGreaterThanOrEqual(TEXT);
      expect(ratio(color("var(--destructive-foreground)"), color("var(--destructive)"))).toBeGreaterThanOrEqual(TEXT);
    });
  },
);

describe("the colour arithmetic", () => {
  it("matches WCAG's reference values", () => {
    expect(contrast(parseColor("#000"), parseColor("#fff"))).toBeCloseTo(21, 5);
    expect(contrast(parseColor("#777777"), parseColor("#ffffff"))).toBeCloseTo(4.48, 2);
    expect(toHex(parseColor("oklch(0.6279 0.2577 29.23)"))).toBe("#ff0000");
    expect(toHex(parseColor("oklch(1 0 0)"))).toBe("#ffffff");
  });

  it("composites translucent layers and resolves color-mix like the browser", () => {
    const tokens = tokensFor(":root { --a: #ffffff; --b: color-mix(in srgb, var(--a) 50%, #000000); --c: color-mix(in oklch, var(--a) 40%, transparent); }", {
      theme: "dark",
      scheme: "dark",
      glassTone: "clear",
    });
    expect(toHex(tokenColor(tokens, "var(--b)"))).toBe("#808080");
    const c = tokenColor(tokens, "var(--c)");
    expect(c.a).toBeCloseTo(0.4, 5);
    expect(toHex(flatten(parseColor("#000000"), c))).toBe("#666666");
  });

  it("cascades the rules on <html> by specificity, then order", () => {
    const sheet = `html:root:not([data-theme="atmosphere"])[data-scheme="light"] { --x: #111111 } :root[data-scheme="light"] { --x: #222222 } :root { --x: #333333 } @media print { :root { --x: #444444 } }`;
    expect(toHex(tokenColor(tokensFor(sheet, { theme: "light", scheme: "light", glassTone: "clear" }), "var(--x)"))).toBe("#111111");
    expect(toHex(tokenColor(tokensFor(sheet, { theme: "atmosphere", scheme: "light", glassTone: "clear" }), "var(--x)"))).toBe("#222222");
    expect(toHex(tokenColor(tokensFor(sheet, { theme: "dark", scheme: "dark", glassTone: "clear" }), "var(--x)"))).toBe("#333333");
  });
});
