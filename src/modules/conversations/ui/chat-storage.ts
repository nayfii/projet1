/**
 * What the chat keeps in this browser: the draft of each conversation (local storage) and, per tab, where
 * the person was reading (session storage). Storage can be refused (private mode): reads give null and
 * writes are skipped, nothing else changes.
 */

export const DRAFT_KEY = "cendr-draft:";
// The distance from the newest message (the earlier key held a distance from the top).
export const SCROLL_KEY = "cendr-scroll-end:";

export function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Session storage write (null removes); storage can be refused (private mode). */
export function writeSession(key: string, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Not kept: nothing else changes.
  }
}

export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value.slice(0, 20_000));
  } catch {
    // Not kept: the draft only lives in the page.
  }
}
