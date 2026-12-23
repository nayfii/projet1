"use client";

import * as React from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { createBrowserSupabase } from "@/lib/supabase/client";
import type { Shown } from "@/modules/conversations/ui/timeline-messages";

/**
 * Real time for one conversation (Supabase Realtime):
 * - new or updated messages and participant changes (Postgres Changes: RLS applies, so each person
 *   only hears about messages they may see);
 * - who is here and who is typing (Presence on the private channel "conversation:<id>", which only
 *   the conversation's participants may join).
 * An event can be lost for good (a phone asleep, a connection dropped, the live service restarting): when the
 * channel joins, the network is back, the page is shown again and every 45 seconds, `shown()` says what this
 * browser holds and the ids it lacks are read (RLS: only messages this person may see) and announced like any other.
 */
const CATCH_UP_MS = 45_000;

export function useConversationRealtime({
  conversationId,
  meId,
  onMessage,
  onParticipants,
  shown,
}: {
  conversationId: string | null;
  meId: string;
  /** `fromWorkflow`: posted by a workflow ("Publier dans une conversation"), not by anyone here. */
  onMessage: (messageId: string, fromWorkflow: boolean) => void;
  onParticipants: () => void;
  /** What this browser shows, to find what it missed; null when there is nothing to catch up (alone here). */
  shown: () => Shown | null;
}) {
  const [online, setOnline] = React.useState<Set<string>>(new Set());
  const [typing, setTyping] = React.useState<Set<string>>(new Set());
  const channelRef = React.useRef<RealtimeChannel | null>(null);
  /** When "is typing" was last announced; 0 when not typing. */
  const lastSent = React.useRef(0);
  const handlers = React.useRef({ onMessage, onParticipants, shown });
  React.useEffect(() => {
    handlers.current = { onMessage, onParticipants, shown };
  });

  React.useEffect(() => {
    if (!conversationId) return;
    let supabase: ReturnType<typeof createBrowserSupabase> | null = null;
    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    let asking = false;
    const catchUp = async () => {
      const known = handlers.current.shown();
      if (!supabase || !known || asking || cancelled || document.visibilityState === "hidden" || navigator.onLine === false) return;
      asking = true;
      try {
        const later = `and(seq.gt.${known.lastSeq},superseded_at.is.null)`;
        const { data } = await supabase
          .from("messages")
          .select("id, status")
          .eq("conversation_id", conversationId)
          .or(known.unfinished.length ? `${later},id.in.(${known.unfinished.join(",")})` : later)
          .order("seq")
          .limit(50);
        if (cancelled) return;
        // An answer still being written here as there has nothing new to say.
        for (const m of data ?? []) if (m.status !== "streaming" || !known.unfinished.includes(m.id)) handlers.current.onMessage(m.id, false);
      } finally {
        asking = false;
      }
    };
    const back = () => void catchUp();
    const timer = setInterval(back, CATCH_UP_MS);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    void (async () => {
      // The Supabase browser client is loaded once the conversation is there, not with it.
      const { createBrowserSupabase } = await import("@/lib/supabase/client");
      if (cancelled) return;
      supabase = createBrowserSupabase();
      // Private channels are authorised with the person's own session.
      const { data } = await supabase.auth.getSession();
      if (data.session) await supabase.realtime.setAuth(data.session.access_token);
      if (cancelled) return;
      const ch = supabase.channel(`conversation:${conversationId}`, { config: { private: true, presence: { key: meId } } });
      ch.on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` }, (payload) => {
        const row = payload.new as { id?: string; context_meta?: { workflow?: unknown } | null } | null;
        // A scheduled task's result (CHAT_PARITY 17.2) is the only message nobody in this browser asked for.
        if (row?.id) handlers.current.onMessage(row.id, Boolean(row.context_meta?.workflow));
      })
        .on("postgres_changes", { event: "*", schema: "public", table: "conversation_participants", filter: `conversation_id=eq.${conversationId}` }, () =>
          handlers.current.onParticipants(),
        )
        .on("presence", { event: "sync" }, () => {
          const state = ch.presenceState<{ typing?: boolean }>();
          setOnline(new Set(Object.keys(state)));
          setTyping(new Set(Object.entries(state).filter(([key, metas]) => key !== meId && metas.some((m) => m.typing)).map(([key]) => key)));
        })
        .subscribe((status) => {
          if (status !== "SUBSCRIBED") return;
          // Someone who began writing before the channel was joined is announced now.
          void ch.track({ typing: lastSent.current > 0 });
          // Joined, or joined again: what was written meanwhile announced itself to nobody here.
          void catchUp();
        });
      channel = ch;
      channelRef.current = ch;
    })();
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
      channelRef.current = null;
      if (channel && supabase) void supabase.removeChannel(channel);
    };
  }, [conversationId, meId]);

  // "Is typing…": announced at most every 1.5 s, withdrawn 3 s after the last keystroke.
  const stopTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const notifyTyping = React.useCallback(() => {
    const ch = channelRef.current;
    if (!ch) return;
    const now = Date.now();
    if (now - lastSent.current > 1500) {
      lastSent.current = now;
      void ch.track({ typing: true });
    }
    if (stopTimer.current) clearTimeout(stopTimer.current);
    stopTimer.current = setTimeout(() => {
      lastSent.current = 0;
      void channelRef.current?.track({ typing: false });
    }, 3000);
  }, []);
  /** The message was sent: no longer "typing". */
  const stopTyping = React.useCallback(() => {
    if (stopTimer.current) clearTimeout(stopTimer.current);
    if (lastSent.current === 0) return;
    lastSent.current = 0;
    void channelRef.current?.track({ typing: false });
  }, []);

  return { online, typing, notifyTyping, stopTyping };
}
