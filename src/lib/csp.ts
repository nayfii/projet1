/**
 * The site's Content Security Policy (docs/SECURITY.md §1 "Content Security Policy"), sent by the proxy
 * on every page and route with a nonce made for that response: a script runs only if our server wrote it
 * (Next.js puts the nonce on its own scripts; the root layout on the theme script) or if one of those
 * loaded it ('strict-dynamic'). An injected `<script>` or inline handler has no nonce and is refused.
 * Styles keep 'unsafe-inline' (components set inline styles). Network access stays limited to our site
 * and our Supabase project, so a planted instruction cannot make a page send data elsewhere.
 */

/** A fresh nonce: 128 random bits, base64 (letters, digits, + / =: safe in a header and an attribute). */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/** The knowledge import's tutorial video (IMPORT_TUTORIAL_VIDEO_URL): only its own host is let in. */
function tutorialVideo(): { media: string; frame: string } {
  try {
    const url = new URL(process.env.IMPORT_TUTORIAL_VIDEO_URL ?? "");
    if (url.protocol !== "https:") return { media: "", frame: "" };
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(url.hostname)) return { media: "", frame: " https://www.youtube-nocookie.com" };
    if (/(^|\.)vimeo\.com$/.test(url.hostname)) return { media: "", frame: " https://player.vimeo.com" };
    return { media: ` ${url.origin}`, frame: "" };
  } catch {
    return { media: "", frame: "" };
  }
}

export function contentSecurityPolicy(nonce: string, options: { dev?: boolean } = {}): string {
  const supabase = (() => {
    try {
      return process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin : "";
    } catch {
      return "";
    }
  })();
  const video = tutorialVideo();
  return [
    "default-src 'self'",
    // No 'unsafe-inline': only scripts carrying this response's nonce, and what they load. Development
    // also needs eval (React's debugging and hot reload); production never gets it.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${options.dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${supabase}`.trim(),
    "font-src 'self' data:",
    `connect-src 'self' ${supabase} ${supabase.replace(/^http/, "ws")}`.trim(),
    `media-src 'self' blob: ${supabase}${video.media}`.trim(),
    `frame-src 'self' blob: data:${video.frame}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** The nonce of the current page, for documents it builds itself (the Motion Design preview's frame). */
export function pageNonce(): string | undefined {
  if (typeof document === "undefined") return undefined;
  // Browsers hide the attribute's value once the page is read; the property keeps it.
  return document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce || undefined;
}
