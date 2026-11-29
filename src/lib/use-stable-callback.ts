import * as React from "react";

/**
 * A function that keeps one identity for the life of the component and always runs the latest version it
 * was given (the props and state of the last render). For callbacks handed to memoised parts: a new closure
 * on every render would draw them again. Updated before any effect runs, so effects and events always reach
 * the latest version; never call it while drawing.
 */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = React.useRef(fn);
  React.useLayoutEffect(() => {
    latest.current = fn;
  });
  return React.useCallback((...args: A) => latest.current(...args), []);
}
