import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import fr from "../../messages/fr.json";
import en from "../../messages/en.json";
import { CLIENT_NAMESPACES, pickMessages, type ClientArea } from "@/i18n/client-namespaces";

/**
 * Each part of the app gives its client components only the message namespaces they use
 * (src/i18n/client-namespaces.ts, PERFORMANCE_BASELINE §4 item 7). A static check, so that nothing
 * shows a missing translation: from every page and layout, follow the imports (static and `import()`),
 * note the namespaces of `useTranslations("…")` in client code ("use client" modules and what they
 * import; server actions are not followed), and compare with what the part gives.
 */

const ROOT = path.resolve(__dirname, "../..");
const SRC = path.join(ROOT, "src");
const APP = path.join(SRC, "app");

/**
 * Which provider covers which route files: a layout covers its folder; the invitation, two-step and
 * "suspended" screens render the sign-in frame (AuthLayout), which carries the "auth" provider.
 */
const AREAS: Record<ClientArea, { provider: string; routes: string[]; via?: string }> = {
  root: { provider: "src/app/layout.tsx", routes: ["src/app/layout.tsx", "src/app/error.tsx", "src/app/not-found.tsx"] },
  auth: { provider: "src/app/(auth)/layout.tsx", routes: ["src/app/(auth)/", "src/app/auth/", "src/app/suspended/", "src/app/invite/"], via: "@/app/(auth)/layout" },
  member: { provider: "src/app/(member)/layout.tsx", routes: ["src/app/(member)/"] },
  // The layout sits at the route group, above the `admin` segment (its loading shape is for entering it).
  admin: { provider: "src/app/(administration)/layout.tsx", routes: ["src/app/(administration)/"] },
  onboarding: { provider: "src/app/onboarding/layout.tsx", routes: ["src/app/onboarding/"] },
  platform: { provider: "src/app/platform/layout.tsx", routes: ["src/app/platform/"] },
  studio: { provider: "src/app/studio/layout.tsx", routes: ["src/app/studio/"] },
};

type ModuleInfo = { client: boolean; serverActions: boolean; imports: string[]; namespaces: string[]; text: string };
const cache = new Map<string, ModuleInfo>();

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.tsx`, `${base}.ts`, path.join(base, "index.tsx"), path.join(base, "index.ts")]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function read(file: string): ModuleInfo {
  const known = cache.get(file);
  if (known) return known;
  const text = fs.readFileSync(file, "utf8");
  const head = text.slice(0, 300);
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const imports: string[] = [];
  for (const m of code.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[\w*{}\s,]+?\s+from\s+)?["']([^"']+)["']/g)) {
    if (m[1]) continue; // types only: nothing runs
    const target = resolveImport(file, m[2]);
    if (target) imports.push(target);
  }
  for (const m of code.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) {
    const target = resolveImport(file, m[1]);
    if (target) imports.push(target);
  }
  const info: ModuleInfo = {
    client: /^\s*["']use client["']/m.test(head),
    serverActions: /^\s*["']use server["']/m.test(head),
    imports,
    namespaces: [...new Set([...code.matchAll(/useTranslations\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]))],
    text,
  };
  cache.set(file, info);
  return info;
}

/** Namespaces used by client code reachable from these entry files, with one file using each. */
function clientNamespaces(entries: string[]): Map<string, string> {
  const used = new Map<string, string>();
  const seen = new Set<string>();
  const stack: [string, boolean][] = entries.map((f) => [f, false]);
  while (stack.length) {
    const [file, inClient] = stack.pop()!;
    const info = read(file);
    // A server action called from the browser runs on the server: its translations are not sent.
    if (inClient && info.serverActions) continue;
    const client = inClient || info.client;
    const key = `${file}|${client}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (client) for (const ns of info.namespaces) if (!used.has(ns)) used.set(ns, path.relative(ROOT, file));
    for (const target of info.imports) stack.push([target, client]);
  }
  return used;
}

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const routeFiles = walk(APP)
  .filter((f) => /\/(page|layout|loading|error|not-found|template|default|global-error)\.tsx$/.test(f))
  .map((f) => path.relative(ROOT, f));

const areaOf = (file: string): ClientArea[] =>
  (Object.keys(AREAS) as ClientArea[]).filter((area) => AREAS[area].routes.some((r) => (r.endsWith("/") ? file.startsWith(r) : file === r)));
const covers = (given: readonly string[], ns: string) => given.some((g) => ns === g || ns.startsWith(`${g}.`));
const lookup = (messages: object, dotted: string) => dotted.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], messages);

describe("client messages per part of the app", () => {
  it("assigns every page and layout to exactly one part", () => {
    for (const file of routeFiles) expect(areaOf(file), file).toHaveLength(1);
  });

  it("gives each part's messages from its layout, around the whole page", () => {
    for (const [area, { provider, routes, via }] of Object.entries(AREAS) as [ClientArea, (typeof AREAS)[ClientArea]][]) {
      expect(read(path.join(ROOT, provider)).text, provider).toContain(`clientMessages("${area}")`);
      // A screen outside the provider's folder renders the provider's layout itself.
      const folder = path.dirname(provider) + "/";
      for (const file of routeFiles.filter((f) => areaOf(f)[0] === area && !f.startsWith(folder) && routes.some((r) => r.endsWith("/")))) {
        const own = read(path.join(ROOT, file)).text;
        const layout = path.join(ROOT, path.dirname(file), "layout.tsx");
        const texts = [own, ...(fs.existsSync(layout) ? [read(layout).text] : [])];
        expect(texts.some((t) => via !== undefined && t.includes(`from "${via}"`)), `${file} renders ${provider}`).toBe(true);
      }
    }
  });

  for (const area of Object.keys(AREAS) as ClientArea[]) {
    it(`${area}: every namespace a client component uses is given, and nothing more`, () => {
      const entries = routeFiles.filter((f) => areaOf(f)[0] === area).map((f) => path.join(ROOT, f));
      const used = clientNamespaces(entries);
      const given = CLIENT_NAMESPACES[area];
      const missing = [...used].filter(([ns]) => !covers(given, ns)).map(([ns, file]) => `${ns} (${file})`);
      expect(missing, `add to CLIENT_NAMESPACES.${area}`).toEqual([]);
      const unused = given.filter((g) => ![...used.keys()].some((ns) => covers([g], ns)));
      expect(unused, `remove from CLIENT_NAMESPACES.${area} (no client component uses it)`).toEqual([]);
      for (const g of given) {
        expect(lookup(fr, g), `messages/fr.json: ${g}`).toBeTypeOf("object");
        expect(lookup(en, g), `messages/en.json: ${g}`).toBeTypeOf("object");
      }
    });
  }

  it("picks namespaces and parts of namespaces, in their nesting", () => {
    const all = { a: { x: "1" }, b: { c: { y: "2" }, d: { z: "3" } }, e: { w: "4" } };
    expect(pickMessages(all, ["a", "b.c"])).toEqual({ a: { x: "1" }, b: { c: { y: "2" } } });
    expect(pickMessages(all, ["b.c", "b.d", "missing"])).toEqual({ b: { c: { y: "2" }, d: { z: "3" } } });
    // The member app's messages are far smaller than the whole catalogue (the point of the split).
    const size = (o: object) => JSON.stringify(o).length;
    expect(size(pickMessages(fr, CLIENT_NAMESPACES.auth))).toBeLessThan(size(fr) / 10);
  });
});

