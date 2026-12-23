import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { storedFilename, UPLOAD_BUCKETS, UPLOAD_LIMITS } from "@/modules/uploads/rules";
import { STUDIO_IMAGE_TYPES, studioImageType } from "@/modules/studio/types";

/**
 * Direct uploads (docs/SECURITY.md "Direct uploads"): the pure rules, and a guard that the app's own pages never go back
 * to sending a file through our functions (Vercel refuses a request body above about 4.5 MB; a server action takes 1 MB).
 * The routes and the storage are tested for real in tests/integration/direct-uploads.test.ts.
 */

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("direct upload rules", () => {
  it("a ticket is confirmed after the signed URL's two hours at most, and swept long after", () => {
    expect(UPLOAD_LIMITS.confirmMinutes).toBeGreaterThanOrEqual(120);
    expect(UPLOAD_LIMITS.confirmMinutes * 60).toBeLessThan(UPLOAD_LIMITS.sweepHours * 3600);
    expect(UPLOAD_LIMITS.perHour).toBeGreaterThan(0);
  });

  it("the buckets a ticket may name are the migration's", () => {
    const sql = readFileSync("supabase/migrations/20261201300001_direct_uploads.sql", "utf8");
    const listed = /bucket text not null check \(bucket in \(([^)]*)\)\)/.exec(sql)?.[1].match(/'([a-z-]+)'/g)?.map((s) => s.slice(1, -1));
    expect(listed?.sort()).toEqual([...UPLOAD_BUCKETS].sort());
  });

  it("a stored name keeps no control character and at most 255 characters", () => {
    expect(storedFilename("rapport\u0000\n final.pdf", "document.pdf")).toBe("rapport final.pdf");
    expect(storedFilename("\u0007\u0008", "document.pdf")).toBe("document.pdf");
    expect(storedFilename(`${"a".repeat(300)}.txt`, "x").length).toBe(255);
  });

  it("a Studio image's type comes from its name, else from the browser's type when it is one of ours", () => {
    expect(studioImageType("capture.PNG", "")).toBe("image/png");
    expect(studioImageType("photo.jpeg", "image/png")).toBe("image/jpeg");
    expect(studioImageType("photo.jpg", "")).toBe("image/jpeg");
    expect(studioImageType("anim.gif", "")).toBe("image/gif");
    expect(studioImageType("image.webp", "")).toBe("image/webp");
    expect(studioImageType("collé", "image/webp")).toBe("image/webp");
    expect(studioImageType("logo.svg", "image/svg+xml")).toBeNull();
    expect(studioImageType("page", "text/html")).toBeNull();
    // Whatever it returns is on the bucket's list (STUDIO_IMAGE_TYPES).
    for (const name of ["a.png", "a.jpg", "a.jpeg", "a.gif", "a.webp"]) expect(Object.keys(STUDIO_IMAGE_TYPES)).toContain(studioImageType(name, ""));
  });
});

describe("the app's pages send files straight to storage", () => {
  const sources = files(join(process.cwd(), "src"))
    .filter((f) => !f.includes(`${join("src", "app", "api")}`))
    .map((f) => ({ file: f.replace(process.cwd(), ""), source: readFileSync(f, "utf8") }));

  it("never post a file to the former attachment or document routes", () => {
    const former = /fetch\(\s*`\/api\/(conversations\/\$\{[^}]+\}\/attachments|memory\/\$\{[^}]+\}\/documents)`/;
    expect(sources.filter((s) => former.test(s.source)).map((s) => s.file)).toEqual([]);
  });

  it("Studio's editor no longer sends an image through a server action", () => {
    expect(sources.filter((s) => s.file.includes(join("studio", "ui")) && /\.uploadImage\(/.test(s.source)).map((s) => s.file)).toEqual([]);
  });

  it("each caller goes through the shared direct upload", () => {
    // A memory's documents have one door (`memory/ui/upload-document.ts`): its button, its page and Conscience use it.
    const callers = sources.filter((s) => /uploadThrough|sendToStorage/.test(s.source) && !s.file.includes(join("uploads", "ui"))).map((s) => s.file.split("/").pop());
    expect(callers.sort()).toEqual(["block-editor.tsx", "chat-composer.tsx", "run-form.tsx", "upload-document.ts"]);
  });
});
