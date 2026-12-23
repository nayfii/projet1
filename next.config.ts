import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

// Content Security Policy: sent by the proxy with a nonce made for each response (src/lib/csp.ts,
// src/proxy.ts), so that no inline script runs unless our server wrote it.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=(self)" },
];

const nextConfig: NextConfig = {
  // Almost every screen is per-user and permission-filtered, so pages render at request time
  // (the previous caching model) rather than with Cache Components. See docs/ARCHITECTURE.md §11.
  poweredByHeader: false,
  // pdfkit reads its font files from its own folder at run time: it must not be bundled. pptxgenjs (PowerPoint
  // exports, CHAT_PARITY 16.4) requires Node's fs and https for images at run time: loaded as is, on the server only.
  // exceljs loads unzipper, whose S3 reader (never used here) names a package that is not installed: loaded as is too.
  serverExternalPackages: ["pdfkit", "pptxgenjs", "exceljs"],
  // The Library became "Applis" (CLAUDE.md §11): old links keep working.
  async redirects() {
    return [
      { source: "/library", destination: "/apps", permanent: true },
      { source: "/library/:id", destination: "/apps/:id", permanent: true },
      // Scale became Studio (2026-11-11): its documents are in Knowledge, its projects on the Roadmap.
      { source: "/scale/strategy/:id", destination: "/studio/knowledge/:id", permanent: true },
      { source: "/scale/strategy", destination: "/studio/knowledge", permanent: true },
      { source: "/scale/:section(roadmap|projects)/:rest*", destination: "/studio/roadmap", permanent: true },
      { source: "/scale/:rest*", destination: "/studio", permanent: true },
    ];
  },
  // The Motion Design preview's open-source files, copied by scripts/copy-vendor.mjs (read at run time).
  outputFileTracingIncludes: { "/api/render/vendor/[name]": ["./.vendor/**"] },
  // The Tailwind loader's output was served from Turbopack's file-system cache after globals.css changed
  // (stale design tokens in dev and in production builds, seen at Step 11). Correctness first: no FS cache.
  experimental: {
    turbopackFileSystemCacheForBuild: false,
    turbopackFileSystemCacheForDev: false,
    // Going back to a page seen less than 30 s ago is instant (the browser keeps it); any change made in
    // the app (server actions) refreshes it, and conversations update in real time.
    staleTimes: { dynamic: 30 },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The frame of an HTML artifact is shown inside our own pages (its own policy: frame-ancestors 'self', sandboxed,
      // no network — src/lib/csp.ts `artifactFramePolicy`). This route only; DENY everywhere else.
      { source: "/api/messages/:id/artifacts/:index/frame", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }] },
    ];
  },
};

export default withNextIntl(nextConfig);
