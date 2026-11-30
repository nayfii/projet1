import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type BrowserContext, type Page } from "@playwright/test";

/**
 * Accessibility checks with axe-core (docs/ACCESSIBILITY.md §3): WCAG 2.0, 2.1 and 2.2 A and AA rules on a page as it
 * stands (a menu or a dialog open included). Serious and critical violations fail the spec; moderate and minor ones
 * are recorded in the run's report (`E2E_A11Y_REPORT`, by default test-results/a11y-report.json) and listed in
 * docs/ACCESSIBILITY.md with why they stay.
 */
export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

export type A11yFinding = { page: string; rule: string; impact: string; help: string; targets: string[] };

const findings: A11yFinding[] = [];
const audited: string[] = [];

export type Scheme = "dark" | "light";

/** Shows the page in Sombre or Clair (the theme cookie, read by the root layout before the first paint). */
export async function setScheme(context: BrowserContext, scheme: Scheme) {
  const url = process.env.E2E_BASE_URL ?? "http://localhost:3000";
  await context.addCookies([{ name: "theme", value: scheme, url }]);
}

/**
 * Runs axe on the page (or on `include` only) and records what it finds. Serious and critical findings fail the test.
 * `E2E_A11Y_BEST_PRACTICE=1` also records axe's best-practice rules (landmarks, heading order…): advice beyond WCAG,
 * never failing, listed in docs/ACCESSIBILITY.md. `E2E_A11Y_RECORD_ONLY=1` records without failing (a first survey).
 */
export async function audit(page: Page, name: string, options: { include?: string; exclude?: string[] } = {}) {
  // Entrances end before the check (the contexts use reduced motion: 1 ms), fonts are loaded.
  await page.evaluate(() => document.fonts.ready);
  const bestPractice = process.env.E2E_A11Y_BEST_PRACTICE === "1";
  let builder = new AxeBuilder({ page }).withTags(bestPractice ? [...WCAG_TAGS, "best-practice"] : WCAG_TAGS);
  if (options.include) builder = builder.include(options.include);
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector);
  const result = await builder.analyze();
  audited.push(name);
  const mine = result.violations.map((v) => ({
    page: name,
    rule: v.id,
    // A best-practice rule is advice, whatever axe's impact: recorded, never blocking.
    impact: v.tags.some((tag) => WCAG_TAGS.includes(tag)) ? (v.impact ?? "unknown") : `advice (${v.impact ?? "unknown"})`,
    help: v.help,
    targets: v.nodes.slice(0, 8).map((n) => `${n.target.join(" ")}${n.failureSummary ? ` — ${n.failureSummary.split("\n").slice(1, 2).join(" ").trim()}` : ""}`),
  }));
  findings.push(...mine);
  writeReport();
  const blocking = mine.filter((f) => f.impact === "serious" || f.impact === "critical");
  if (process.env.E2E_A11Y_RECORD_ONLY !== "1") {
    expect(blocking, `${name}: ${blocking.map((b) => `${b.rule} (${b.impact}) ${b.targets.join(" | ")}`).join("\n")}`).toEqual([]);
  }
  return mine;
}

function writeReport() {
  const path = process.env.E2E_A11Y_REPORT ?? "test-results/a11y-report.json";
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ audited, findings }, null, 2));
}

/** The element that has the keyboard focus: its accessible description, and whether a focus indicator is drawn. */
export async function focused(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return { name: "", tag: "body", where: "", visible: false };
    const s = getComputedStyle(el);
    const outline = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0;
    // A ring drawn with box-shadow (Tailwind's ring-*) counts when it is not fully transparent.
    const ring = s.boxShadow !== "none" && !/^(rgba\([^)]*,\s*0\)\s*[^,]*,?\s*)+$/.test(s.boxShadow);
    const label = (el as HTMLInputElement).labels?.[0]?.textContent?.trim();
    const name = el.getAttribute("aria-label") || label || el.textContent?.trim().slice(0, 60) || el.getAttribute("placeholder") || el.tagName;
    const where = el.closest("main") ? "main" : el.closest("nav, aside, header") ? "menu" : el.closest("[role=dialog], [role=menu]") ? "overlay" : "other";
    return { name, tag: el.tagName.toLowerCase(), where, visible: outline || ring };
  });
}
