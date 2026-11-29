import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isNetworkError, runAction } from "@/lib/action-client";
import { fileNameFrom } from "@/lib/download";

/**
 * A network drop during a server action (FUNCTIONAL_AUDIT problem 2): a notice, and the screen with
 * what was typed stays; never the whole-page error. One shared mechanism, used everywhere.
 */
describe("server actions when the connection drops", () => {
  it("recognises the browser's network errors, and only them", () => {
    expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkError(new TypeError("NetworkError when attempting to fetch resource."))).toBe(true);
    expect(isNetworkError(new TypeError("Load failed"))).toBe(true);
    expect(isNetworkError(new TypeError("Cannot read properties of undefined (reading 'ok')"))).toBe(false);
    expect(isNetworkError(new Error("forbidden"))).toBe(false);
    expect(isNetworkError(null)).toBe(false);
  });

  it("runAction gives undefined offline and lets any other error through", async () => {
    await expect(runAction(async () => ({ ok: true }))).resolves.toEqual({ ok: true });
    await expect(runAction(async () => Promise.reject(new TypeError("Failed to fetch")))).resolves.toBeUndefined();
    await expect(runAction(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
  });

  // The pattern found by the audit: React's useTransition / useActionState around a server action,
  // whose network error replaced the page. Client components use the safe versions instead.
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
    });
  }
  const clientFiles = files(join(process.cwd(), "src")).filter((f) => !f.endsWith("action-client.ts") && /^\s*["']use client["'];/.test(readFileSync(f, "utf8")));

  it.each(clientFiles.map((f) => [f.replace(process.cwd(), "")]))("%s uses the network-safe action helpers", (file) => {
    const source = readFileSync(join(process.cwd(), file), "utf8");
    expect(source).not.toMatch(/\b(React\.)?useActionState\(/);
    expect(source).not.toMatch(/\b(React\.)?useTransition\(/);
  });
});

describe("downloads", () => {
  it("names the file as the route did", () => {
    expect(fileNameFrom('attachment; filename="budget-trimestriel.csv"')).toBe("budget-trimestriel.csv");
    expect(fileNameFrom("attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf")).toBe("résumé.pdf");
    expect(fileNameFrom("attachment; filename=plain.docx")).toBe("plain.docx");
    expect(fileNameFrom(null)).toBeNull();
  });
});
