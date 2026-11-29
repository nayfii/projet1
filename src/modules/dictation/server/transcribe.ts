import "server-only";
import { transcribe } from "ai";
import { dictationModel, fakeDictationLatencyMs, fakeProviderEnabled } from "@/lib/env";
import { callMedia } from "@/modules/providers/server/call-model";
import { transcriptionModel } from "@/modules/providers/server/registry";
import type { ProviderError } from "@/modules/providers/types";
import { stripPromptEcho } from "../cleanup";

export type Transcript = { text: string; seconds: number | null; model: string; test: boolean };
/** The model failed (or did not answer within 90 s): the code says why, never the audio or the text. */
export type TranscriptFailure = { failed: ProviderError };

/**
 * Speech → text with OpenAI's transcription model (CLAUDE.md §11: "the same model as OpenAI").
 * The recording goes to OpenAI unmasked — Hide applies to the text afterwards, before any chat model
 * (docs/SECURITY.md, data flows). We keep neither the audio nor the text. In test mode no model is called.
 * No hint is given (the real model copied one into the text). The first part goes without a language:
 * the model detects it (people may dictate in French with an English interface); once the dictation's
 * first words say clearly which language it is, the next parts name it (`language`, ISO 639-1), so a
 * short or quiet part is not heard as another language (2026-11-28: "…ça va ? Hallo.").
 * The model is reached through the registry and called through the engine (`callMedia`: timeout that
 * aborts the request, errors mapped to our codes, one log line).
 */
export async function transcribeSpeech(
  audio: Uint8Array,
  locale: "fr" | "en",
  language: string | null = null,
  /**
   * Another feature using the same model (a meeting's parts, docs/MEETINGS.md): its usage feature in
   * the log line, its own timeout, and its own simulated text in test mode.
   */
  use: { feature?: "dictation" | "meeting"; timeoutMs?: number; simulated?: () => string } = {},
): Promise<Transcript | "not_configured" | TranscriptFailure> {
  if (fakeProviderEnabled()) {
    const wait = fakeDictationLatencyMs();
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    // With a hesitation, so the cleanup that follows (and "Show the original") can be seen in test mode.
    const text = use.simulated?.() ?? (locale === "fr" ? "Euh, ceci est une dictée de démonstration (mode test)." : "Um, this is a demo dictation (test mode).");
    return { text, seconds: null, model: "test", test: true };
  }
  const model = dictationModel();
  const transcriber = transcriptionModel(model);
  if (!transcriber) return "not_configured";
  const call = await callMedia({ kind: "transcription", feature: use.feature ?? "dictation", provider: "openai", model, timeoutMs: use.timeoutMs ?? 90_000 }, (signal) =>
    transcribe({
      model: transcriber,
      audio,
      providerOptions: { openai: language ? { temperature: 0, language } : { temperature: 0 } },
      maxRetries: 1,
      abortSignal: signal,
    }),
  );
  if (!call.ok) return { failed: call.error };
  return { text: stripPromptEcho(call.value.text), seconds: call.value.durationInSeconds ?? null, model, test: false };
}
