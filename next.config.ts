import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Pin the workspace root to this project. Without this, Turbopack walks up
  // looking for a lockfile and finds a stray one in the parent folder (which
  // also contains unrelated sibling projects), making it treat that parent
  // directory as the root — watching/resolving far more than needed and
  // slowing down dev. See node_modules/next/dist/docs/.../turbopack.md.
  turbopack: {
    root: __dirname,
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "firebasestorage.googleapis.com",
      },
    ],
  },
  // Vercel's build machine (2 cores, 8 GB) ran out of memory in `next build`'s type-check step on 16/12/2026 (SIGKILL after 5.7 minutes;
  // the same check takes under a minute on a laptop). Inside Vercel's build only, that check is skipped. Types are still checked on every
  // push and pull request by the CI job "typecheck" (`npx tsc --noEmit`, tests included), and by `npm run build` anywhere else
  // (the CI "build" job, a laptop). Remove this once the project builds on a larger machine (Vercel Enhanced Builds).
  typescript: {
    ignoreBuildErrors: process.env.VERCEL === "1",
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
    turbopackGc: true,
    // Vercel's build machine (2 cores, 8 GB) was killed (SIGKILL, out of memory) while compiling on 18/12/2026, at commit 2ed0b02, once
    // the exam-fee module and its neighbours landed. Source maps are the largest optional thing Turbopack keeps in memory for a build
    // this size, and nothing in production reads them; eviction 'full' drops compiled state after every snapshot instead of waiting
    // for memory pressure. Remove both once the project builds on a larger machine (Vercel Enhanced Builds).
    turbopackSourceMaps: false,
    turbopackInputSourceMaps: false,
    turbopackMemoryEviction: "full",
    // Turbopack's persistent build cache (on by default) keeps and snapshots its task graph during the build; on 21/12/2026 the Vercel
    // build was killed (SIGKILL, out of memory) about 3 minutes into compiling at commit fbc0c2f, even with the settings above. Inside
    // Vercel's build only, it is turned off: compiled output is the same, the build just does not reuse an earlier build's cache.
    // Remove this once the project builds on a larger machine (Vercel Enhanced Builds).
    turbopackFileSystemCacheForBuild: process.env.VERCEL !== "1",
  },
  // Baseline response headers. A full Content-Security-Policy is trialled report-only below: the app
  // loads map tiles, fonts, Firebase and face-model assets from several hosts. The rest are safe to enforce today.
  // College Admin's own URL space. Its pages ARE the Principal's (and the R&D office's), so they are served
  // from the same code under /college-admin/... instead of being copied. The page gate (src/proxy.ts) lets
  // only a College Admin login in; the API behind every page guards itself as it always has.
  async rewrites() {
    return [
      { source: "/college-admin/r-and-d", destination: "/r-and-d" },
      { source: "/college-admin/r-and-d/:path*", destination: "/r-and-d/:path*" },
      { source: "/college-admin/:path*", destination: "/principal/:path*" },
    ];
  },
  async headers() {
    return [
      // The service worker (public/sw.js) must always be checked for a newer copy.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
      // Face models for attendance check-in (6.7 MB, change only when the library is upgraded): kept by the
      // browser for 30 days instead of being re-checked on every check-in.
      { source: "/models/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=2592000, stale-while-revalidate=86400" }] },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          // Report-only trial of a fuller policy: violations show in the browser console but nothing
          // is blocked. Tighten script-src/connect-src from what it reports, then enforce.
          {
            key: "Content-Security-Policy-Report-Only",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https:",
              "style-src 'self' 'unsafe-inline' https:",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data: https:",
              "connect-src 'self' https: wss:",
              "worker-src 'self' blob:",
              "frame-src 'self' https://*.firebaseapp.com",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "frame-ancestors 'self'",
            ].join("; "),
          },
          // Attendance needs the camera and location; nothing else needs any device access.
          { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=(), payment=(), usb=()" },
          { key: "Strict-Transport-Security", value: "max-age=15552000" },
        ],
      },
    ];
  },
  serverExternalPackages: ["puppeteer", "puppeteer-core", "@sparticuz/chromium", "firebase-admin"],
  // Ships @sparticuz/chromium's compressed Chromium binary into the serverless function
  // bundle for the PDF route - Vercel's file tracer doesn't always pick up native/binary
  // assets on its own. See src/lib/pdf/renderPdf.ts for how it's used.
  outputFileTracingIncludes: {
    "/api/pdf/generate": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
};

export default nextConfig;
