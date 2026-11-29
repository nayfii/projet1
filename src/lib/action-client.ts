import * as React from "react";

/**
 * Server actions when the connection drops.
 *
 * A server action is a request to our server: offline, it rejects with the browser's network error
 * ("Failed to fetch"). Left alone, that error reaches the page's error boundary and replaces the
 * screen ("Un problème est survenu"), losing what was typed. These helpers catch that one error,
 * tell the person ("Connexion perdue, réessayez", shown by the Toaster) and leave the
 * screen, the dialog and its fields as they were. Any other error is thrown as before.
 *
 * - `useActionTransition()`: drop-in for `useTransition()` around `await someAction()`.
 * - `useFormAction(action, initial)`: drop-in for `useActionState()` (forms with `action={…}`).
 * - `runAction(() => someAction())`: an action awaited outside a transition; `undefined` when offline.
 * The Toaster also catches a network failure nobody awaited (a background load), so none is silent.
 */

export const CONNECTION_LOST_EVENT = "cendr:connection-lost";

const NETWORK_MESSAGE = /failed to fetch|networkerror|network error|load failed|network request failed|fetch failed|connection (was )?(lost|reset|refused)/i;

/** The browser's "could not reach the server" error (never a refusal or a bug of ours). */
export function isNetworkError(error: unknown): boolean {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) return error.name === "NetworkError";
  if (!(error instanceof TypeError)) return false;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return offline || NETWORK_MESSAGE.test(error.message);
}

export type ConnectionLostDetail = { description?: string };

/**
 * Tells the person the connection dropped (one notice at a time, shown by the Toaster);
 * `description` says what was not done ("Le nouveau nom n'a pas été enregistré.").
 */
export function reportConnectionLost(detail: ConnectionLostDetail = {}) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<ConnectionLostDetail>(CONNECTION_LOST_EVENT, { detail }));
}

/** Runs one server action; offline, tells the person and resolves to `undefined` instead of throwing. */
export async function runAction<T>(task: () => Promise<T>, detail?: ConnectionLostDetail): Promise<T | undefined> {
  try {
    return await task();
  } catch (error) {
    if (!isNetworkError(error)) throw error;
    reportConnectionLost(detail);
    return undefined;
  }
}

/**
 * `useTransition()` for server actions: offline, the rest of the callback does not run (nothing is
 * shown as saved), the person is told, and the screen stays as it was.
 */
export function useActionTransition(): [boolean, (callback: () => void | Promise<void>) => void] {
  const [pending, startTransition] = React.useTransition();
  const start = React.useCallback(
    (callback: () => void | Promise<void>) =>
      startTransition(() => {
        const result = callback();
        if (result instanceof Promise) return runAction(() => result).then(() => undefined);
      }),
    [startTransition],
  );
  return [pending, start];
}

// React empties a form once its action has run (form.reset()). After a network failure, that would
// erase what the person typed: the next reset, within a moment, is cancelled (a reset is cancelable).
let keepFieldsUntil = 0;
let resetGuardInstalled = false;
function keepFieldsOnNextReset() {
  if (typeof document === "undefined") return;
  keepFieldsUntil = Date.now() + 2000;
  if (resetGuardInstalled) return;
  resetGuardInstalled = true;
  document.addEventListener(
    "reset",
    (event) => {
      if (Date.now() > keepFieldsUntil) return;
      keepFieldsUntil = 0;
      event.preventDefault();
    },
    true,
  );
}

/**
 * `useActionState()` for forms: offline, the state stays as it was, the form keeps what was typed and
 * the person is told.
 */
export function useFormAction<State, Payload>(
  action: (state: Awaited<State>, payload: Payload) => State | Promise<State>,
  initialState: Awaited<State>,
): [state: Awaited<State>, dispatch: (payload: Payload) => void, isPending: boolean] {
  const safe = React.useMemo(
    () =>
      async (state: Awaited<State>, payload: Payload): Promise<Awaited<State>> => {
        try {
          return await action(state, payload);
        } catch (error) {
          if (!isNetworkError(error)) throw error;
          keepFieldsOnNextReset();
          reportConnectionLost();
          return state;
        }
      },
    [action],
  );
  return React.useActionState(safe, initialState);
}
