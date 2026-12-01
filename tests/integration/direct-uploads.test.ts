import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { formRequest } from "../helpers/http";
import { minimalPdf } from "../helpers/pdf";
import { addMember, anonClient, createClientRecord, createCompany, createUser, makePlatformAdmin, serviceClient, sql, type TestUser } from "../helpers/supabase";

/**
 * Direct uploads (docs/SECURITY.md "Direct uploads"): chat attachments, memory documents and Studio images go from the
 * browser straight to their private bucket with a ticket, then our server confirms them. Real users, their own tokens,
 * the real storage: the browser's step is the storage client's `uploadToSignedUrl` with no session at all, as anyone
 * holding the signed URL could. Each refusal below is checked twice: the answer, and what is left in storage.
 */
vi.stubEnv("AI_FAKE_PROVIDER", "true");
const state = vi.hoisted(() => ({
  member: null as null | Record<string, unknown>,
  admin: null as null | Record<string, unknown>,
  client: null as unknown,
  after: [] as (() => unknown)[],
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member, platformAdminOrNull: async () => state.admin }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (work: () => unknown) => {
    state.after.push(work);
  },
}));

const { POST: formerAttach } = await import("@/app/api/conversations/[id]/attachments/route");
const { POST: attachUrl } = await import("@/app/api/conversations/[id]/attachments/upload-url/route");
const { POST: attachConfirm } = await import("@/app/api/conversations/[id]/attachments/confirm/route");
const { POST: formerDocument } = await import("@/app/api/memory/[spaceId]/documents/route");
const { POST: documentUrl } = await import("@/app/api/memory/[spaceId]/documents/upload-url/route");
const { POST: documentConfirm } = await import("@/app/api/memory/[spaceId]/documents/confirm/route");
const { startImageUpload, confirmImageUpload } = await import("@/modules/studio/server/actions");
const { sweepUploads } = await import("@/modules/uploads/server/tickets");
const { MAX_ATTACHMENT_BYTES } = await import("@/modules/documents/file-types");
const { UPLOAD_LIMITS } = await import("@/modules/uploads/rules");

type Ticket = { uploadId: string; bucket: "chat-attachments" | "memory-documents" | "scale-files"; path: string; token: string; contentType: string };

let owner: TestUser, olivier: TestUser, nathalie: TestUser, rita: TestUser, outsider: TestUser, ownerB: TestUser, team: TestUser, team2: TestUser;
let company: string, companyB: string;
let conversation: string, conversationB: string;
let companySpace: string, clientSpace: string, spaceB: string;
let clientA: string;
let studioDoc: string;
const written: { bucket: string; path: string }[] = [];

function as(user: TestUser, companyId = company, role: "owner" | "member" = "member") {
  state.member = { user: { id: user.id, email: user.email }, active: { companyId, companyName: "Envois", role, adminScopes: [] }, profile: { fullName: null } };
  state.client = user.client;
}
function asTeam(user: TestUser) {
  state.member = null;
  state.admin = { user: { id: user.id, email: user.email }, isPlatformAdmin: true };
  state.client = user.client;
}
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
const post = (url: string, body: unknown) =>
  new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const read = async (response: Response) => ({ status: response.status, body: (await response.json()) as Record<string, unknown> });

const attachStart = async (conversationId: string, name: string, size: number) =>
  read(await attachUrl(post(`/api/conversations/${conversationId}/attachments/upload-url`, { name, size }), params({ id: conversationId })));
const attachDone = async (conversationId: string, uploadId: string) =>
  read(await attachConfirm(post(`/api/conversations/${conversationId}/attachments/confirm`, { uploadId }), params({ id: conversationId })));
const documentStart = async (spaceId: string, name: string, size: number) =>
  read(await documentUrl(post(`/api/memory/${spaceId}/documents/upload-url`, { name, size }), params({ spaceId })));
const documentDone = async (spaceId: string, uploadId: string) =>
  read(await documentConfirm(post(`/api/memory/${spaceId}/documents/confirm`, { uploadId }), params({ spaceId })));

/** The browser's step: no session, only the signed URL's token; typed as our server said unless `type` says otherwise. */
async function send(ticket: Ticket, bytes: Uint8Array, type = ticket.contentType) {
  written.push({ bucket: ticket.bucket, path: ticket.path });
  const { error } = await anonClient().storage.from(ticket.bucket).uploadToSignedUrl(ticket.path, ticket.token, new Blob([new Uint8Array(bytes)], { type }));
  return error;
}
const stored = async (bucket: string, name: string) =>
  (await sql<{ size: string; mimetype: string; owner_id: string }>(
    "select metadata->>'size' as size, metadata->>'mimetype' as mimetype, owner_id from storage.objects where bucket_id = $1 and name = $2",
    [bucket, name],
  ))[0] ?? null;
const ticketRow = async (id: string) =>
  (await sql<{ user_id: string; size_bytes: string; filename: string; claimed_at: string | null; confirmed_at: string | null }>(
    "select user_id, size_bytes, filename, claimed_at, confirmed_at from public.upload_tickets where id = $1",
    [id],
  ))[0] ?? null;
const ticketsOf = async (user: TestUser, target?: string) =>
  (await sql("select id from public.upload_tickets where user_id = $1 and ($2::uuid is null or target_id = $2::uuid)", [user.id, target ?? null])).length;
const text = (s: string) => new TextEncoder().encode(s);
/** A row without what differs between two uploads of the same file (its id and its stored path). */
const strip = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "id" && key !== "storage_path"));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const HTML = text(`<!doctype html><html><body><script>alert(document.domain)</script></body></html>`);
const SVG = text(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`);
const SENSITIVE = "Virement fournisseur : IBAN FR76 3000 6000 0112 3456 7890 189, contact paul.martin@exemple.fr, budget 40 000 €.";

beforeAll(async () => {
  [owner, olivier, nathalie, rita, outsider, ownerB, team, team2] = await Promise.all([
    createUser("up-owner"),
    createUser("up-olivier"),
    createUser("up-nathalie"),
    createUser("up-rita"),
    createUser("up-outsider"),
    createUser("up-owner-b"),
    createUser("up-team"),
    createUser("up-team2"),
  ]);
  company = await createCompany(owner, "Envois Directs");
  companyB = await createCompany(ownerB, "Envois Ailleurs");
  for (const u of [olivier, nathalie, rita, outsider]) await addMember(owner, company, u);
  await Promise.all([makePlatformAdmin(team), makePlatformAdmin(team2)]);

  const created = await olivier.client.from("conversations").insert({ company_id: company }).select("id").single();
  if (created.error || !created.data) throw created.error ?? new Error("conversation");
  conversation = created.data.id;
  const added = await olivier.client.rpc("add_conversation_participants", { p_conversation: conversation, p_users: [nathalie.id], p_role: "participant" });
  if (added.error) throw added.error;
  const reader = await olivier.client.rpc("add_conversation_participants", { p_conversation: conversation, p_users: [rita.id], p_role: "reader" });
  if (reader.error) throw reader.error;
  const other = await ownerB.client.from("conversations").insert({ company_id: companyB }).select("id").single();
  conversationB = other.data!.id;

  clientA = await createClientRecord(owner, company, "Client Direct", "restricted");
  const assigned = await owner.client.from("client_assignments").insert({ client_id: clientA, company_id: company, user_id: olivier.id });
  if (assigned.error) throw assigned.error;
  [{ id: companySpace }] = await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [company]);
  [{ id: clientSpace }] = await sql<{ id: string }>("select id from public.memory_spaces where client_id = $1", [clientA]);
  [{ id: spaceB }] = await sql<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [companyB]);
  const doc = await team.client.from("scale_documents").insert({ title: `Envois directs ${randomUUID().slice(0, 6)}` }).select("id").single();
  if (doc.error || !doc.data) throw doc.error ?? new Error("studio document");
  studioDoc = doc.data.id;
});

afterAll(async () => {
  const service = serviceClient();
  for (const { bucket, path } of written) await service.storage.from(bucket).remove([path]);
  await sql("delete from public.upload_tickets where user_id = any ($1)", [[owner, olivier, nathalie, rita, outsider, ownerB, team, team2].map((u) => u.id)]);
  if (studioDoc) await sql("delete from public.scale_documents where id = $1", [studioDoc]);
});

describe("chat attachments — the upload URL", () => {
  it("a participant who may post gets a ticket for one object, at a path our server chose, typed from the app's own list", async () => {
    as(olivier);
    const { status, body } = await attachStart(conversation, "budget.txt", 42);
    expect(status).toBe(200);
    const ticket = body as unknown as Ticket;
    expect(ticket.bucket).toBe("chat-attachments");
    expect(ticket.path).toMatch(new RegExp(`^${conversation}/[0-9a-f-]{36}\\.txt$`));
    expect(ticket.contentType).toBe("text/plain");
    expect(ticket.token.length).toBeGreaterThan(20);
    expect(await ticketRow(ticket.uploadId)).toMatchObject({ user_id: olivier.id, size_bytes: "42", filename: "budget.txt", claimed_at: null });
    // The path is not the client's to choose: the name only gives the extension.
    const sneaky = (await attachStart(conversation, "../../autre/conversation.txt", 10)).body as unknown as Ticket;
    expect(sneaky.path).toMatch(new RegExp(`^${conversation}/[0-9a-f-]{36}\\.txt$`));
  });

  it("no right, no URL: signed out, not in the conversation, or a participant who may only read", async () => {
    state.member = null;
    expect((await attachStart(conversation, "a.txt", 10)).status).toBe(403);
    as(outsider);
    expect(await attachStart(conversation, "a.txt", 10)).toEqual({ status: 404, body: { error: "not_found" } });
    as(owner, company, "owner");
    // The company's Owner does not read their employees' conversations, nor adds files to them.
    expect(await attachStart(conversation, "a.txt", 10)).toEqual({ status: 404, body: { error: "not_found" } });
    as(rita);
    expect(await attachStart(conversation, "a.txt", 10)).toEqual({ status: 403, body: { error: "forbidden" } });
    expect(await ticketsOf(outsider)).toBe(0);
    expect(await ticketsOf(rita)).toBe(0);
    // The storage's own barrier, behind ours: it refuses to sign for them too (the reader since this migration).
    for (const user of [rita, outsider, owner]) {
      const { error } = await user.client.storage.from("chat-attachments").createSignedUploadUrl(`${conversation}/${randomUUID()}.txt`);
      expect(error, user.email).not.toBeNull();
    }
  });

  it("another company's conversation is refused, both ways", async () => {
    as(ownerB, companyB, "owner");
    expect((await attachStart(conversation, "a.txt", 10)).status).toBe(404);
    as(olivier);
    expect((await attachStart(conversationB, "a.txt", 10)).status).toBe(404);
    expect(await ticketsOf(ownerB)).toBe(0);
  });

  it("the extension and the announced size are checked against the app's limits before any ticket", async () => {
    as(nathalie);
    expect(await attachStart(conversation, "outil.exe", 10)).toEqual({ status: 415, body: { error: "attachment_type" } });
    expect(await attachStart(conversation, "page.html", 10)).toEqual({ status: 415, body: { error: "attachment_type" } });
    expect(await attachStart(conversation, "lourd.pdf", MAX_ATTACHMENT_BYTES + 1)).toEqual({ status: 413, body: { error: "attachment_too_large" } });
    expect(await attachStart(conversation, "vide.txt", 0)).toEqual({ status: 413, body: { error: "attachment_too_large" } });
    expect((await read(await attachUrl(post(`/api/conversations/${conversation}/attachments/upload-url`, "{"), params({ id: conversation })))).status).toBe(400);
    expect((await read(await attachUrl(post(`/api/conversations/${conversation}/attachments/upload-url`, { name: "a.txt", size: -1 }), params({ id: conversation })))).status).toBe(400);
    expect(await ticketsOf(nathalie)).toBe(0);
  });

  it("the signed URL writes that one object only: not another path, not twice, not another type than the bucket's", async () => {
    as(olivier);
    const ticket = (await attachStart(conversation, "notes.txt", 5)).body as unknown as Ticket;
    const elsewhere = `${conversation}/${randomUUID()}.txt`;
    const other = await anonClient().storage.from("chat-attachments").uploadToSignedUrl(elsewhere, ticket.token, new Blob(["x"], { type: "text/plain" }));
    expect(other.error).not.toBeNull();
    expect(await stored("chat-attachments", elsewhere)).toBeNull();
    expect(await send(ticket, HTML, "text/html")).not.toBeNull();
    expect(await send(ticket, text("notes"))).toBeNull();
    expect(await send(ticket, text("again"))).not.toBeNull();
    // Stored for the person who asked (the signed URL was made with their session).
    expect(await stored("chat-attachments", ticket.path)).toMatchObject({ size: "5", mimetype: "text/plain", owner_id: olivier.id });
  });
});

describe("chat attachments — the confirmation", () => {
  it("gives exactly what the former route gave: the row, the text read on our server, what Hide sees, the stored file", async () => {
    as(olivier);
    const form = new FormData();
    form.append("file", new Blob([SENSITIVE], { type: "text/plain" }), "rib.txt");
    const former = await read(await formerAttach(await formRequest(`http://localhost/api/conversations/${conversation}/attachments`, form), params({ id: conversation })));
    expect(former.status).toBe(200);

    const bytes = text(SENSITIVE);
    const ticket = (await attachStart(conversation, "rib.txt", bytes.length)).body as unknown as Ticket;
    expect(await send(ticket, bytes)).toBeNull();
    const direct = await attachDone(conversation, ticket.uploadId);
    expect(direct.status).toBe(200);

    const { id: formerId, ...formerRest } = former.body;
    const { id: directId, ...directRest } = direct.body;
    expect(directRest).toEqual(formerRest);
    expect((directRest.spans as unknown[]).length).toBeGreaterThanOrEqual(2);
    const rows = await sql<Record<string, unknown>>(
      `select id, filename, mime_type, size_bytes, kind, extracted_text, text_truncated, uploaded_by, message_id, bucket, masked_text, storage_path
         from public.conversation_attachments where id = any ($1)`,
      [[formerId, directId]],
    );
    const formerRow = rows.find((r) => r.id === formerId)!;
    const directRow = rows.find((r) => r.id === directId)!;
    written.push({ bucket: "chat-attachments", path: String(formerRow.storage_path) });
    expect(strip(directRow)).toEqual(strip(formerRow));
    expect(directRow).toMatchObject({ uploaded_by: olivier.id, message_id: null, kind: "document", mime_type: "text/plain" });
    expect(directRow.storage_path).toBe(ticket.path);
    const [a, b] = await Promise.all([
      olivier.client.storage.from("chat-attachments").download(String(formerRow.storage_path)),
      olivier.client.storage.from("chat-attachments").download(ticket.path),
    ]);
    expect(Buffer.from(await b.data!.arrayBuffer()).equals(Buffer.from(await a.data!.arrayBuffer()))).toBe(true);
    expect((await ticketRow(ticket.uploadId))?.confirmed_at).not.toBeNull();
  });

  it("a PDF and an image the same way as before (text read from the PDF; an image is not read)", async () => {
    as(nathalie);
    const pdf = minimalPdf("Bon de commande 2027");
    const pdfTicket = (await attachStart(conversation, "commande.pdf", pdf.length)).body as unknown as Ticket;
    expect(pdfTicket.contentType).toBe("application/pdf");
    expect(await send(pdfTicket, pdf)).toBeNull();
    const pdfDone = await attachDone(conversation, pdfTicket.uploadId);
    expect(pdfDone).toMatchObject({ status: 200, body: { filename: "commande.pdf", kind: "document", hasText: true, truncated: false } });
    expect(String(pdfDone.body.text)).toContain("Bon de commande 2027");

    const pngTicket = (await attachStart(conversation, "schema.PNG", PNG.length)).body as unknown as Ticket;
    expect(pngTicket.contentType).toBe("image/png");
    expect(await send(pngTicket, PNG)).toBeNull();
    expect(await attachDone(conversation, pngTicket.uploadId)).toEqual({
      status: 200,
      body: { id: expect.any(String), filename: "schema.PNG", kind: "image", sizeBytes: PNG.length, truncated: false, hasText: true, text: "", spans: [] },
    });
  });

  it("a confirmation of someone else's ticket is refused and leaves their file alone; a ticket is confirmed once", async () => {
    as(olivier);
    const bytes = text("Compte rendu du comité.");
    const ticket = (await attachStart(conversation, "comite.txt", bytes.length)).body as unknown as Ticket;
    expect(await send(ticket, bytes)).toBeNull();
    // Nathalie takes part in the same conversation: still not her ticket.
    as(nathalie);
    expect(await attachDone(conversation, ticket.uploadId)).toEqual({ status: 404, body: { error: "not_found" } });
    as(ownerB, companyB, "owner");
    expect((await attachDone(conversation, ticket.uploadId)).status).toBe(404);
    expect((await attachDone(conversationB, ticket.uploadId)).status).toBe(404);
    expect(await stored("chat-attachments", ticket.path)).not.toBeNull();
    // Olivier's own ticket through another conversation's route: refused too.
    as(olivier);
    expect((await attachDone(conversationB, ticket.uploadId)).status).toBe(404);
    expect((await attachDone(conversation, ticket.uploadId)).status).toBe(200);
    expect((await attachDone(conversation, ticket.uploadId)).status).toBe(404);
    expect(await sql("select 1 from public.conversation_attachments where storage_path = $1", [ticket.path])).toHaveLength(1);
  });

  it("a file larger than announced is refused and removed", async () => {
    as(olivier);
    const ticket = (await attachStart(conversation, "court.txt", 20)).body as unknown as Ticket;
    expect(await send(ticket, text("x".repeat(40)))).toBeNull();
    expect(await attachDone(conversation, ticket.uploadId)).toEqual({ status: 400, body: { error: "upload_failed" } });
    expect(await stored("chat-attachments", ticket.path)).toBeNull();
    expect(await sql("select 1 from public.conversation_attachments where storage_path = $1", [ticket.path])).toHaveLength(0);
    // An image is not downloaded by our server: the storage's record of its size is the check.
    const image = (await attachStart(conversation, "photo.png", PNG.length)).body as unknown as Ticket;
    const bigger = new Uint8Array(PNG.length * 4);
    bigger.set(PNG);
    expect(await send(image, bigger)).toBeNull();
    expect(await attachDone(conversation, image.uploadId)).toEqual({ status: 400, body: { error: "upload_failed" } });
    expect(await stored("chat-attachments", image.path)).toBeNull();
  });

  it("a file above the app's limit is refused and removed, even though the bucket holds up to 20 MB", async () => {
    as(olivier);
    const ticket = (await attachStart(conversation, "enorme.txt", MAX_ATTACHMENT_BYTES)).body as unknown as Ticket;
    expect(await send(ticket, new Uint8Array(MAX_ATTACHMENT_BYTES + 4096).fill(0x61))).toBeNull();
    expect(await attachDone(conversation, ticket.uploadId)).toEqual({ status: 413, body: { error: "attachment_too_large" } });
    expect(await stored("chat-attachments", ticket.path)).toBeNull();
  });

  it("wrong first bytes — an HTML page named .pdf — or another type than ours are refused and removed", async () => {
    as(nathalie);
    const html = (await attachStart(conversation, "facture.pdf", HTML.length)).body as unknown as Ticket;
    expect(await send(html, HTML)).toBeNull();
    expect(await stored("chat-attachments", html.path)).toMatchObject({ mimetype: "application/pdf" });
    expect(await attachDone(conversation, html.uploadId)).toEqual({ status: 415, body: { error: "attachment_type" } });
    expect(await stored("chat-attachments", html.path)).toBeNull();

    const pdf = minimalPdf("Vraie facture");
    const retyped = (await attachStart(conversation, "vraie.pdf", pdf.length)).body as unknown as Ticket;
    expect(await send(retyped, pdf, "text/plain")).toBeNull();
    expect(await attachDone(conversation, retyped.uploadId)).toEqual({ status: 415, body: { error: "attachment_type" } });
    expect(await stored("chat-attachments", retyped.path)).toBeNull();

    // An SVG named .png: the bucket stores it as a PNG, our server sees it is not one.
    const svg = (await attachStart(conversation, "logo.png", SVG.length)).body as unknown as Ticket;
    expect(await send(svg, SVG)).toBeNull();
    expect((await attachDone(conversation, svg.uploadId)).status).toBe(415);
    expect(await stored("chat-attachments", svg.path)).toBeNull();
    expect(await sql("select 1 from public.conversation_attachments where storage_path = any ($1)", [[html.path, retyped.path, svg.path]])).toHaveLength(0);
  });

  it("nothing sent, or a broken document: refused, no row", async () => {
    as(nathalie);
    const never = (await attachStart(conversation, "jamais.txt", 10)).body as unknown as Ticket;
    expect(await attachDone(conversation, never.uploadId)).toEqual({ status: 400, body: { error: "upload_failed" } });
    const broken = text("%PDF-1.4 not really a PDF at all");
    const ticket = (await attachStart(conversation, "casse.pdf", broken.length)).body as unknown as Ticket;
    expect(await send(ticket, broken)).toBeNull();
    expect(await attachDone(conversation, ticket.uploadId)).toEqual({ status: 422, body: { error: "attachment_unreadable" } });
    expect(await stored("chat-attachments", ticket.path)).toBeNull();
  });

  it("a participant who lost the right between the URL and the confirmation is refused, and the file removed", async () => {
    as(nathalie);
    const bytes = text("Note de Nathalie");
    const ticket = (await attachStart(conversation, "note.txt", bytes.length)).body as unknown as Ticket;
    expect(await send(ticket, bytes)).toBeNull();
    // Olivier, the conversation's owner, makes her a reader meanwhile.
    await sql("update public.conversation_participants set role = 'reader' where conversation_id = $1 and user_id = $2", [conversation, nathalie.id]);
    try {
      expect(await attachDone(conversation, ticket.uploadId)).toEqual({ status: 403, body: { error: "forbidden" } });
      // Removed with our key: a participant who is not the owner may not remove files there with her session.
      expect(await stored("chat-attachments", ticket.path)).toBeNull();
    } finally {
      await sql("update public.conversation_participants set role = 'participant' where conversation_id = $1 and user_id = $2", [conversation, nathalie.id]);
    }
    const again = (await attachStart(conversation, "note.txt", bytes.length)).body as unknown as Ticket;
    expect(await send(again, bytes)).toBeNull();
    // Then removed from the conversation altogether.
    await sql("delete from public.conversation_participants where conversation_id = $1 and user_id = $2", [conversation, nathalie.id]);
    try {
      expect(await attachDone(conversation, again.uploadId)).toEqual({ status: 404, body: { error: "not_found" } });
      expect(await stored("chat-attachments", again.path)).toBeNull();
    } finally {
      await sql("insert into public.conversation_participants (conversation_id, company_id, user_id, role) values ($1, $2, $3, 'participant')", [conversation, company, nathalie.id]);
    }
  });

  it("a ticket past its time is not confirmed (the sweep removes what was sent)", async () => {
    as(olivier);
    const bytes = text("Tard");
    const ticket = (await attachStart(conversation, "tard.txt", bytes.length)).body as unknown as Ticket;
    expect(await send(ticket, bytes)).toBeNull();
    await sql("update public.upload_tickets set created_at = now() - make_interval(mins => $2) where id = $1", [ticket.uploadId, UPLOAD_LIMITS.confirmMinutes + 1]);
    expect((await attachDone(conversation, ticket.uploadId)).status).toBe(404);
    expect(await sql("select 1 from public.conversation_attachments where storage_path = $1", [ticket.path])).toHaveLength(0);
  });
});

describe("memory documents", () => {
  it("give exactly what the former route gave: the row, then the passages read and indexed after the answer", async () => {
    as(owner, company, "owner");
    const pdf = minimalPdf("Procedure des achats", "Validation par deux personnes");
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(pdf)], { type: "application/pdf" }), "achats.pdf");
    state.after = [];
    const former = await read(await formerDocument(await formRequest(`http://localhost/api/memory/${companySpace}/documents`, form), params({ spaceId: companySpace })));
    expect(former.status).toBe(200);
    const ticket = (await documentStart(companySpace, "achats.pdf", pdf.length)).body as unknown as Ticket;
    expect(ticket).toMatchObject({ bucket: "memory-documents", contentType: "application/pdf" });
    expect(ticket.path).toMatch(new RegExp(`^${companySpace}/[0-9a-f-]{36}\\.pdf$`));
    expect(await send(ticket, pdf)).toBeNull();
    const direct = await documentDone(companySpace, ticket.uploadId);
    expect(direct.status).toBe(200);
    expect(Object.keys(direct.body).sort()).toEqual(Object.keys(former.body).sort());
    expect(direct.body).toMatchObject({ filename: "achats.pdf", status: "processing" });
    // The reading after the answer, as the former route schedules it (one per document).
    expect(state.after).toHaveLength(2);
    for (const work of state.after.splice(0)) await work();
    const docs = await sql<Record<string, unknown>>(
      "select id, filename, mime_type, size_bytes, status, chunk_count, page_count, uploaded_by, error_code, storage_path from public.documents where id = any ($1)",
      [[former.body.id, direct.body.id]],
    );
    const formerDoc = docs.find((d) => d.id === former.body.id)!;
    const directDoc = docs.find((d) => d.id === direct.body.id)!;
    written.push({ bucket: "memory-documents", path: String(formerDoc.storage_path) });
    expect(strip(directDoc)).toEqual(strip(formerDoc));
    expect(directDoc).toMatchObject({ status: "ready", uploaded_by: owner.id });
    const chunks = async (id: unknown) =>
      (await sql<{ content: string; page: number | null }>("select content, page from public.document_chunks where document_id = $1 order by chunk_index", [id])).map((c) => [c.content, c.page]);
    expect(await chunks(directDoc.id)).toEqual(await chunks(formerDoc.id));
    expect((await chunks(directDoc.id)).length).toBeGreaterThan(0);
  });

  it("no right, no URL: a member without the client, another company's memory", async () => {
    as(nathalie);
    expect(await documentStart(clientSpace, "a.txt", 10)).toEqual({ status: 404, body: { error: "not_found" } });
    as(ownerB, companyB, "owner");
    expect((await documentStart(clientSpace, "a.txt", 10)).status).toBe(404);
    as(owner, company, "owner");
    expect((await documentStart(spaceB, "a.txt", 10)).status).toBe(404);
    // Images are not memory documents; the size limit is the documents' own.
    expect(await documentStart(companySpace, "photo.png", 10)).toEqual({ status: 415, body: { error: "attachment_type" } });
    expect(await documentStart(companySpace, "gros.pdf", 20 * 1024 * 1024 + 1)).toEqual({ status: 413, body: { error: "document_too_large" } });
    expect(await ticketsOf(nathalie, clientSpace)).toBe(0);
    expect(await ticketsOf(ownerB, clientSpace)).toBe(0);
    for (const user of [nathalie, ownerB]) {
      const { error } = await user.client.storage.from("memory-documents").createSignedUploadUrl(`${clientSpace}/${randomUUID()}.txt`);
      expect(error, user.email).not.toBeNull();
    }
  });

  it("a used-up quota stops the upload before the URL and at the confirmation", async () => {
    as(olivier);
    const bytes = text("Note client");
    const ticket = (await documentStart(clientSpace, "note.txt", bytes.length)).body as unknown as Ticket;
    expect(await send(ticket, bytes)).toBeNull();
    await sql("insert into public.member_quotas (company_id, user_id, monthly_credits) values ($1, $2, 1)", [company, olivier.id]);
    const usage = await serviceClient().from("usage_events").insert({ company_id: company, user_id: olivier.id, feature: "chat", credits: 5, status: "ok" }).select("id").single();
    try {
      expect(await documentStart(clientSpace, "autre.txt", 10)).toEqual({ status: 402, body: { error: "quota_exceeded_user" } });
      expect(await documentDone(clientSpace, ticket.uploadId)).toEqual({ status: 402, body: { error: "quota_exceeded_user" } });
      expect(await stored("memory-documents", ticket.path)).toBeNull();
    } finally {
      await sql("delete from public.member_quotas where company_id = $1 and user_id = $2", [company, olivier.id]);
      if (usage.data) await sql("delete from public.usage_events where id = $1", [usage.data.id]);
    }
  });

  it("a writer who lost the client between the URL and the confirmation is refused, and the file removed", async () => {
    as(olivier);
    const bytes = text("Contrat Client Direct : pénalités 3 %.");
    const ticket = (await documentStart(clientSpace, "contrat.txt", bytes.length)).body as unknown as Ticket;
    expect(ticket.path.startsWith(`${clientSpace}/`)).toBe(true);
    expect(await send(ticket, bytes)).toBeNull();
    await sql("delete from public.client_assignments where client_id = $1 and user_id = $2", [clientA, olivier.id]);
    try {
      expect(await documentDone(clientSpace, ticket.uploadId)).toEqual({ status: 404, body: { error: "not_found" } });
      expect(await stored("memory-documents", ticket.path)).toBeNull();
      expect(await sql("select 1 from public.documents where storage_path = $1", [ticket.path])).toHaveLength(0);
    } finally {
      await sql("insert into public.client_assignments (client_id, company_id, user_id) values ($1, $2, $3)", [clientA, company, olivier.id]);
    }
  });

  it("someone else's ticket, a larger file, or wrong first bytes: refused (and removed when it is the person's own)", async () => {
    as(olivier);
    const bytes = text("Fiche client");
    const mine = (await documentStart(clientSpace, "fiche.txt", bytes.length)).body as unknown as Ticket;
    expect(await send(mine, bytes)).toBeNull();
    as(owner, company, "owner");
    // The Owner may write in this memory too: still not her ticket.
    expect((await documentDone(clientSpace, mine.uploadId)).status).toBe(404);
    expect(await stored("memory-documents", mine.path)).not.toBeNull();

    const larger = (await documentStart(companySpace, "court.txt", 10)).body as unknown as Ticket;
    expect(await send(larger, text("0123456789-plus"))).toBeNull();
    expect(await documentDone(companySpace, larger.uploadId)).toEqual({ status: 400, body: { error: "upload_failed" } });
    expect(await stored("memory-documents", larger.path)).toBeNull();

    const zip = (await documentStart(companySpace, "tableau.xlsx", HTML.length)).body as unknown as Ticket;
    expect(await send(zip, HTML)).toBeNull();
    expect(await documentDone(companySpace, zip.uploadId)).toEqual({ status: 415, body: { error: "attachment_type" } });
    expect(await stored("memory-documents", zip.path)).toBeNull();
    expect(await sql("select 1 from public.documents where storage_path = any ($1)", [[larger.path, zip.path]])).toHaveLength(0);
    state.after = [];
  });
});

describe("Studio images (our team only)", () => {
  it("a team member's image goes straight to the bucket, above the 1 MB a server action takes", async () => {
    asTeam(team);
    const big = new Uint8Array(2 * 1024 * 1024);
    big.set(PNG);
    const started = await startImageUpload({ documentId: studioDoc, name: "capture.png", size: big.length, type: "image/png" });
    expect(started.ok).toBe(true);
    const ticket = (started as { data: Ticket }).data;
    expect(ticket).toMatchObject({ bucket: "scale-files", contentType: "image/png" });
    expect(ticket.path).toMatch(new RegExp(`^doc/${studioDoc}/[0-9a-f-]{36}\\.png$`));
    expect(await send(ticket, big)).toBeNull();
    expect(await confirmImageUpload({ documentId: studioDoc, uploadId: ticket.uploadId })).toEqual({ ok: true, data: { path: ticket.path } });
    expect(await stored("scale-files", ticket.path)).toMatchObject({ mimetype: "image/png", size: String(big.length) });
    // A name without an extension: the browser's type, when it is one of ours.
    const jpeg = await startImageUpload({ documentId: studioDoc, name: "capture", size: 10, type: "image/jpeg" });
    expect(jpeg.ok && jpeg.data.path.endsWith(".jpg")).toBe(true);
  });

  it("refused to anyone outside our team, for a document that does not exist, or for another type", async () => {
    state.admin = null;
    state.client = owner.client;
    expect(await startImageUpload({ documentId: studioDoc, name: "a.png", size: 10, type: "image/png" })).toMatchObject({ ok: false, error: "forbidden" });
    expect((await owner.client.storage.from("scale-files").createSignedUploadUrl(`doc/${studioDoc}/${randomUUID()}.png`)).error).not.toBeNull();
    asTeam(team);
    expect(await startImageUpload({ documentId: randomUUID(), name: "a.png", size: 10, type: "image/png" })).toMatchObject({ ok: false, error: "not_found" });
    expect(await startImageUpload({ documentId: studioDoc, name: "logo.svg", size: 10, type: "image/svg+xml" })).toMatchObject({ ok: false, error: "validation" });
    expect(await startImageUpload({ documentId: studioDoc, name: "a.png", size: 9 * 1024 * 1024, type: "image/png" })).toMatchObject({ ok: false, error: "validation" });
  });

  it("an SVG named .png is refused and removed; another team member cannot confirm someone else's image", async () => {
    asTeam(team);
    const svg = await startImageUpload({ documentId: studioDoc, name: "piege.png", size: SVG.length, type: "image/png" });
    const svgTicket = (svg as { data: Ticket }).data;
    expect(await send(svgTicket, SVG)).toBeNull();
    expect(await confirmImageUpload({ documentId: studioDoc, uploadId: svgTicket.uploadId })).toMatchObject({ ok: false, error: "validation" });
    expect(await stored("scale-files", svgTicket.path)).toBeNull();

    const png = (await startImageUpload({ documentId: studioDoc, name: "b.png", size: PNG.length, type: "image/png" })) as { data: Ticket };
    expect(await send(png.data, PNG)).toBeNull();
    asTeam(team2);
    expect(await confirmImageUpload({ documentId: studioDoc, uploadId: png.data.uploadId })).toMatchObject({ ok: false, error: "not_found" });
    expect(await stored("scale-files", png.data.path)).not.toBeNull();
    asTeam(team);
    expect((await confirmImageUpload({ documentId: studioDoc, uploadId: png.data.uploadId })).ok).toBe(true);
    state.admin = null;
  });
});

describe("limits and the sweep", () => {
  it("one person opens at most UPLOAD_LIMITS.perHour tickets an hour (429 with the time to wait)", async () => {
    await sql(
      `insert into public.upload_tickets (bucket, path, target_id, user_id, filename, size_bytes, content_type, created_at)
       select 'chat-attachments', $1::text || '/' || gen_random_uuid() || '.txt', $1::uuid, $2::uuid, 'x.txt', 1, 'text/plain', now() - interval '30 minutes'
         from generate_series(1, $3::int)`,
      [conversation, nathalie.id, UPLOAD_LIMITS.perHour],
    );
    try {
      as(nathalie);
      const response = await attachUrl(post(`/api/conversations/${conversation}/attachments/upload-url`, { name: "a.txt", size: 5 }), params({ id: conversation }));
      expect(response.status).toBe(429);
      const retryAfter = Number(response.headers.get("Retry-After"));
      expect(retryAfter).toBeGreaterThan(25 * 60);
      expect(retryAfter).toBeLessThanOrEqual(30 * 60 + 5);
    } finally {
      await sql("delete from public.upload_tickets where user_id = $1", [nathalie.id]);
    }
  });

  it("removes what was sent and never registered after a day, keeps what was registered, then forgets the tickets", async () => {
    as(olivier);
    // 1. Sent, never confirmed (the tab closed).
    const abandoned = (await attachStart(conversation, "abandon.txt", 3)).body as unknown as Ticket;
    expect(await send(abandoned, text("abc"))).toBeNull();
    // 2. Confirmed: an attachment row holds it.
    const kept = (await attachStart(conversation, "garde.txt", 3)).body as unknown as Ticket;
    expect(await send(kept, text("def"))).toBeNull();
    expect((await attachDone(conversation, kept.uploadId)).status).toBe(200);
    // 3. Refused, then sent again with the same signed URL (it lives two hours).
    const refused = (await attachStart(conversation, "refus.txt", 3)).body as unknown as Ticket;
    expect(await send(refused, text("toolong"))).toBeNull();
    expect((await attachDone(conversation, refused.uploadId)).status).toBe(400);
    expect(await stored("chat-attachments", refused.path)).toBeNull();
    expect(await send(refused, text("ghi"))).toBeNull();
    // 4. A memory document never confirmed; 5. a Studio image confirmed (its document exists); 6. a fresh ticket.
    as(owner, company, "owner");
    const doc = (await documentStart(companySpace, "oublie.txt", 3)).body as unknown as Ticket;
    expect(await send(doc, text("jkl"))).toBeNull();
    asTeam(team);
    const image = ((await startImageUpload({ documentId: studioDoc, name: "garde.png", size: PNG.length, type: "image/png" })) as { data: Ticket }).data;
    expect(await send(image, PNG)).toBeNull();
    expect((await confirmImageUpload({ documentId: studioDoc, uploadId: image.uploadId })).ok).toBe(true);
    as(olivier);
    const fresh = (await attachStart(conversation, "frais.txt", 3)).body as unknown as Ticket;
    expect(await send(fresh, text("mno"))).toBeNull();

    const old = [abandoned, kept, refused, doc, image].map((t) => t.uploadId);
    await sql("update public.upload_tickets set created_at = now() - make_interval(hours => $2) where id = any ($1)", [old, UPLOAD_LIMITS.sweepHours + 1]);
    // Older tickets of other tests and runs are swept too; loop until ours are gone (bounded batches).
    for (let i = 0; i < 20 && (await sql("select 1 from public.upload_tickets where id = any ($1)", [old])).length; i++) await sweepUploads();
    expect(await sql("select 1 from public.upload_tickets where id = any ($1)", [old])).toHaveLength(0);
    expect(await stored("chat-attachments", abandoned.path)).toBeNull();
    expect(await stored("chat-attachments", refused.path)).toBeNull();
    expect(await stored("memory-documents", doc.path)).toBeNull();
    expect(await stored("chat-attachments", kept.path)).not.toBeNull();
    expect(await stored("scale-files", image.path)).not.toBeNull();
    // A ticket younger than a day is left alone.
    expect(await ticketRow(fresh.uploadId)).not.toBeNull();
    expect(await stored("chat-attachments", fresh.path)).not.toBeNull();
    state.admin = null;
  });

  it("a long backlog is swept in bounded steps (lookups and deletions a few dozen at a time)", async () => {
    await sql(
      `insert into public.upload_tickets (bucket, path, target_id, user_id, filename, size_bytes, content_type, created_at)
       select 'chat-attachments', $1::text || '/' || gen_random_uuid() || '.txt', $1::uuid, $2::uuid, 'x.txt', 1, 'text/plain', now() - interval '30 hours'
         from generate_series(1, 130)`,
      [conversation, rita.id],
    );
    const left = async () => (await sql("select 1 from public.upload_tickets where user_id = $1", [rita.id])).length;
    expect(await left()).toBe(130);
    for (let i = 0; i < 10 && (await left()) > 0; i++) await sweepUploads();
    expect(await left()).toBe(0);
  });

  it("tickets are our server's alone: people can neither read nor write them through the API", async () => {
    for (const user of [olivier, team]) {
      const { data } = await user.client.from("upload_tickets" as never).select("id");
      expect(data ?? []).toEqual([]);
      const insert = await user.client.from("upload_tickets" as never).insert({
        bucket: "chat-attachments",
        path: `${conversation}/${randomUUID()}.txt`,
        target_id: conversation,
        user_id: user.id,
        filename: "x.txt",
        size_bytes: 1,
        content_type: "text/plain",
      } as never);
      expect(insert.error).not.toBeNull();
    }
    const [grants] = await sql<{ anon: boolean; member: boolean }>(
      "select has_table_privilege('anon', 'public.upload_tickets', 'select') as anon, has_table_privilege('authenticated', 'public.upload_tickets', 'select') as member",
    );
    expect(grants).toEqual({ anon: false, member: false });
  });
});
