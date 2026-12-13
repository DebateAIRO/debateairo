import { createServer } from "node:http";
import next from "next";
import { createBrotliResponder } from "./built-files-brotli.mjs";
import { FALLBACK_CONTENT_SECURITY_POLICY } from "./content-security-policy.mjs";
import { acceptsUpgrade } from "./edge-upgrade.mjs";
import {
  assertBuildMatchesRelease,
  createReadinessResponder,
  installGracefulClose,
  noteUnusableApiBase,
  parseWebsiteReleaseKey,
  READINESS_API_TIMEOUT_MS,
  releaseHeaderFor
} from "./release-edge.mjs";
import {
  assertUiApiProofPolicy,
  hardenIncomingProxyHeaders,
  installUiApiProof,
  parseTrustedProxies,
  readEdgeSecret,
  readUiApiProof
} from "./trusted-client-ip.mjs";

function refuse(code) {
  const error = new TypeError(code);
  error.code = code;
  return error;
}

/**
 * A page answers in the language the visitor picked or, with no choice, in the one the browser prefers
 * (middleware.ts), so it says it varies with Accept-Language. Next replaces any Vary set before a page renders with its
 * own list, so the name is added as the headers go out. Only rendered pages and their navigation data (HTML and React
 * Server Component answers) get it here: /_next/static files and /api answers do not depend on the browser's language
 * and do not vary. A file in public/ keeps the Vary the middleware gave it.
 */
function varyPagesByLanguage(response) {
  const writeHead = response.writeHead;
  response.writeHead = function writeHeadVaryingByLanguage(...args) {
    if (/^text\/(?:html|x-component)\b/iu.test(String(this.getHeader("content-type") ?? ""))) {
      const vary = this.getHeader("vary");
      const names = (Array.isArray(vary) ? vary.join(",") : String(vary ?? "")).split(",")
        .map((name) => name.trim()).filter((name) => name !== "");
      if (!names.some((name) => name === "*" || name.toLowerCase() === "accept-language")) {
        this.setHeader("vary", [...names, "Accept-Language"].join(", "));
      }
    }
    return writeHead.apply(this, args);
  };
}

const development = process.argv.includes("--dev");
// This Node process is the ruled network edge. A reverse proxy in front of it
// is trusted only when named exactly (R2 / C2): DIALECTICAL_UI_TRUSTED_PROXIES
// lists the peers whose x-forwarded-for may name the client, and
// DIALECTICAL_UI_EDGE_SECRET_PATH (C2b) adds a shared secret those peers must
// present. With neither set every client is its socket address. Both are
// parsed before Next starts so a wrong value refuses to boot.
// DIALECTICAL_UI_API_PROOF_PATH (NV-03) is the UI-to-API proof, sent to the API
// with every forwarded address: read and checked here too, then installed once
// for the route code, never put in the environment.
const hostname = process.env.DIALECTICAL_UI_HOST?.trim() || "127.0.0.1";
const portText = process.env.PORT?.trim() || "3000";
const port = Number(portText);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw refuse("DIALECTICAL_UI_PORT_INVALID");
}
const trustedProxies = parseTrustedProxies(process.env.DIALECTICAL_UI_TRUSTED_PROXIES);
const edgeSecret = readEdgeSecret(process.env.DIALECTICAL_UI_EDGE_SECRET_PATH);
const uiApiProof = readUiApiProof(process.env.DIALECTICAL_UI_API_PROOF_PATH);
assertUiApiProofPolicy({ development, trustedProxies, edgeSecret, uiApiProof });
installUiApiProof(uiApiProof);
// NETOPIA spec 2026-10-05 §2.17.1: the card form's origin setting is removed; a start that still finds it names it
// once, never its value, and goes on.
for (const key of ["XMONEY_SDK_ORIGIN"]) {
  if (process.env[key] !== undefined) console.warn(JSON.stringify({ event: "ui.setting.retired", key }));
}
// NETOPIA's hosted logo: the shop id NETOPIA shows the merchant, 1 to 12 digits (lib/billing/paymentMarks.ts
// NETOPIA_LOGO_ID_FORM; this file can import only .mjs files, so the form is written out again). Any other value refuses
// to start, so a typo never ships a broken image address. The code is named, never the value.
const netopiaLogoId = process.env.NETOPIA_LOGO_ID;
if (netopiaLogoId !== undefined && !/^[0-9]{1,12}$/.test(netopiaLogoId)) throw refuse("NETOPIA_LOGO_ID_INVALID");
// Private copies of public debates (lib/v4/privateCopySwitch.ts): "true" or "false" when set, off when absent. Any other value refuses to
// start, so a typo never leaves the feature half on. The code is named, never the value.
const privateCopyOffered = process.env.PRIVATE_COPY_OFFERED;
if (privateCopyOffered !== undefined && privateCopyOffered !== "true" && privateCopyOffered !== "false") throw refuse("PRIVATE_COPY_OFFERED_INVALID");
// L3-F6: the API proxy route vouches for the stamped client address only when THIS
// front door is in front of it. A bare `next start` never sets the marker, so a
// client-supplied `x-debateai-client-ip` is dropped there instead of being forwarded.
process.env.DIALECTICAL_UI_EDGE = "server.mjs";
// Side-by-side spec §1 (plan C12): the release this website is, required outside --dev; a production start serves
// only a build stamped for the same release (`next build && node release-edge.mjs --stamp`), so a person is never
// served another release's pages (O1). Checked after the edge settings above so their refusals keep their codes.
const releaseKey = parseWebsiteReleaseKey(process.env.RELEASE_KEY, { development });
const distDir = process.env.NEXT_DIST_DIR || ".next";
if (!development) assertBuildMatchesRelease(distDir, releaseKey);
// Spec §6: /readyz stays BOOTING without a usable API base; outside --dev the boot names that cause (C12 review).
const apiBase = process.env.DIALECTICAL_API_BASE?.trim();
noteUnusableApiBase(apiBase, { development });
// Spec §6: SIGTERM turns /readyz to DRAINING as the server stops accepting; no new probe sees it (Caddy meets a refused
// connection, the same effect — release-edge.mjs installGracefulClose, final fix wave W5).
let draining = false;
const readiness = createReadinessResponder({
  apiBase,
  releaseKey,
  fetch: globalThis.fetch,
  uiApiProof,
  // NV-27: below Caddy's 3 s probe timeout, so a slow API answer is this website's 503, never a probe timeout.
  timeoutMs: READINESS_API_TIMEOUT_MS,
  draining: () => draining
});

// Phone loading (7 Dec 2026): a built script or style file goes out as its Brotli copy to a browser that accepts it
// (built-files-brotli.mjs). A development server's files change under one name and have no copies.
const useBrotliCopy = development ? null : createBrotliResponder(distDir);
const app = next({ dev: development, hostname, port });
await app.prepare();
const handle = app.getRequestHandler();
const upgrade = app.getUpgradeHandler();
const server = createServer((request, response) => {
  hardenIncomingProxyHeaders(request.headers, request.socket.remoteAddress, trustedProxies, edgeSecret);
  // L3-F3 C-2 (fail-closed): a policy exists before Next runs. The middleware
  // replaces it on every route it matches; anything it does not match —
  // static chunks, a skipped middleware — still carries this one.
  response.setHeader("content-security-policy", FALLBACK_CONTENT_SECURITY_POLICY);
  // Spec §7: every website answer names its release; a proxied /api answer carries only its API's own (the same key
  // when the pair is healthy, which /readyz checks), so a headerless API shows as missing (C12 review).
  const ownRelease = releaseHeaderFor(releaseKey, request.url);
  if (ownRelease !== null) response.setHeader("x-debateai-release", ownRelease);
  varyPagesByLanguage(response);
  // Spec §6: the health check Caddy polls (with or without the edge secret) is answered here, never by Next, and
  // the website's /readyz proves the UI-to-API proof with its API (NV-03).
  if (readiness(request, response)) return;
  if (useBrotliCopy !== null) useBrotliCopy(request, response);
  void handle(request, response).catch((error) => {
    console.error("[UI_REQUEST_FAILED]", error);
    if (!response.headersSent) response.statusCode = 500;
    response.end("INTERNAL_SERVER_ERROR");
  });
});
server.on("upgrade", (request, socket, head) => {
  hardenIncomingProxyHeaders(request.headers, request.socket.remoteAddress, trustedProxies, edgeSecret);
  // L3-F2: Next leaves an unmatched upgrade socket open forever; only what
  // the edge knows it serves (dev HMR) is delegated, everything else dies here.
  if (!acceptsUpgrade(development, request.url)) {
    socket.destroy();
    return;
  }
  void upgrade(request, socket, head).catch(() => socket.destroy());
});
// L3-F2: the pre-request phases are bounded explicitly (Node's defaults,
// stated). Deliberately no socket-inactivity timeout (server.timeout): the
// proxied run event stream is SSE without a heartbeat and would be severed
// mid-silence; orphaned upgrades are impossible after the gate above.
server.headersTimeout = 60_000;
server.requestTimeout = 300_000;
server.listen(port, hostname);
// Spec §6: a planned stop stops accepting at once, closes, and exits 0 within 20 s.
installGracefulClose({ server, process, onDrain: () => { draining = true; } });
