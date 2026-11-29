import * as React from "react";
import type { TimelineMessage } from "../types";
import { readSession, SCROLL_KEY, writeSession } from "./chat-storage";

/** Scroll anchoring keeps what is read in place when content grows below it (not in Safari). */
const SCROLL_ANCHORING = typeof CSS !== "undefined" && CSS.supports("overflow-anchor", "auto");

/**
 * The conversation's scroller: kept on the newest message while an answer streams (unless the person
 * scrolled up), the reading position of this tab, and "jump to the latest message".
 *
 * Every conversation but one received with a handover file is anchored to its newest message by CSS
 * (`anchoredToEnd`): a column-reverse scroller starts at its end and keeps the end in view while an answer
 * grows (and, scrolled up, keeps what the person reads in place). It opens there from the server's HTML,
 * with no scroll after loading and no measuring on each word (PERFORMANCE_BASELINE §4 items 2 and 5).
 */
export function useTimelineScroll({ conversationId, messages, anchoredToEnd }: { conversationId: string | null; messages: TimelineMessage[]; anchoredToEnd: boolean }) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  // A conversation received with a handover file opens at the top, on the file.
  const stickToBottom = React.useRef(anchoredToEnd);
  // The view is exactly at the newest message (known from the last scroll, so nothing is measured).
  const atEnd = React.useRef(true);
  // Without scroll anchoring: where the person reads, from the top of the conversation.
  const readFrom = React.useRef<number | null>(null);
  // "Jump to the latest message" appears once the person scrolled up.
  const [awayFromBottom, setAwayFromBottom] = React.useState(false);
  const scrollSave = React.useRef<number | undefined>(undefined);

  // Keep the newest message in view while the answer streams, unless the person scrolled up. Anchored to
  // the end, the browser does it; the view is only brought back when it is near the end but not on it
  // (the person scrolled a little, or sent a message from higher up). Done before the frame is drawn.
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!anchoredToEnd) {
      if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    } else if (stickToBottom.current) {
      if (!atEnd.current) {
        el.scrollTop = 0;
        atEnd.current = true;
      }
    } else if (!SCROLL_ANCHORING && readFrom.current !== null) {
      // Browsers without scroll anchoring (Safari): what the person reads stays where it was.
      const target = -(el.scrollHeight - el.clientHeight - readFrom.current);
      if (Math.abs(el.scrollTop - target) >= 1) el.scrollTop = target;
    }
  }, [messages, anchoredToEnd]);

  // Coming back to a conversation: the reading position of this tab, if the person had scrolled up
  // (kept as the distance from the newest message).
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    const saved = conversationId ? Number(readSession(`${SCROLL_KEY}${conversationId}`) ?? NaN) : NaN;
    if (!el || !Number.isFinite(saved) || saved <= 0) return;
    stickToBottom.current = false;
    atEnd.current = false;
    el.scrollTop = anchoredToEnd ? -saved : el.scrollHeight - el.clientHeight - saved;
    // Mount only: later scrolls are the person's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const fromEnd = anchoredToEnd ? Math.max(0, -el.scrollTop) : el.scrollHeight - el.scrollTop - el.clientHeight;
    atEnd.current = fromEnd < 1;
    stickToBottom.current = fromEnd < 80;
    readFrom.current = anchoredToEnd && !SCROLL_ANCHORING ? el.scrollHeight - el.clientHeight + el.scrollTop : null;
    if (awayFromBottom === stickToBottom.current) setAwayFromBottom(!stickToBottom.current);
    // Reading position kept for this tab: coming back to the conversation reopens it there.
    // Written once the scrolling pauses, not on every scrolled pixel.
    if (conversationId) {
      window.clearTimeout(scrollSave.current);
      const key = `${SCROLL_KEY}${conversationId}`;
      const value = stickToBottom.current ? null : String(Math.round(fromEnd));
      scrollSave.current = window.setTimeout(() => writeSession(key, value), 150);
    }
  };

  const jumpToLatest = () => {
    const el = scrollRef.current;
    stickToBottom.current = true;
    setAwayFromBottom(false);
    el?.scrollTo({ top: anchoredToEnd ? 0 : el.scrollHeight, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  /** An answer starts: the view follows it to the end. */
  const follow = () => {
    stickToBottom.current = true;
  };

  return { scrollRef, onScroll, awayFromBottom, jumpToLatest, follow };
}
