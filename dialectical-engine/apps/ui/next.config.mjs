import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { BuiltFilesBrotliPlugin } from "./built-files-brotli.mjs";
import { API_CONTENT_SECURITY_POLICY } from "./content-security-policy.mjs";
import { OwnChunksPlugin } from "./own-chunks.mjs";
import { readGitHead, resolveBuildReleaseCode } from "./release-edge.mjs";

// Side-by-side spec §7 (plan C12): the release code this build is, the same one `release-edge.mjs --stamp` writes
// beside it, inlined for the browser's comparison with x-debateai-release. Git is read only when neither RELEASE_KEY nor
// DEBATEAI_SOURCE_REVISION names the release (C12 review).
const gitHead = () => readGitHead(dirname(fileURLToPath(import.meta.url)));

/**
 * A built script, style or font file has its content's hash in its name, so the same name is always the same bytes: a
 * browser keeps it and a second page costs no download. The site-wide "no-store" below would otherwise reach these
 * files too and every page would fetch all of them again. Only a build says this: a development server's files change
 * under one name. A name the build does not have still answers 404 with Next's own never-keep header.
 */
const builtFilesAreKept = () => ({
  source: "/_next/static/:path*",
  headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }]
});

/**
 * Security headers that do not vary per request. The document CSP is NOT
 * here: apps/ui/middleware.ts sets a per-request nonce policy and server.mjs
 * pre-sets the fail-closed fallback (F-08, L3-F3). Proxied /api responses get
 * the static API policy because the proxy's response allowlist drops the
 * upstream's own header. COOP same-origin (NV-05): a cross-origin opener keeps
 * no handle on any app document, whatever edge is in front.
 */
/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@debateai/contract", "@debateai/kernel", "@debateai/legal-manifest"],
  // EU AI Act Art. 50(2): lib/report/pdfAiMark.ts marks the report PDFs by wrapping pdfkit's metadata step. Next keeps
  // @react-pdf/renderer external by default; pdfkit must be too, so both load Node's one copy of it, not a bundled second.
  serverExternalPackages: ["pdfkit"],
  distDir: process.env.NEXT_DIST_DIR || ".next",
  env: { NEXT_PUBLIC_DEBATEAI_RELEASE_CODE: resolveBuildReleaseCode(process.env, gitHead) },
  // L3-F9: no framework fingerprint on responses.
  poweredByHeader: false,
  // L3-F4: the UI never uses next/image. With the optimizer off, /_next/image
  // is a 404 and sharp leaves the runtime path.
  images: { unoptimized: true },
  typescript: {
    ignoreBuildErrors: false,
    tsconfigPath: process.env.NEXT_TSCONFIG_PATH || "tsconfig.json"
  },
  // 6 Dec 2026: the person's own debates moved from /v4 to /debates (a debate's page from /v4/debate/<id> to
  // /debates/<id>). The old addresses stay alive for good, with their query: mailed report links and bookmarks carry them.
  async redirects() {
    return [
      { source: "/v4", destination: "/debates", permanent: true },
      { source: "/v4/debate/:path*", destination: "/debates/:path*", permanent: true },
      // The older debate page and its PDF are closed: a saved link opens the same debate's page, or its report's page, which asks a
      // signed-out person to sign in and comes back, and has the report's PDF (a bare PDF address would answer them one line of text).
      // Not permanent while the older page's code is in the tree: a browser keeps a permanent redirect, so whoever followed one could not
      // open that page again if it came back.
      { source: "/debate/:id", destination: "/debates/:id", permanent: false },
      { source: "/debate/:id/report", destination: "/debates/:id/report", permanent: false }
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
          { key: "Cache-Control", value: "no-store" }
        ]
      },
      {
        source: "/api/:path*",
        headers: [{ key: "Content-Security-Policy", value: API_CONTENT_SECURITY_POLICY }]
      },
      ...(process.env.NODE_ENV === "production" ? [builtFilesAreKept()] : [])
    ];
  },
  webpack(config, { isServer, dev, webpack }) {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
      ".cjs": [".cts", ".cjs"]
    };
    // A built page asks the browser for its own scripts, not the home page's as well (own-chunks.mjs). The browser
    // build writes those lists; a development server keeps Next's own.
    if (!isServer && !dev) config.plugins.push(new OwnChunksPlugin(webpack));
    // The same build writes a Brotli copy beside each script and style file; server.mjs sends it to a browser that
    // accepts it (built-files-brotli.mjs).
    if (!isServer && !dev) config.plugins.push(new BuiltFilesBrotliPlugin(webpack));
    return config;
  }
};

export default nextConfig;
