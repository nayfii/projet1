import type { Snapshot } from "./types";

/** Tiny publish/subscribe so that panels other than the Live view receive every engine snapshot. */
type Fn = (s: Snapshot, tRecv: number) => void;
const subs = new Set<Fn>();
export const publishSnapshot = (s: Snapshot, tRecv: number) => subs.forEach((f) => f(s, tRecv));
export const subscribeSnapshots = (f: Fn) => { subs.add(f); return () => { subs.delete(f); }; };
