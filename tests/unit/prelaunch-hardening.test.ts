import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cronAuthorization, sameSecret } from "@/lib/auth/secrets";
import { declaredUploadSize, MULTIPART_ENVELOPE_BYTES, refuseUploadSize } from "@/lib/upload-size";
import { ATTACHMENT_TYPES, DOCUMENT_EXTENSIONS, MAX_ATTACHMENT_BYTES, MAX_DOCUMENT_BYTES } from "@/modules/documents/file-types";
import { GENERATED_IMAGE_TYPES } from "@/modules/images/types";
import { AUDIO_EXTENSIONS, MEETING_MEDIA_TYPES, storedMediaType, VIDEO_EXTENSIONS } from "@/modules/meetings/rules";
import { STUDIO_IMAGE_MAX_BYTES, STUDIO_IMAGE_TYPES } from "@/modules/studio/types";
import { RATE_LIMITS } from "@/modules/usage/rate-limits";

/**
 * Mission 29, pre-launch hardening (docs/SECURITY.md "Pre-launch review", P1, P2, P4, P6): what the database holds is
 * compared with the app's own lists, read from the migrations, so neither can change without the other.
 * The database side is tested in tests/integration/prelaunch-hardening.test.ts.
 */
const MIGRATIONS = readdirSync("supabase/migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort();
const migration = (file: string) => readFileSync(`supabase/migrations/${file}`, "utf8").replace(/--[^\n]*/g, "");
const quoted = (list: string) => [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
const sorted = (values: Iterable<string>) => [...new Set(values)].sort();

/** Each bucket's latest allowed types and size limit, as the migrations leave them. */
function bucketSettings() {
  const buckets = new Map<string, { types: string[]; maxBytes: number }>();
  for (const file of MIGRATIONS) {
    const pattern = /update storage\.buckets\s+set allowed_mime_types = array\[([^\]]*)\],\s*file_size_limit = (\d+)\s+where id = '([a-z0-9-]+)'/g;
    for (const m of migration(file).matchAll(pattern)) buckets.set(m[3], { types: quoted(m[1]), maxBytes: Number(m[2]) });
  }
  return buckets;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}

describe("P1 — the buckets people upload to accept the app's own file types", () => {
  const buckets = bucketSettings();
  // "openxmlformats" (Word, Excel) is fine: an XML document type is "…/xml" or "…+xml".
  const DANGEROUS = /svg|html|\/xml|\+xml|javascript|ecmascript|octet-stream|\*/;

  it("chat attachments: the attachments' types and the generated images' types, nothing else", () => {
    const app = sorted([...Object.values(ATTACHMENT_TYPES).map((t) => t.mime), ...GENERATED_IMAGE_TYPES]);
    expect(sorted(buckets.get("chat-attachments")?.types ?? [])).toEqual(app);
  });

  it("memory documents: the documents' types, nothing else", () => {
    const app = sorted(DOCUMENT_EXTENSIONS.map((ext) => ATTACHMENT_TYPES[ext].mime));
    expect(sorted(buckets.get("memory-documents")?.types ?? [])).toEqual(app);
  });

  it("Studio files: the images a Knowledge document takes, nothing else", () => {
    expect(sorted(buckets.get("scale-files")?.types ?? [])).toEqual(sorted(Object.keys(STUDIO_IMAGE_TYPES)));
  });

  it("never a type a browser runs (SVG, HTML, XML, scripts) or a catch-all", () => {
    expect(buckets.size).toBeGreaterThanOrEqual(3);
    for (const [id, { types }] of buckets) for (const type of types) expect(type, `${id}: ${type}`).not.toMatch(DANGEROUS);
  });

  it("a meeting import is stored with a type of the meeting bucket's list, whatever the browser claims", () => {
    const kinds = [...AUDIO_EXTENSIONS.map((e) => ["audio", e] as const), ...VIDEO_EXTENSIONS.map((e) => ["video", e] as const), ["audio", "flac"] as const];
    for (const [kind, ext] of kinds) {
      for (const claimed of ["", "application/octet-stream", "audio/flac", "video/x-matroska", "audio/x-m4a", "image/svg+xml"]) {
        expect(MEETING_MEDIA_TYPES, `${ext} ${claimed}`).toContain(storedMediaType(`f.${ext}`, claimed, kind));
      }
    }
    expect(storedMediaType("f.opus", "", "audio")).toBe("audio/ogg");
    expect(storedMediaType("f.mkv", "video/x-matroska", "video")).toBe("video/webm");
    expect(storedMediaType("f.webm", "video/webm", "audio")).toBe("audio/webm");
    expect(storedMediaType("f.bin", "audio/x-m4a", "audio")).toBe("audio/x-m4a");
  });

  it("size limits never below the app's own, so the app's uploads are never refused by the bucket", () => {
    expect(buckets.get("chat-attachments")!.maxBytes).toBeGreaterThanOrEqual(MAX_ATTACHMENT_BYTES);
    expect(buckets.get("memory-documents")!.maxBytes).toBe(MAX_DOCUMENT_BYTES);
    expect(buckets.get("scale-files")!.maxBytes).toBeGreaterThanOrEqual(STUDIO_IMAGE_MAX_BYTES);
  });
});

describe("P2 — the rate limiter's kinds of request are bound in SQL", () => {
  /** The names of the latest `take_rate_limit` the migrations define. */
  const sqlBuckets = () => {
    let names: string[] | null = null;
    for (const file of MIGRATIONS) {
      const body = /create or replace function public\.take_rate_limit\([\s\S]*?\$\$([\s\S]*?)\$\$/.exec(migration(file))?.[1];
      if (body) names = quoted(/v_buckets constant text\[\] := array\[([^\]]*)\]/.exec(body)?.[1] ?? "");
    }
    return names ?? [];
  };

  it("accepts exactly the names of RATE_LIMITS (a name missing in SQL would silently stop being limited)", () => {
    expect(sorted(sqlBuckets())).toEqual(sorted(Object.keys(RATE_LIMITS)));
  });

  it("names fit the counters' table check", () => {
    for (const name of Object.keys(RATE_LIMITS)) expect(name).toMatch(/^[a-z_]{1,40}$/);
  });
});

describe("P4 — secrets compared in constant time", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("tells equal from different secrets, whatever their lengths", () => {
    expect(sameSecret("Bearer s3cr3t", "Bearer s3cr3t")).toBe(true);
    expect(sameSecret("Bearer s3cr3u", "Bearer s3cr3t")).toBe(false);
    expect(sameSecret("Bearer s3cr3", "Bearer s3cr3t")).toBe(false);
    expect(sameSecret("", "Bearer s3cr3t")).toBe(false);
    expect(sameSecret("é", "e")).toBe(false);
  });

  it("our clock: only `Bearer <CRON_SECRET>`, and never without a configured secret", () => {
    const call = (authorization?: string) => new Request("http://localhost/api/cron/workflows", { headers: authorization ? { authorization } : {} });
    vi.stubEnv("CRON_SECRET", "");
    expect(cronAuthorization(call("Bearer "))).toEqual({ ok: false, configured: false });
    vi.stubEnv("CRON_SECRET", "  long-random-secret  ");
    expect(cronAuthorization(call("Bearer long-random-secret"))).toEqual({ ok: true, configured: true });
    for (const wrong of [undefined, "Bearer long-random-secreT", "Bearer long-random-secret2", "bearer long-random-secret", "long-random-secret", "Bearer "]) {
      expect(cronAuthorization(call(wrong)), String(wrong)).toEqual({ ok: false, configured: true });
    }
  });

  it("one helper for every route of our clock and for the webhooks: no other comparison of a secret", () => {
    const cronRoutes = sourceFiles("src/app/api/cron").filter((f) => f.endsWith("route.ts"));
    expect(cronRoutes.length).toBeGreaterThanOrEqual(1);
    for (const file of cronRoutes) expect(readFileSync(file, "utf8"), file).toMatch(/cronAuthorization\(request\)/);
    for (const file of sourceFiles("src").filter((f) => !f.endsWith(join("lib", "auth", "secrets.ts")))) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/process\.env\.CRON_SECRET|timingSafeEqual/);
    }
  });
});

describe("P6 — upload routes read the declared size before the body", () => {
  const post = (length?: string) => new Request("http://localhost/api/x", { method: "POST", headers: length === undefined ? {} : { "content-length": length } });

  it("refuses a body without a declared length, or longer than the file limit plus the form's envelope", () => {
    expect(declaredUploadSize(post(), 1000)).toBe("length_required");
    for (const bad of ["", "abc", "-1", "1e9", "12.5"]) expect(declaredUploadSize(post(bad), 1000), bad).toBe("length_required");
    expect(declaredUploadSize(post("0"), 1000)).toBe("ok");
    expect(declaredUploadSize(post(String(1000 + MULTIPART_ENVELOPE_BYTES)), 1000)).toBe("ok");
    expect(declaredUploadSize(post(String(1000 + MULTIPART_ENVELOPE_BYTES + 1)), 1000)).toBe("too_large");
  });

  it("answers 411 or 413 with the route's own code and shape, never cached", async () => {
    expect(refuseUploadSize(post("10"), 1000, "attachment_too_large")).toBeNull();
    const missing = refuseUploadSize(post(), 1000, "attachment_too_large")!;
    expect(missing.status).toBe(411);
    expect(await missing.json()).toEqual({ error: "length_required" });
    const large = refuseUploadSize(post(String(10 ** 9)), 1000, "too_large", { ok: false })!;
    expect(large.status).toBe(413);
    expect(large.headers.get("cache-control")).toBe("no-store");
    expect(await large.json()).toEqual({ ok: false, error: "too_large" });
  });

  it("every route that parses a form checks the declared size first", () => {
    const routes = sourceFiles("src/app").filter((f) => readFileSync(f, "utf8").includes(".formData()"));
    expect(routes.length).toBeGreaterThanOrEqual(7);
    for (const file of routes) {
      const source = readFileSync(file, "utf8");
      const check = source.indexOf("refuseUploadSize(request");
      expect(check, file).toBeGreaterThan(-1);
      expect(check, file).toBeLessThan(source.indexOf(".formData()"));
    }
  });
});
