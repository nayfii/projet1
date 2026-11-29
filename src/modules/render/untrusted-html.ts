/**
 * AI-written HTML documents — Motion Design compositions (`composition.ts`) and HTML artifacts (apps, sites,
 * dashboards, prototypes: `artifacts/html.ts`) — prepared by ONE helper before they are shown or rendered. They are
 * untrusted: they only ever run in a sandboxed frame with an opaque origin (the preview, the artifact frame) or in
 * the render worker's headless browser, behind a policy under which nothing leaves the document.
 *
 * Pure, and imported by relative path from `composition.ts`: the render worker bundles this folder only.
 */

/**
 * Larger documents are neither shown nor rendered: a Motion Design composition is refused beyond it
 * (`inspectComposition`), an HTML artifact is not served (a message holds at most 100,000 characters anyway).
 */
export const MAX_UNTRUSTED_HTML_CHARS = 120_000;

/**
 * The policy of a document that carries everything it needs: its own inline code and styles, images, media and
 * fonts as `data:` / `blob:` addresses; no request of any kind (`connect-src 'none'`, no outside script, style,
 * image, font or frame), no form sent, no base address. `ownFolder`: the render worker also lets it read the files
 * copied next to it (`'self'`).
 */
export function selfContainedPolicy(options: { ownFolder?: boolean } = {}): string {
  const own = options.ownFolder ? " 'self'" : "";
  return [
    `default-src 'none'`,
    `script-src${own} 'unsafe-inline'`,
    `style-src${own} 'unsafe-inline'`,
    `img-src${own} data: blob:`,
    `media-src${own} data: blob:`,
    `font-src${own} data:`,
    `connect-src${own || " 'none'"}`,
    `base-uri 'none'`,
    `form-action 'none'`,
  ].join("; ");
}

/**
 * The document without what would make it depend on, or lead to, anything outside itself: scripts loaded from an
 * address, `<link>` tags (stylesheets, preloads, icons…), `<base>` addresses and `<meta http-equiv>` tags (a refresh
 * to another page, a policy of its own). The policy placed on it does the rest.
 */
export function withoutOutsideResources(html: string): string {
  return html
    .replace(/<script\b[^>]*\bsrc\s*=[^>]*>\s*<\/script\s*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "")
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "");
}

/** `head` placed first in the document's head (one is made, or a whole document around a fragment). */
export function prependToHead(html: string, head: string): string {
  if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, (tag) => `${tag}${head}`);
  if (/<html\b[^>]*>/i.test(html)) return html.replace(/<html\b[^>]*>/i, (tag) => `${tag}<head>${head}</head>`);
  return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`;
}

/**
 * The one preparation of an AI-written document: refused when larger than `maxChars` (null), outside resources
 * removed, the caller's own changes (`transform`: a composition's files and nonce), then `head` placed first.
 */
export function prepareUntrustedHtml(
  html: string,
  options: { head: string; maxChars?: number; transform?: (doc: string) => string },
): string | null {
  if (html.length > (options.maxChars ?? MAX_UNTRUSTED_HTML_CHARS)) return null;
  const doc = withoutOutsideResources(html);
  return prependToHead(options.transform ? options.transform(doc) : doc, options.head);
}
