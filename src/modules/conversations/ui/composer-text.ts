import * as React from "react";

/**
 * The message box's text, for the few things outside the composer that follow it as it is typed (the
 * header's "link to a client" suggestion). The composer owns the text and writes it here after each change;
 * only those readers are drawn again, so typing never draws the page, its timeline or its workspace again.
 */
export type ComposerText = {
  get: () => string;
  set: (text: string) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createComposerText(): ComposerText {
  let text = "";
  const listeners = new Set<() => void>();
  return {
    get: () => text,
    set: (next) => {
      if (next === text) return;
      text = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The box is empty in the server's HTML (a saved draft comes back in the browser). */
const serverText = () => "";
const unsubscribed = () => () => {};

/** The text as typed; `follow` false: read when drawn for another reason, not followed key by key. */
export function useComposerText(store: ComposerText, follow = true): string {
  return React.useSyncExternalStore(follow ? store.subscribe : unsubscribed, store.get, serverText);
}
