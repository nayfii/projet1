import "server-only";
import { fakeProviderEnabled } from "@/lib/env";
import type { ChatProvider, ProviderId } from "../types";
import { anthropicProvider } from "./adapters/anthropic";
import { createFakeProvider } from "./adapters/fake";
import { googleProvider } from "./adapters/google";
import { openaiMedia, openaiProvider } from "./adapters/openai";

const REAL: Record<ProviderId, ChatProvider> = {
  openai: openaiProvider,
  anthropic: anthropicProvider,
  google: googleProvider,
};

export function getProvider(id: ProviderId): ChatProvider {
  return fakeProviderEnabled() ? createFakeProvider(id) : REAL[id];
}

/** Providers whose real API key is set, whatever the test mode (our console's provider health). */
export function providersWithKeys(): Set<ProviderId> {
  return new Set((Object.keys(REAL) as ProviderId[]).filter((id) => REAL[id].isConfigured()));
}

export function configuredProviders(): Set<ProviderId> {
  return new Set((Object.keys(REAL) as ProviderId[]).filter((id) => getProvider(id).isConfigured()));
}

/**
 * Media models (Mission 08: every model through the registry): OpenAI's speech-to-text and image models.
 * Null when the key is missing. Test mode (AI_FAKE_PROVIDER) is decided by each feature, which then calls
 * no model at all (`dictation/server/transcribe.ts`, `images/server/generate.ts`, `avatars/server/generate.ts`).
 */
export function transcriptionModel(apiModelId: string) {
  return openaiMedia.transcription(apiModelId);
}

export function imageModel(apiModelId: string) {
  return openaiMedia.image(apiModelId);
}
