import { MAX_UNTRUSTED_HTML_CHARS, prepareUntrustedHtml, selfContainedPolicy } from "@/modules/render/untrusted-html";

export { MAX_UNTRUSTED_HTML_CHARS as MAX_HTML_ARTIFACT_CHARS };

/**
 * An HTML artifact (an app, a site, a dashboard, a prototype: ````artifact-html````) as the document Cendr serves,
 * through the one preparation of AI-written documents shared with Motion Design (`render/untrusted-html.ts`):
 * outside scripts, links, base addresses and refresh / policy tags removed; null beyond 120,000 characters.
 *
 * The frame gets its policy — sandboxed, no network — from its response (`artifactFramePolicy`, src/lib/csp.ts).
 * `download`: the file also carries the no-network policy in a meta tag, so it stays self-contained when opened from
 * a disk (a meta tag cannot carry the sandbox; a file opened from a disk has no access to our site anyway).
 */
export function htmlArtifactDocument(body: string, options: { download?: boolean } = {}): string | null {
  const head = ['<meta charset="utf-8">', ...(options.download ? [`<meta http-equiv="Content-Security-Policy" content="${selfContainedPolicy()}">`] : [])].join("");
  return prepareUntrustedHtml(body, { head });
}
