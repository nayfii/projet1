/**
 * The types an image made by the image model is stored with (the answer's file, in the `chat-attachments` bucket).
 * The bucket accepts these types (migration 20261201200001; a unit test compares the lists).
 */
export const GENERATED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type GeneratedImageType = (typeof GENERATED_IMAGE_TYPES)[number];
