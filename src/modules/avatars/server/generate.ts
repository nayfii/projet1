import "server-only";
import { generateImage } from "ai";
import { avatarImageModel, fakeProviderEnabled } from "@/lib/env";
import { callMedia } from "@/modules/providers/server/call-model";
import { imageModel } from "@/modules/providers/server/registry";
import type { ProviderError } from "@/modules/providers/types";
import { AVATAR_PROMPT } from "../prompt";

export type GeneratedAvatar = { bytes: Uint8Array; mediaType: "image/webp" | "image/png" | "image/jpeg"; model: string; test: boolean };
/** The image model failed (or did not answer within 120 s): the code says why. */
export type AvatarFailure = { failed: ProviderError };

/**
 * Photo → 3D avatar with the standardized prompt (prompt.ts). The photo goes to OpenAI's image
 * model only (docs/SECURITY.md, data flows) and is not kept by us. In test mode no model is called:
 * the result is a fixed test character, fetched from this app's own public files. The model is reached
 * through the registry and called through the engine (`callMedia`: timeout, errors mapped, one log line).
 */
export async function generateAvatar(photo: Uint8Array, origin: string): Promise<GeneratedAvatar | "not_configured" | AvatarFailure> {
  if (fakeProviderEnabled()) {
    const res = await fetch(new URL("/avatars/test-person.png", origin));
    if (!res.ok) throw new Error("test_avatar_missing");
    return { bytes: new Uint8Array(await res.arrayBuffer()), mediaType: "image/png", model: "test", test: true };
  }
  const model = avatarImageModel();
  const maker = imageModel(model);
  if (!maker) return "not_configured";
  const call = await callMedia({ kind: "image", feature: "avatar", provider: "openai", model, timeoutMs: 120_000 }, (signal) =>
    generateImage({
      model: maker,
      prompt: { images: [photo], text: AVATAR_PROMPT },
      size: "1024x1024",
      // A transparent PNG: a cut-out set on the app's own glass (black or white with the interface).
      providerOptions: { openai: { inputFidelity: "high", quality: "medium", background: "transparent", outputFormat: "png" } },
      maxRetries: 1,
      abortSignal: signal,
    }),
  );
  if (!call.ok) return { failed: call.error };
  const { image } = call.value;
  const mediaType = image.mediaType === "image/png" || image.mediaType === "image/jpeg" ? image.mediaType : "image/webp";
  return { bytes: image.uint8Array, mediaType, model, test: false };
}
