"use client";

import type { QueueStore, StoredPart } from "../upload-queue";

/**
 * Where the browser keeps a meeting's audio until our server has it (IndexedDB, this device only):
 * - the part being recorded, every few seconds (`slices`), so a tab that closes loses those seconds at
 *   most — the next visit turns them into a part and sends it;
 * - finished parts waiting to be sent (`parts`), kept across a network cut, a reload or a restart;
 * - the meeting's own notes (`meta`): the next part number, an end asked while offline.
 * Removed as soon as the server acknowledges. Without IndexedDB (some private windows), the same rules
 * hold in memory for as long as the tab stays open.
 */

const DB_NAME = "cendr-meetings";
const VERSION = 1;

type SliceRow = { meetingId: string; seq: number; index: number; blob: Blob; startedAt: number };
type PartRow = { meetingId: string; seq: number; blob: Blob; durationMs: number };
export type MeetingMeta = { meetingId: string; nextSeq: number; ending: boolean };

let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (opening) return opening;
  opening = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const request = indexedDB.open(DB_NAME, VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("slices")) db.createObjectStore("slices", { keyPath: ["meetingId", "seq", "index"] });
        if (!db.objectStoreNames.contains("parts")) db.createObjectStore("parts", { keyPath: ["meetingId", "seq"] });
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "meetingId" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

function run<T>(db: IDBDatabase, store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = work(tx.objectStore(store));
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Memory fallback (no IndexedDB): the same shape, for this tab only. */
const memory = { slices: new Map<string, SliceRow>(), parts: new Map<string, PartRow>(), meta: new Map<string, MeetingMeta>() };
const sliceKey = (s: { meetingId: string; seq: number; index: number }) => `${s.meetingId}|${s.seq}|${s.index}`;
const partKey = (p: { meetingId: string; seq: number }) => `${p.meetingId}|${p.seq}`;

const inRange = (meetingId: string) => IDBKeyRange.bound([meetingId, -Infinity, -Infinity], [meetingId, Infinity, Infinity]);
const partsRange = (meetingId: string) => IDBKeyRange.bound([meetingId, -Infinity], [meetingId, Infinity]);

export async function putSlice(row: SliceRow): Promise<void> {
  const db = await openDb();
  if (!db) return void memory.slices.set(sliceKey(row), row);
  await run(db, "slices", "readwrite", (s) => s.put(row)).catch(() => memory.slices.set(sliceKey(row), row));
}

async function slicesOf(meetingId: string): Promise<SliceRow[]> {
  const db = await openDb();
  const kept = [...memory.slices.values()].filter((s) => s.meetingId === meetingId);
  if (!db) return kept;
  const stored = ((await run(db, "slices", "readonly", (s) => s.getAll(inRange(meetingId))).catch(() => [])) ?? []) as SliceRow[];
  return [...stored, ...kept];
}

async function dropSlices(meetingId: string, seq: number): Promise<void> {
  for (const [key, s] of memory.slices) if (s.meetingId === meetingId && s.seq === seq) memory.slices.delete(key);
  const db = await openDb();
  if (db) await run(db, "slices", "readwrite", (s) => s.delete(IDBKeyRange.bound([meetingId, seq, -Infinity], [meetingId, seq, Infinity]))).catch(() => undefined);
}

export async function putPart(row: PartRow): Promise<void> {
  const db = await openDb();
  if (!db) return void memory.parts.set(partKey(row), row);
  await run(db, "parts", "readwrite", (s) => s.put(row)).catch(() => memory.parts.set(partKey(row), row));
}

/**
 * A part finished: its slices become one file (the recorder's own pieces, in order), kept until sent.
 * `durationMs` is the part's real length.
 */
export async function closePart(meetingId: string, seq: number, durationMs: number, type: string): Promise<boolean> {
  const slices = (await slicesOf(meetingId)).filter((s) => s.seq === seq).sort((a, b) => a.index - b.index);
  if (!slices.length) return false;
  await putPart({ meetingId, seq, blob: new Blob(slices.map((s) => s.blob), { type }), durationMs });
  await dropSlices(meetingId, seq);
  return true;
}

/**
 * After a tab closed while recording: the part that was being recorded is rebuilt from its slices (its
 * length estimated from when its first slice was kept and how many there are).
 */
export async function recoverSlices(meetingId: string, sliceMs: number): Promise<number[]> {
  const bySeq = new Map<number, SliceRow[]>();
  for (const s of await slicesOf(meetingId)) bySeq.set(s.seq, [...(bySeq.get(s.seq) ?? []), s]);
  const recovered: number[] = [];
  for (const [seq, slices] of bySeq) {
    slices.sort((a, b) => a.index - b.index);
    const type = slices[0].blob.type || "audio/webm";
    if (await closePart(meetingId, seq, slices.length * sliceMs, type)) recovered.push(seq);
  }
  return recovered.sort((a, b) => a - b);
}

/** The queue's storage for one meeting. */
export function partQueueStore(meetingId: string): QueueStore {
  return {
    async pending(): Promise<StoredPart[]> {
      const kept = [...memory.parts.values()].filter((p) => p.meetingId === meetingId);
      const db = await openDb();
      const stored = db ? (((await run(db, "parts", "readonly", (s) => s.getAll(partsRange(meetingId))).catch(() => [])) ?? []) as PartRow[]) : [];
      const all = new Map<number, PartRow>();
      for (const p of [...stored, ...kept]) all.set(p.seq, p);
      return [...all.values()].map((p) => ({ seq: p.seq, durationMs: p.durationMs, blob: p.blob }));
    },
    async remove(seq: number): Promise<void> {
      memory.parts.delete(partKey({ meetingId, seq }));
      const db = await openDb();
      if (db) await run(db, "parts", "readwrite", (s) => s.delete([meetingId, seq])).catch(() => undefined);
    },
  };
}

export async function readMeta(meetingId: string): Promise<MeetingMeta | null> {
  const db = await openDb();
  if (!db) return memory.meta.get(meetingId) ?? null;
  return ((await run(db, "meta", "readonly", (s) => s.get(meetingId)).catch(() => undefined)) as MeetingMeta | undefined) ?? memory.meta.get(meetingId) ?? null;
}

export async function writeMeta(meta: MeetingMeta): Promise<void> {
  memory.meta.set(meta.meetingId, meta);
  const db = await openDb();
  if (db) await run(db, "meta", "readwrite", (s) => s.put(meta)).catch(() => undefined);
}

/** Everything kept for a meeting (it ended, or it was deleted). */
export async function forgetMeeting(meetingId: string): Promise<void> {
  memory.meta.delete(meetingId);
  for (const [key, p] of memory.parts) if (p.meetingId === meetingId) memory.parts.delete(key);
  for (const [key, s] of memory.slices) if (s.meetingId === meetingId) memory.slices.delete(key);
  const db = await openDb();
  if (!db) return;
  await Promise.all([
    run(db, "meta", "readwrite", (s) => s.delete(meetingId)),
    run(db, "parts", "readwrite", (s) => s.delete(partsRange(meetingId))),
    run(db, "slices", "readwrite", (s) => s.delete(inRange(meetingId))),
  ]).catch(() => undefined);
}
