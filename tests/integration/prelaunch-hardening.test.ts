import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { formRequest, watchedRequest } from "../helpers/http";
import { minimalPdf } from "../helpers/pdf";
import { addMember, createClientRecord, createCompany, createUser, makePlatformAdmin, serviceClient, sql, type TestUser } from "../helpers/supabase";

/**
 * Mission 29, pre-launch hardening (docs/SECURITY.md "Pre-launch review", P1, P2, P5, P6), against the real local
 * database and storage with real users and their own tokens — the way a member reaches them from outside the app
 * (the storage and database APIs with their session) and through our routes. The app's lists are compared with the
 * migration in tests/unit/prelaunch-hardening.test.ts.
 */
vi.stubEnv("AI_FAKE_PROVIDER", "true");
const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, admin: null as null | Record<string, unknown>, client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member, platformAdminOrNull: async () => state.admin }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));

const { RATE_LIMITS } = await import("@/modules/usage/rate-limits");
const { takeRateLimit } = await import("@/modules/usage/server/rate-limit");
const { saveGeneratedImage } = await import("@/modules/conversations/server/assistant-writer");
const { POST: attach } = await import("@/app/api/conversations/[id]/attachments/route");
const { POST: addDocument } = await import("@/app/api/memory/[spaceId]/documents/route");
const { POST: extract } = await import("@/app/api/knowledge-import/extract/route");
const { uploadImage } = await import("@/modules/studio/server/actions");
const { savePendingAvatar } = await import("@/modules/avatars/server/store");
const { MEETING_MEDIA_TYPES, AUDIO_EXTENSIONS, VIDEO_EXTENSIONS, storedMediaType } = await import("@/modules/meetings/rules");
const { DICTATION_TYPES } = await import("@/modules/dictation/files");
const { VIDEO_TYPES } = await import("@/modules/render/formats");

let owner: TestUser, olivier: TestUser, nathalie: TestUser;
let company: string;
let conversation: string;
let companySpace: string;
const written: { bucket: string; path: string }[] = [];

function as(user: TestUser, role: "owner" | "member" = "member") {
  state.member = { user: { id: user.id, email: user.email }, active: { companyId: company, companyName: "Durcie Co", role, adminScopes: [] }, profile: { fullName: null } };
  state.client = user.client;
}
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
const storedType = async (bucket: string, name: string) =>
  (await sql<{ mimetype: string | null }>("select metadata->>'mimetype' as mimetype from storage.objects where bucket_id = $1 and name = $2", [bucket, name]))[0]?.mimetype ?? null;

const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.domain)</script></svg>`;
const HTML = `<!doctype html><script>alert(document.domain)</script>`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

beforeAll(async () => {
  [owner, olivier, nathalie] = await Promise.all([createUser("m29h-owner"), createUser("m29h-olivier"), createUser("m29h-nathalie")]);
  company = await createCompany(owner, "Durcie Co");
  await addMember(owner, company, olivier);
  await addMember(owner, company, nathalie);
  const { data, error } = await olivier.client.from("conversations").insert({ company_id: company }).select("id").single();
  if (error || !data) throw error ?? new Error("conversation insert failed");
  conversation = data.id;
  [{ id: companySpace }] = await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [company]);
});

afterAll(async () => {
  for (const { bucket, path } of written) await serviceClient().storage.from(bucket).remove([path]);
});

/**
 * P1. A participant may upload into their conversation's folder straight through the storage API (the storage policies
 * check who). Until now nothing checked what: an SVG uploaded that way, opened inline from the storage address, runs its
 * script there. Each bucket people write to now takes the app's own types only.
 */
describe("P1 — the buckets people upload to", () => {
  it("every bucket a signed-in person may write to has its own list of types, without SVG, HTML, XML or scripts", async () => {
    const policies = await sql<{ check: string }>(
      `select coalesce(with_check, '') || ' ' || coalesce(qual, '') as check from pg_policies
        where schemaname = 'storage' and tablename = 'objects' and cmd in ('INSERT', 'UPDATE', 'ALL') and 'authenticated' = any (roles)`,
    );
    const writable = [...new Set(policies.flatMap((p) => [...p.check.matchAll(/bucket_id = '([a-z0-9-]+)'/g)].map((m) => m[1])))].sort();
    expect(writable).toEqual(expect.arrayContaining(["chat-attachments", "memory-documents", "meeting-media", "render-media", "data-exports", "scale-files"]));
    const buckets = await sql<{ id: string; allowed_mime_types: string[] | null; file_size_limit: number | null }>(
      "select id, allowed_mime_types, file_size_limit from storage.buckets where id = any ($1)",
      [writable],
    );
    expect(buckets).toHaveLength(writable.length);
    for (const bucket of buckets) {
      expect(bucket.allowed_mime_types, bucket.id).not.toBeNull();
      expect(bucket.allowed_mime_types!.length, bucket.id).toBeGreaterThan(0);
      expect(bucket.file_size_limit, bucket.id).not.toBeNull();
      for (const type of bucket.allowed_mime_types!) expect(type, `${bucket.id}: ${type}`).not.toMatch(/svg|html|\/xml|\+xml|javascript|ecmascript|octet-stream|\*/);
    }
  });

  it("an SVG or HTML file uploaded straight through the storage API is refused, whatever the way it is sent", async () => {
    const bucket = olivier.client.storage.from("chat-attachments");
    const attempts = [
      { name: `${conversation}/${randomUUID()}.svg`, body: new Blob([SVG], { type: "image/svg+xml" }) },
      { name: `${conversation}/${randomUUID()}.svg`, body: new TextEncoder().encode(SVG), contentType: "image/svg+xml" },
      { name: `${conversation}/${randomUUID()}.html`, body: new TextEncoder().encode(HTML), contentType: "text/html" },
      { name: `${conversation}/${randomUUID()}.xhtml`, body: new TextEncoder().encode(HTML), contentType: "application/xhtml+xml" },
      // No type at all: stored as application/octet-stream, which no bucket people write to accepts.
      { name: `${conversation}/${randomUUID()}.bin`, body: new Blob([SVG]) },
    ];
    for (const attempt of attempts) {
      const { error } = await bucket.upload(attempt.name, attempt.body, attempt.contentType ? { contentType: attempt.contentType } : {});
      expect(error, attempt.name).not.toBeNull();
      expect(await storedType("chat-attachments", attempt.name), attempt.name).toBeNull();
    }
    // The memory documents' bucket too, for someone who may write in the memory.
    const memoryName = `${companySpace}/${randomUUID()}.svg`;
    expect((await owner.client.storage.from("memory-documents").upload(memoryName, new Blob([SVG], { type: "image/svg+xml" }))).error).not.toBeNull();
    expect(await storedType("memory-documents", memoryName)).toBeNull();
  });

  it("the same person may still upload the app's types there (the type decides, not the policy)", async () => {
    const png = `${conversation}/${randomUUID()}.png`;
    const memo = `${companySpace}/${randomUUID()}.txt`;
    written.push({ bucket: "chat-attachments", path: png }, { bucket: "memory-documents", path: memo });
    expect((await olivier.client.storage.from("chat-attachments").upload(png, PNG, { contentType: "image/png" })).error).toBeNull();
    expect((await owner.client.storage.from("memory-documents").upload(memo, new Blob(["Note"], { type: "text/plain" }))).error).toBeNull();
    expect(await storedType("chat-attachments", png)).toBe("image/png");
    expect(await storedType("memory-documents", memo)).toBe("text/plain");
  });

  it("an SVG declared as a PNG is kept as a PNG and served as one: a browser draws it as an image, it never runs its script", async () => {
    const name = `${conversation}/${randomUUID()}.png`;
    written.push({ bucket: "chat-attachments", path: name });
    expect((await olivier.client.storage.from("chat-attachments").upload(name, new TextEncoder().encode(SVG), { contentType: "image/png" })).error).toBeNull();
    const { data } = await olivier.client.storage.from("chat-attachments").createSignedUrl(name, 60);
    const served = await fetch(data!.signedUrl);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toMatch(/^image\/png/);
    await served.arrayBuffer();
  });

  it("the app's own uploads still pass: an attachment and a memory document through our routes, a generated image", async () => {
    as(olivier);
    const form = new FormData();
    form.append("file", new Blob(["Budget 2027 : 40 000 euros."], { type: "text/plain" }), "budget.txt");
    const attached = await attach(await formRequest(`http://localhost/api/conversations/${conversation}/attachments`, form), params({ id: conversation }));
    expect(attached.status).toBe(200);
    const { id: attachmentId } = (await attached.json()) as { id: string };
    const [row] = await sql<{ storage_path: string }>("select storage_path from public.conversation_attachments where id = $1", [attachmentId]);
    written.push({ bucket: "chat-attachments", path: row.storage_path });
    expect(await storedType("chat-attachments", row.storage_path)).toBe("text/plain");

    as(owner, "owner");
    const doc = new FormData();
    doc.append("file", new Blob([new Uint8Array(minimalPdf("Procedure achats"))], { type: "application/pdf" }), "achats.pdf");
    const added = await addDocument(await formRequest(`http://localhost/api/memory/${companySpace}/documents`, doc), params({ spaceId: companySpace }));
    expect(added.status).toBe(200);
    const { id: documentId } = (await added.json()) as { id: string };
    const [document] = await sql<{ storage_path: string }>("select storage_path from public.documents where id = $1", [documentId]);
    written.push({ bucket: "memory-documents", path: document.storage_path });
    expect(await storedType("memory-documents", document.storage_path)).toBe("application/pdf");

    const { data: message } = await serviceClient()
      .from("messages")
      .insert({ conversation_id: conversation, author_type: "assistant", author_id: null, content: "Voici l'image." })
      .select("id")
      .single();
    const image = await saveGeneratedImage({ conversationId: conversation, messageId: message!.id, userId: olivier.id, bytes: PNG, mediaType: "image/png" });
    expect(image).not.toBeNull();
    const [generated] = await sql<{ storage_path: string }>("select storage_path from public.conversation_attachments where id = $1", [image!.id]);
    written.push({ bucket: "chat-attachments", path: generated.storage_path });
    expect(await storedType("chat-attachments", generated.storage_path)).toBe("image/png");
  });

  it("Studio's image upload (our team's session) and the avatar (our server's key) still pass their buckets", async () => {
    const teamMember = await createUser("m29h-team");
    await makePlatformAdmin(teamMember);
    state.admin = { user: { id: teamMember.id, email: teamMember.email }, isPlatformAdmin: true };
    state.client = teamMember.client;
    const { data: doc } = await teamMember.client.from("scale_documents").insert({ title: `Images durcies ${randomUUID().slice(0, 6)}` }).select("id").single();
    const image = (name: string, bytes: Uint8Array, type = "") => {
      const form = new FormData();
      form.append("document_id", doc!.id);
      form.append("file", new File([new Uint8Array(bytes)], name, { type }));
      return form;
    };
    // The browser's claimed type does not matter: the first bytes decide, and the bucket gets that type.
    const uploaded = await uploadImage(image("schema.png", PNG));
    expect(uploaded.ok).toBe(true);
    const path = (uploaded as { data: { path: string } }).data.path;
    written.push({ bucket: "scale-files", path });
    expect(await storedType("scale-files", path)).toBe("image/png");
    expect(await uploadImage(image("piege.svg", new TextEncoder().encode(SVG), "image/svg+xml"))).toMatchObject({ ok: false, error: "validation" });
    state.admin = null;

    const avatar = await savePendingAvatar(olivier.id, PNG, "image/png");
    const [{ avatar_pending_path: pending }] = await sql<{ avatar_pending_path: string }>("select avatar_pending_path from public.profiles where id = $1", [olivier.id]);
    expect(pending).toContain(avatar);
    written.push({ bucket: "avatars", path: pending });
    expect(await storedType("avatars", pending)).toBe("image/png");
  });

  it("every type our own code writes into a bucket is on that bucket's list (browser, server and render worker)", async () => {
    const lists = new Map(
      (await sql<{ id: string; allowed_mime_types: string[] | null }>("select id, allowed_mime_types from storage.buckets")).map((b) => [b.id, b.allowed_mime_types ?? []]),
    );
    // The meeting import's types, whatever the file's name and the browser's claim.
    const imported = [...AUDIO_EXTENSIONS.map((e) => ["audio", e] as const), ...VIDEO_EXTENSIONS.map((e) => ["video", e] as const)].flatMap(([kind, ext]) =>
      ["", "application/octet-stream", "audio/x-flac", "video/x-matroska", "audio/x-m4a"].map((claimed) => storedMediaType(`f.${ext}`, claimed, kind)),
    );
    const ours: Record<string, readonly string[]> = {
      // Recorded parts (types sniffed from their first bytes), the worker's cut audio, imports, and the list itself.
      "meeting-media": [...DICTATION_TYPES, "audio/ogg", ...imported, ...MEETING_MEDIA_TYPES],
      // Video clips sent from the chat (upload-video.ts).
      "render-media": Object.values(VIDEO_TYPES).map((t) => t.mime),
      // The render worker's MP4s.
      "render-outputs": ["video/mp4"],
      // Avatars (avatars/server/store.ts), the release check's screenshots (scripts/verify/check.mjs), data exports.
      avatars: ["image/webp", "image/png", "image/jpeg"],
      "platform-checks": ["image/jpeg"],
      "data-exports": ["application/zip"],
    };
    for (const [bucket, types] of Object.entries(ours)) {
      for (const type of new Set(types)) expect(lists.get(bucket), `${bucket}: ${type}`).toContain(type);
    }
    // The meeting list in our code is the bucket's list exactly.
    expect([...lists.get("meeting-media")!].sort()).toEqual([...MEETING_MEDIA_TYPES].sort());
  });
});

/**
 * P2. `take_rate_limit` is called with the person's own session: any name used to create a counter row. Only the names
 * of RATE_LIMITS are accepted now; another is refused with an error and creates nothing.
 */
describe("P2 — the rate limiter's kinds of request", () => {
  it("accepts every kind our server counts", async () => {
    for (const bucket of Object.keys(RATE_LIMITS)) {
      const { data, error } = await nathalie.client.rpc("take_rate_limit", { p_bucket: bucket, p_max: 1_000_000, p_window_seconds: 60 });
      expect(error, bucket).toBeNull();
      expect(data?.[0]?.allowed, bucket).toBe(true);
    }
  });

  it("refuses any other name with an error and creates no counter", async () => {
    for (const bucket of ["not_a_kind", "chat_", "x".repeat(40)]) {
      const { error } = await nathalie.client.rpc("take_rate_limit", { p_bucket: bucket, p_max: 1_000_000, p_window_seconds: 60 });
      expect(error?.message, bucket).toBe("unknown_rate_bucket");
    }
    const rows = await sql("select bucket from public.rate_limit_counters where user_id = $1 and bucket <> all ($2)", [nathalie.id, Object.keys(RATE_LIMITS)]);
    expect(rows).toEqual([]);
  });

  it("a kind added to RATE_LIMITS without its migration: our limiter lets the request through (as on any counter failure) and logs an error", async () => {
    // What the unit test guards against: the app knows a name the database does not.
    const limits = RATE_LIMITS as unknown as Record<string, { max: number; windowSeconds: number }>;
    limits.not_a_kind = { max: 1, windowSeconds: 60 };
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const decision = await takeRateLimit("not_a_kind" as keyof typeof RATE_LIMITS, { companyId: company, userId: nathalie.id }, nathalie.client);
      expect(decision).toEqual({ ok: true });
      expect(errors.mock.calls.map((c) => String(c[0])).some((line) => line.includes('"rate_limit.unknown_bucket"'))).toBe(true);
    } finally {
      errors.mockRestore();
      delete limits.not_a_kind;
    }
  });
});

/**
 * P5. Four private helpers take a company, client or person as an argument and check nothing themselves; signed-in people
 * no longer have execute on them. Their callers run with their owner's rights (SECURITY DEFINER), so nothing a member
 * does changes: a client or a company still gets its memory, quotas and video credits are still read.
 */
describe("P5 — private helpers without a caller check", () => {
  const helpers = ["private.init_client_memory(uuid, uuid)", "private.init_company_memory(uuid)", "private.quota_status(uuid, uuid)", "private.video_quota_status(uuid)"];

  it("are no longer executable by signed-in people (our server keeps them)", async () => {
    for (const fn of helpers) {
      const [rights] = await sql<{ member: boolean; anon: boolean; server: boolean }>(
        "select has_function_privilege('authenticated', $1::regprocedure, 'execute') as member, has_function_privilege('anon', $1::regprocedure, 'execute') as anon, has_function_privilege('service_role', $1::regprocedure, 'execute') as server",
        [fn],
      );
      expect(rights, fn).toEqual({ member: false, anon: false, server: true });
    }
  });

  it("are called only by functions that run with their owner's rights: no policy, view or caller-rights function uses them", async () => {
    for (const fn of helpers) {
      const name = /\.([a-z_]+)\(/.exec(fn)![1];
      const pattern = `(^|[^a-z_])${name}\\s*\\(`;
      const [{ policies }] = await sql<{ policies: number }>(
        "select count(*)::int as policies from pg_policies where coalesce(qual, '') || ' ' || coalesce(with_check, '') ~ $1",
        [pattern],
      );
      const [{ views }] = await sql<{ views: number }>("select count(*)::int as views from pg_views where schemaname not in ('pg_catalog', 'information_schema') and definition ~ $1", [pattern]);
      const invokers = await sql<{ fn: string }>(
        `select p.oid::regprocedure::text as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname not in ('pg_catalog', 'information_schema') and not p.prosecdef and p.prosrc ~ $1 and p.proname <> $2`,
        [pattern, name],
      );
      const [{ depends }] = await sql<{ depends: number }>(
        "select count(*)::int as depends from pg_depend where refclassid = 'pg_proc'::regclass and refobjid = $1::regprocedure and classid <> 'pg_proc'::regclass",
        [fn],
      );
      expect({ fn, policies, views, invokers: invokers.map((r) => r.fn), depends }).toEqual({ fn, policies: 0, views: 0, invokers: [], depends: 0 });
    }
  });

  it("everything that used them still works for signed-in people", async () => {
    // A client created with a person's session gets its memory (trigger → init_client_memory).
    const client = await createClientRecord(owner, company, `Client durci ${randomUUID().slice(0, 6)}`, "open");
    expect(await sql("select id from public.memory_spaces where client_id = $1 and kind = 'client'", [client])).toHaveLength(1);
    // A new company gets its memory (trigger → init_company_memory).
    const founder = await createUser("m29h-founder");
    const other = await createCompany(founder, "Durcie Deux");
    expect(await sql("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [other])).toHaveLength(1);
    // Quotas and video credits read with the person's session (definer functions → quota_status, video_quota_status).
    const quota = await olivier.client.rpc("my_quota_status", { p_company: company });
    expect(quota.error).toBeNull();
    expect(quota.data).toHaveLength(1);
    const video = await olivier.client.rpc("my_video_credits", { p_company: company });
    expect(video.error).toBeNull();
    // Our server's door for the workflow engine (service role → quota_status).
    expect((await serviceClient().rpc("workflow_quota_status", { p_company: company, p_user: olivier.id })).error).toBeNull();
  });
});

/**
 * P6. The routes that read a file in a form check its declared size first: a body without a declared length, or longer
 * than the route's limit, is refused without being read. The knowledge import's reading of a PDF or Word file is
 * rate-limited (`RATE_LIMITS.knowledge_import`).
 */
describe("P6 — upload routes read the declared size before the body", () => {
  const routes = () => [
    { name: "chat attachments", user: olivier, call: (r: Request) => attach(r, params({ id: conversation })), url: `http://localhost/api/conversations/${conversation}/attachments`, tooLarge: "attachment_too_large" },
    { name: "memory documents", user: owner, call: (r: Request) => addDocument(r, params({ spaceId: companySpace })), url: `http://localhost/api/memory/${companySpace}/documents`, tooLarge: "document_too_large" },
    { name: "knowledge import", user: olivier, call: (r: Request) => extract(r), url: "http://localhost/api/knowledge-import/extract", tooLarge: "attachment_too_large" },
  ];

  it("refuse a body without a declared length (411) or too long (413), without reading it", async () => {
    for (const route of routes()) {
      as(route.user, route.user === owner ? "owner" : "member");
      const missing = watchedRequest(route.url, null);
      const refused = await route.call(missing.request);
      expect(refused.status, route.name).toBe(411);
      expect(await refused.json(), route.name).toEqual({ error: "length_required" });
      expect(missing.read(), route.name).toBe(false);

      const large = watchedRequest(route.url, 50 * 1024 * 1024);
      const tooLarge = await route.call(large.request);
      expect(tooLarge.status, route.name).toBe(413);
      expect(await tooLarge.json(), route.name).toEqual({ error: route.tooLarge });
      expect(large.read(), route.name).toBe(false);
    }
  });

  it("the knowledge import reads a PDF, then refuses once the person's limit is reached, before reading the file", async () => {
    as(olivier);
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(minimalPdf("Mes notes sur le projet Atlas"))], { type: "application/pdf" }), "notes.pdf");
    const read = await extract(await formRequest("http://localhost/api/knowledge-import/extract", form));
    expect(read.status).toBe(200);
    expect(((await read.json()) as { text: string }).text).toContain("Atlas");

    const { max, windowSeconds } = RATE_LIMITS.knowledge_import;
    // Not across a window's end: the full window below and the request fall in the same one.
    if ((Date.now() / 1000) % windowSeconds > windowSeconds - 5) await new Promise((r) => setTimeout(r, 6000));
    await sql(
      `insert into public.rate_limit_counters (user_id, bucket, window_start, window_seconds, hits)
       values ($1, 'knowledge_import', to_timestamp(floor(extract(epoch from now()) / $2) * $2), $2, $3)
       on conflict (user_id, bucket) do update set window_start = excluded.window_start, window_seconds = excluded.window_seconds, hits = excluded.hits`,
      [olivier.id, windowSeconds, max],
    );
    const watched = watchedRequest("http://localhost/api/knowledge-import/extract", 2048);
    const refused = await extract(watched.request);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(await refused.json()).toMatchObject({ error: "rate_limited" });
    expect(watched.read()).toBe(false);
  });
});
