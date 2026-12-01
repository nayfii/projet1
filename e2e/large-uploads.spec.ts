import { randomBytes } from "node:crypto";
import { execSync } from "node:child_process";
import { crc32, deflateSync } from "node:zlib";
import { createClient } from "@supabase/supabase-js";
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { answersIn, localQuery, sendMessage, shot, signIn, startCompany, TEAM } from "./helpers";

/**
 * Direct uploads (docs/SECURITY.md "Direct uploads", docs/DEPLOY.md "Taille des envois"): a file above what a Vercel
 * function accepts (about 4.5 MB) goes from the browser straight to storage, then our server confirms it — in the chat
 * and in a memory, end to end; a Studio image above the 1 MB a server action takes, the same way. The former routes
 * that received the file itself are answered here as Vercel answers a body that large (413, not our JSON): any page
 * still sending a file through them fails this spec.
 */
const run = Date.now().toString(36);
const owner = `uploads-owner-${run}@demo.local`;
const company = `Atelier Envois ${run}`;
const BIG = 6 * 1024 * 1024;

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
const calls: { method: string; path: string }[] = [];

/** About 6 MB of plain text: a long inventory, nothing sensitive in it. */
function bigText(label: string): Buffer {
  const parts: string[] = [];
  let size = 0;
  for (let i = 0; size < BIG; i++) {
    const line = `${label} ligne ${String(i).padStart(6, "0")} : procédure de test des envois directs, rangée ${i % 97}.\n`;
    parts.push(line);
    size += Buffer.byteLength(line);
  }
  return Buffer.from(parts.join(""));
}

/** A real PNG (random pixels, stored without compression): about width × height × 3 bytes. */
function bigPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per channel
  header[9] = 2; // RGB
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) randomBytes(width * 3).copy(rows, y * (width * 3 + 1) + 1);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
}

/** Every request this page makes, and the former upload routes answered as the hosting answers a large body. */
async function watch(target: BrowserContext) {
  target.on("request", (request) => calls.push({ method: request.method(), path: new URL(request.url()).pathname }));
  await target.route(/\/api\/(conversations\/[0-9a-f-]{36}\/attachments|memory\/[0-9a-f-]{36}\/documents)$/, (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 413, contentType: "text/plain", body: "Request Entity Too Large" }) : route.continue(),
  );
}
const posted = (pattern: RegExp) => calls.filter((c) => c.method !== "GET" && pattern.test(c.path));

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  context = await browser.newContext({ locale: "fr-FR" });
  await watch(context);
  page = await context.newPage();
});
test.afterAll(async () => context.close());

test("a 6 MB file joins a conversation, straight to storage, and goes with the message", async () => {
  await startCompany(page, owner, "Claire Envois", company);
  await page.goto("/chat");
  await expect(page.getByRole("heading", { name: "Que puis-je faire pour vous ?" })).toBeVisible();
  const file = bigText("Inventaire");
  const confirmed = page.waitForResponse((r) => /\/attachments\/confirm$/.test(new URL(r.url()).pathname) && r.request().method() === "POST", { timeout: 60_000 });
  await page.locator('input[type="file"]').setInputFiles({ name: "inventaire-2027.txt", mimeType: "text/plain", buffer: file });
  const response = await confirmed;
  expect(response.status()).toBe(200);
  // Read on our server from storage: the first 40,000 characters, flagged as partly read.
  expect(await response.json()).toMatchObject({ filename: "inventaire-2027.txt", kind: "document", sizeBytes: file.length, truncated: true, hasText: true });
  await expect(page.getByText("inventaire-2027.txt")).toBeVisible();
  await expect(page.getByText(/n'a pas pu être envoyé/)).toHaveCount(0);
  await shot(page, "uploads-01-chat-large-file");

  const answer = await sendMessage(page, "Résume ce fichier en une phrase");
  await expect(answer).toContainText("[TEST]");
  await expect(page.getByRole("link", { name: /inventaire-2027\.txt/ })).toBeVisible();
  await expect(answersIn(page)).toHaveCount(1);

  const [row] = await localQuery<{ size_bytes: number; storage_path: string; message_id: string | null }>(
    "select a.size_bytes, a.storage_path, a.message_id from public.conversation_attachments a join public.conversations c on c.id = a.conversation_id join public.companies co on co.id = c.company_id where co.name = $1 and a.filename = $2",
    [company, "inventaire-2027.txt"],
  );
  expect(Number(row.size_bytes)).toBe(file.length);
  expect(row.message_id).not.toBeNull();
  const [object] = await localQuery<{ size: string }>("select metadata->>'size' as size from storage.objects where bucket_id = 'chat-attachments' and name = $1", [row.storage_path]);
  expect(Number(object.size)).toBe(file.length);

  // The way it went: a ticket from our server, the file to the storage, a confirmation — never the former route.
  expect(posted(/\/attachments\/upload-url$/)).toHaveLength(1);
  expect(posted(/\/storage\/v1\/object\/upload\/sign\/chat-attachments\//)).toHaveLength(1);
  expect(posted(/\/attachments\/confirm$/)).toHaveLength(1);
  expect(posted(/\/api\/conversations\/[0-9a-f-]{36}\/attachments$/)).toHaveLength(0);
});

test("a 6 MB document joins the company memory the same way, and is read and split into passages", async () => {
  await page.goto("/memory");
  await page.getByRole("link", { name: /Mémoire de l'entreprise/ }).click();
  await page.getByRole("tab", { name: /Documents/ }).click();
  const file = bigText("Procédures");
  const confirmed = page.waitForResponse((r) => /\/documents\/confirm$/.test(new URL(r.url()).pathname) && r.request().method() === "POST", { timeout: 60_000 });
  await page.getByTestId("memory-document-input").first().setInputFiles({ name: "procedures-2027.txt", mimeType: "text/plain", buffer: file });
  expect((await confirmed).status()).toBe(200);
  await expect(page.getByText("« procedures-2027.txt » ajouté. Lecture en cours…")).toBeVisible();
  await expect(page.getByText("procedures-2027.txt")).toBeVisible();
  await expect(page.getByText(/Prêt · \d+ passages/)).toBeVisible({ timeout: 90_000 });
  await shot(page, "uploads-02-memory-large-document");

  const [doc] = await localQuery<{ size_bytes: number; status: string; chunk_count: number }>(
    "select d.size_bytes, d.status, d.chunk_count from public.documents d join public.memory_spaces s on s.id = d.space_id join public.companies co on co.id = s.company_id where co.name = $1 and d.filename = $2",
    [company, "procedures-2027.txt"],
  );
  expect(Number(doc.size_bytes)).toBe(file.length);
  expect(doc.status).toBe("ready");
  expect(doc.chunk_count).toBeGreaterThan(10);
  expect(posted(/\/documents\/upload-url$/)).toHaveLength(1);
  expect(posted(/\/storage\/v1\/object\/upload\/sign\/memory-documents\//)).toHaveLength(1);
  expect(posted(/\/api\/memory\/[0-9a-f-]{36}\/documents$/)).toHaveLength(0);
  // No ticket of this person is left unconfirmed.
  const open = await localQuery("select 1 from public.upload_tickets t join auth.users u on u.id = t.user_id where u.email = $1 and t.confirmed_at is null", [owner]);
  expect(open).toHaveLength(0);
});

test("Studio: an image of about 2 MB is added to a document (a server action took 1 MB at most)", async ({ browser }) => {
  const team = await browser.newContext({ locale: "fr-FR", viewport: { width: 1440, height: 900 } });
  await watch(team);
  const studio = await team.newPage();
  const [{ id: documentId }] = await localQuery<{ id: string }>(
    `insert into public.scale_documents (title, content) values ($1, $2::jsonb) returning id`,
    [`Envois directs ${run}`, JSON.stringify([{ id: `img${run}`, type: "image", text: "" }])],
  );
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { API_URL: string; SECRET_KEY?: string; SERVICE_ROLE_KEY?: string };
  try {
    await signIn(studio, TEAM);
    await studio.goto(`/studio/knowledge/${documentId}`);
    const image = bigPng(900, 800);
    expect(image.length).toBeGreaterThan(2 * 1024 * 1024);
    const chooser = studio.waitForEvent("filechooser");
    await studio.getByRole("button", { name: /Choisir une image/ }).click();
    await (await chooser).setFiles({ name: "capture-ecran.png", mimeType: "image/png", buffer: image });
    const shown = studio.locator('img[src^="/api/studio/image"]');
    await expect(shown).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => shown.evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: 30_000 }).toBe(900);
    await shot(studio, "uploads-03-studio-image");
    // Saved with the document (the editor saves by itself).
    await expect
      .poll(async () => JSON.stringify((await localQuery<{ content: unknown }>("select content from public.scale_documents where id = $1", [documentId]))[0].content), { timeout: 20_000 })
      .toMatch(new RegExp(`doc/${documentId}/[0-9a-f-]{36}\\.png`));
    expect(calls.filter((c) => c.method !== "GET" && /\/storage\/v1\/object\/upload\/sign\/scale-files\//.test(c.path))).toHaveLength(1);
  } finally {
    await team.close();
    const service = createClient(status.API_URL, (status.SECRET_KEY ?? status.SERVICE_ROLE_KEY)!, { auth: { persistSession: false } });
    const { data } = await service.storage.from("scale-files").list(`doc/${documentId}`);
    if (data?.length) await service.storage.from("scale-files").remove(data.map((f) => `doc/${documentId}/${f.name}`));
    await localQuery("delete from public.scale_documents where id = $1", [documentId]);
  }
});
