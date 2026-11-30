import { after } from "next/server";
import { memberOrNull } from "@/lib/auth/guards";
import { logEvent } from "@/lib/log";
import { startStageClock, stageFields } from "@/lib/stage-clock";
import { chatRequestSchema, prepareChatTurn } from "@/modules/conversations/server/chat-service";
import type { ChatStreamEvent } from "@/modules/conversations/stream-events";
import { rateLimitedResponse, takeRateLimit } from "@/modules/usage/server/rate-limit";

// Long answers can take a while; the platform default may be shorter.
export const maxDuration = 300;

/**
 * Sends a message (or regenerates the last answer) and streams the answer as NDJSON.
 * Authorisation: active member (here), the person's rate limit (here, counted while the body is read),
 * conversation participant (RLS), model rules and quotas (prepareChatTurn). Nothing reaches a provider
 * before all of these pass. Each turn writes one log line with its stage timings (`chat.turn`, codes and
 * numbers only: docs/OBSERVABILITY.md "Stage timings").
 */
export async function POST(request: Request) {
  // The turn's clock starts when the request arrives: its "scope" stage includes the checks below.
  const clock = startStageClock();
  const ctx = await memberOrNull();
  if (!ctx) return Response.json({ error: "forbidden" }, { status: 403 });

  const [body, rate] = await Promise.all([request.json().catch(() => null), takeRateLimit("chat", { companyId: ctx.active.companyId, userId: ctx.user.id })]);
  if (!rate.ok) return rateLimitedResponse(rate.retryAfter);
  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "validation" }, { status: 400 });

  const prepared = await prepareChatTurn(ctx, parsed.data, { clock });
  if (!prepared.ok) {
    logEvent("info", "chat.turn", { kind: "refused", status: "refused", code: prepared.error, ...stageFields(clock.snapshot()) });
    // A deep research over its own limit per person (CHAT_PARITY 17.4): the same 429 as the chat's.
    if (prepared.error === "rate_limited") return rateLimitedResponse(prepared.retryAfter ?? 60);
    return Response.json({ error: prepared.error }, { status: prepared.status });
  }

  const encoder = new TextEncoder();
  let task: Promise<void> = Promise.resolve();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: ChatStreamEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          // The browser went away (reload, closed tab): the answer keeps being written and saved.
        }
      };
      task = (async () => {
        // What the turn's log line says: how it ended, which provider answered (codes only).
        const outcome: { status: string; code: string | null; provider: string | null; auto: boolean; apps: number } = { status: "stopped", code: null, provider: null, auto: false, apps: 0 };
        try {
          for await (const event of prepared.run()) {
            if (event.type === "meta") {
              outcome.provider = event.model.provider;
              outcome.auto = event.routing !== null;
            } else if (event.type === "app" && event.status === "running") outcome.apps += 1;
            else if (event.type === "done") outcome.status = "ok";
            else if (event.type === "posted") outcome.status = "posted";
            else if (event.type === "error") {
              outcome.status = "error";
              outcome.code = event.code;
            }
            send(event);
          }
        } catch {
          outcome.status = "error";
          outcome.code = "server_error";
          send({ type: "error", code: "server_error", retryable: true });
        } finally {
          try {
            controller.close();
          } catch {
            // Already closed by the client.
          }
        }
        logEvent(outcome.status === "error" ? "warn" : "info", "chat.turn", { kind: prepared.kind, ...outcome, ...stageFields(clock.snapshot()) });
        // Learning (Cendr Consciousness): after the answer is fully streamed and saved.
        await prepared.afterwards?.();
      })();
    },
  });
  // Saving the answer, the usage and the learning must finish even if the browser disconnects.
  after(() => task);

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}
