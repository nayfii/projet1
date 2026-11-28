import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { integrationsSecret } from "@/lib/env";

/**
 * OAuth tokens, and the client secrets of the apps our team registers with each provider (Plugins), are
 * encrypted with AES-256-GCM before they reach the database, with keys derived from
 * INTEGRATIONS_ENCRYPTION_KEY (separate from Hide's key), which never leaves the server. Each use has its
 * own derived key, so a sealed token can never be opened as a client secret, or the other way round.
 */
type Purpose = "tokens" | "client-secrets";
const keys = new Map<Purpose, Buffer>();
let keysFor: string | undefined;

function getKey(purpose: Purpose): Buffer | null {
  const secret = integrationsSecret();
  if (!secret) return null;
  if (keysFor !== secret) {
    keys.clear();
    keysFor = secret;
  }
  let key = keys.get(purpose);
  if (!key) {
    key = Buffer.from(hkdfSync("sha256", secret, "integrations-v1", purpose, 32));
    keys.set(purpose, key);
  }
  return key;
}

export function integrationsConfigured(): boolean {
  return getKey("tokens") !== null;
}

export class IntegrationsUnavailableError extends Error {
  constructor() {
    super("INTEGRATIONS_ENCRYPTION_KEY is not configured");
  }
}

function seal(value: string, purpose: Purpose): string {
  const k = getKey(purpose);
  if (!k) throw new IntegrationsUnavailableError();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${body.toString("base64url")}`;
}

function open(sealed: string, purpose: Purpose): string {
  const k = getKey(purpose);
  if (!k) throw new IntegrationsUnavailableError();
  const [version, iv, tag, body] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !body) throw new Error("Unreadable token");
  const decipher = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}

export const sealToken = (value: string) => seal(value, "tokens");
export const openToken = (sealed: string) => open(sealed, "tokens");

/** A provider app's client secret, entered by our team in our console (never sent back to a browser). */
export const sealClientSecret = (value: string) => seal(value, "client-secrets");
export const openClientSecret = (sealed: string) => open(sealed, "client-secrets");
