import "server-only";
import { createOpenAI } from "@ai-sdk/openai";
import { aiProviderKey } from "@/lib/env";
import { createAiSdkProvider } from "../ai-sdk-adapter";

/** OpenAI (ChatGPT models) through the Responses API, stateless: store = false. */
export const openaiProvider = createAiSdkProvider({
  id: "openai",
  apiKey: () => aiProviderKey("openai"),
  // Explicit base URL: an OPENAI_BASE_URL variable on the host must never redirect customer data.
  model: (apiModelId, apiKey) => createOpenAI({ apiKey, baseURL: "https://api.openai.com/v1" })(apiModelId),
  providerOptions: { openai: { store: false } },
  webSearchTools: (apiKey) => ({ web_search: createOpenAI({ apiKey, baseURL: "https://api.openai.com/v1" }).tools.webSearch({ searchContextSize: "medium" }) }),
});

/**
 * OpenAI's models that are not chat models: speech → text (dictation) and images (chat images, avatars).
 * Same rules as the chat adapter: our fixed base URL, the key from the environment. Reached through the
 * registry (`transcriptionModel`, `imageModel`) and called through the engine's `callMedia`.
 */
export const openaiMedia = {
  isConfigured: () => Boolean(aiProviderKey("openai")),
  transcription: (apiModelId: string) => {
    const apiKey = aiProviderKey("openai");
    return apiKey ? createOpenAI({ apiKey, baseURL: "https://api.openai.com/v1" }).transcription(apiModelId) : null;
  },
  image: (apiModelId: string) => {
    const apiKey = aiProviderKey("openai");
    return apiKey ? createOpenAI({ apiKey, baseURL: "https://api.openai.com/v1" }).image(apiModelId) : null;
  },
};
