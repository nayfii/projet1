"use client";

import * as React from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { createBrowserSupabase } from "@/lib/supabase/client";

/**
 * Calls `onAdded` when a colleague adds this person to a conversation (or transfers one to them).
 * Mounted by every member page: the Supabase browser client (≈ 66 KB gzip) is loaded once the page is
 * there, not with it (PERFORMANCE_BASELINE §4 item 6).
 */
export function useMyConversationsRealtime(meId: string, onAdded: () => void) {
  const handler = React.useRef(onAdded);
  React.useEffect(() => {
    handler.current = onAdded;
  });

  React.useEffect(() => {
    let supabase: ReturnType<typeof createBrowserSupabase> | null = null;
    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    void (async () => {
      const { createBrowserSupabase } = await import("@/lib/supabase/client");
      if (cancelled) return;
      supabase = createBrowserSupabase();
      const { data } = await supabase.auth.getSession();
      if (data.session) await supabase.realtime.setAuth(data.session.access_token);
      if (cancelled) return;
      // RLS applies: only rows of conversations this person can now see are delivered.
      channel = supabase
        .channel(`participants:${meId}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "conversation_participants", filter: `user_id=eq.${meId}` }, () => handler.current())
        .subscribe();
    })();
    return () => {
      cancelled = true;
      if (channel && supabase) void supabase.removeChannel(channel);
    };
  }, [meId]);
}
