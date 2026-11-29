import { describe, expect, it, vi } from "vitest";
import { artifactFramePolicy, contentSecurityPolicy, createNonce } from "@/lib/csp";
import { compositionCsp, prepareComposition } from "@/modules/render/composition";
import { selfContainedPolicy } from "@/modules/render/untrusted-html";

/**
 * Mission 06: the Content Security Policy without 'unsafe-inline' for scripts (docs/SECURITY.md §1). The
 * proxy sends it with a fresh nonce per response; the Motion Design preview, whose frame inherits the
 * page's policy, puts the same nonce on its own scripts.
 */

const directive = (policy: string, name: string) => policy.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

describe("the site's policy", () => {
  it("runs only scripts with this response's nonce (and what they load); no inline script otherwise", () => {
    const nonce = createNonce();
    const scripts = directive(contentSecurityPolicy(nonce), "script-src");
    expect(scripts).toBe(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
    expect(scripts).not.toContain("unsafe-inline");
    expect(scripts).not.toContain("unsafe-eval");
    // Development needs eval for React's tools, never production.
    expect(directive(contentSecurityPolicy(nonce, { dev: true }), "script-src")).toContain("'unsafe-eval'");
  });

  it("gives each response its own unguessable nonce", () => {
    const nonces = new Set(Array.from({ length: 50 }, createNonce));
    expect(nonces.size).toBe(50);
    for (const n of nonces) expect(n).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });

  it("keeps the rest: our site and our Supabase project only, no frames of us elsewhere", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    const policy = contentSecurityPolicy("n0nce-test");
    expect(directive(policy, "connect-src")).toBe("connect-src 'self' https://abc.supabase.co wss://abc.supabase.co");
    expect(directive(policy, "img-src")).toBe("img-src 'self' data: blob: https://abc.supabase.co");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("base-uri 'self'");
    // Styles: inline styles are still needed by components.
    expect(directive(policy, "style-src")).toBe("style-src 'self' 'unsafe-inline'");
    vi.unstubAllEnvs();
  });
});

describe("the frame of an HTML artifact: its own policy (CHAT_PARITY 16.1)", () => {
  const frame = artifactFramePolicy();

  it("is sandboxed with scripts only: an opaque origin even when its address is opened on its own", () => {
    expect(frame.split("; ").filter((d) => d.startsWith("sandbox"))).toEqual(["sandbox allow-scripts"]);
    for (const token of ["allow-same-origin", "allow-popups", "allow-top-navigation", "allow-forms", "allow-downloads", "allow-modals"]) expect(frame).not.toContain(token);
  });

  it("lets its own code run, but nothing leave: no request, no outside resource, no form, no base", () => {
    expect(directive(frame, "default-src")).toBe("default-src 'none'");
    expect(directive(frame, "connect-src")).toBe("connect-src 'none'");
    expect(directive(frame, "script-src")).toBe("script-src 'unsafe-inline'");
    expect(directive(frame, "img-src")).toBe("img-src data: blob:");
    expect(directive(frame, "font-src")).toBe("font-src data:");
    expect(directive(frame, "form-action")).toBe("form-action 'none'");
    expect(directive(frame, "base-uri")).toBe("base-uri 'none'");
    // No host at all, not even our own site (only who may frame it).
    expect(frame).not.toMatch(/https?:|wss?:|\s\*/);
    expect(frame.replace("frame-ancestors 'self'", "")).not.toContain("'self'");
    expect(frame).not.toContain("unsafe-eval");
    expect(frame).not.toContain("wasm-unsafe-eval");
    // The same core as the Motion Design preview's: one definition of "nothing leaves".
    expect(frame.startsWith(selfContainedPolicy())).toBe(true);
    expect(compositionCsp("preview")).toBe(selfContainedPolicy());
  });

  it("is shown only inside our own pages; the page's policy is unchanged (no frame of us elsewhere)", () => {
    expect(directive(frame, "frame-ancestors")).toBe("frame-ancestors 'self'");
    const page = contentSecurityPolicy("n0nce-test");
    expect(page).toContain("frame-ancestors 'none'");
    expect(directive(page, "script-src")).toBe("script-src 'self' 'nonce-n0nce-test' 'strict-dynamic'");
    expect(page).not.toContain("sandbox");
    expect(page).not.toContain("wasm-unsafe-eval");
  });
});

describe("the Motion Design preview under the page's policy", () => {
  const html = '<html><head><title>x</title></head><body><div id="root"></div><script>var label = "<b>";</script><script nonce="guess">tl()</script></body></html>';
  const options = { mode: "preview" as const, gsap: "/* gsap */", runtime: "/* runtime */", fontCss: "", assetUrl: () => null };

  it("puts the page's nonce on every script of the frame, before any nonce the composition wrote", () => {
    const prepared = prepareComposition(html, { ...options, nonce: "QUJDREVGR0hJSktMTU5PUA==" });
    const scripts = prepared.match(/<script\b[^>]*>/g) ?? [];
    expect(scripts).toHaveLength(4);
    for (const tag of scripts) expect(tag.startsWith('<script nonce="QUJDREVGR0hJSktMTU5PUA=="')).toBe(true);
  });

  it("ignores a nonce that is not one, and the worker never gets one", () => {
    expect(prepareComposition(html, { ...options, nonce: '"><script>alert(1)</script>' })).not.toContain("alert(1)</script>\"");
    expect(prepareComposition(html, { ...options, nonce: '"><b>' })).not.toMatch(/nonce="[^"]*"><b>/);
    expect(prepareComposition(html, { mode: "render", fontCss: "", assetUrl: () => null, nonce: "QUJDREVGR0hJSktMTU5PUA==" } as never)).not.toContain('nonce="QUJD');
  });
});
