/*
 * The built script and style files, sent Brotli-compressed (phone loading, 7 Dec 2026).
 *
 * Why. A page's scripts and styles are most of what a phone downloads before the page answers a tap. The proxy in front
 * of this website compresses them with gzip as they pass. Brotli at its strongest setting makes the same files about 15%
 * smaller (40 to 80 kB less per page), and every phone browser accepts it; it is too slow to do while a request waits,
 * so it is done once, when the site is built.
 *
 * How.
 *  - The build (next.config.mjs, the browser build only) writes `<file>.br` beside each script and style file of
 *    `.next/static` that is worth it.
 *  - The website's own server (server.mjs), when a browser that accepts Brotli asks for such a file, hands Next the
 *    `.br` copy in its place and names the file's real type and its encoding. Next sends it as it sends any built file,
 *    so the answer keeps every header Next gives built files (keep for a year, the security headers). A proxy that
 *    compresses leaves an answer that names an encoding as it is.
 *  - At its start the server reads each `.br` copy back and compares it with the file it stands for, byte for byte; a
 *    copy that differs is never sent (the file goes out as before) and the start says so once.
 *
 * A browser that does not accept Brotli, a file with no copy, and a development server get exactly what they got before.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";

const NAME = "BuiltFilesBrotliPlugin";
/** A built script or style file of the browser build, by its name in the build (`static/chunks/1234-abcd.js`). */
const BUILT_FILE = /^static\/.+\.(js|css)$/u;
/** What Next names these files' types (its file sender's own table). */
const TYPES = Object.freeze({ js: "application/javascript; charset=UTF-8", css: "text/css; charset=UTF-8" });
/** Below this a file fits in one network packet either way. */
const SMALLEST_BYTES = 1_024;

/** `bytes`, Brotli-compressed at the strongest setting. */
export function brotliOf(bytes) {
  return brotliCompressSync(bytes, {
    params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length }
  });
}

/** The build step: a `.br` copy beside each built script and style file that it makes smaller. */
export class BuiltFilesBrotliPlugin {
  /** `webpack`: the instance Next hands to the `webpack` function of next.config. */
  constructor(webpack) {
    this.webpack = webpack;
  }

  apply(compiler) {
    const { Compilation, sources } = this.webpack;
    compiler.hooks.thisCompilation.tap(NAME, (compilation) => {
      // REPORT is the last stage: the files are minified and final.
      compilation.hooks.processAssets.tap({ name: NAME, stage: Compilation.PROCESS_ASSETS_STAGE_REPORT }, () => {
        let files = 0;
        let before = 0;
        let after = 0;
        for (const asset of compilation.getAssets()) {
          if (!BUILT_FILE.test(asset.name) || asset.name.endsWith(".hot-update.js")) continue;
          const bytes = Buffer.from(asset.source.buffer());
          if (bytes.length < SMALLEST_BYTES) continue;
          const compressed = brotliOf(bytes);
          if (compressed.length >= bytes.length) continue;
          compilation.emitAsset(`${asset.name}.br`, new sources.RawSource(compressed));
          files += 1;
          before += bytes.length;
          after += compressed.length;
        }
        console.log(JSON.stringify({ event: "ui.build.brotli", files, bytes: before, brotliBytes: after }));
      });
    });
  }
}

/** True when an Accept-Encoding header accepts Brotli (`br`, with no weight or a weight above 0). */
export function acceptsBrotli(header) {
  if (typeof header !== "string") return false;
  for (const part of header.split(",")) {
    const [name, ...settings] = part.split(";").map((piece) => piece.trim());
    if ((name ?? "").toLowerCase() !== "br") continue;
    const weight = settings.find((setting) => /^q=/iu.test(setting));
    return weight === undefined || Number(weight.slice(2)) > 0;
  }
  return false;
}

function filesUnder(folder, inside = "") {
  const found = [];
  for (const entry of readdirSync(join(folder, inside), { withFileTypes: true })) {
    const path = inside === "" ? entry.name : `${inside}/${entry.name}`;
    if (entry.isDirectory()) found.push(...filesUnder(folder, path));
    else if (entry.isFile()) found.push(path);
  }
  return found;
}

/**
 * The server's part. Reads the build folder once and returns the function server.mjs calls for each request before it
 * hands the request to Next: it returns true when it turned the request into one for the file's `.br` copy.
 *
 * `log` gets one line when a copy does not equal its file (it is then never sent).
 */
export function createBrotliResponder(distDir, { log = console.warn } = {}) {
  const root = join(distDir, "static");
  /** The address a browser asks for (as Next writes it into its pages) → the file's type. */
  const copies = new Map();
  let differing = 0;
  for (const path of existsSync(root) ? filesUnder(root) : []) {
    const found = /^(.+\.(js|css))\.br$/u.exec(path);
    if (found === null || !existsSync(join(root, found[1]))) continue;
    let same = false;
    try {
      same = brotliDecompressSync(readFileSync(join(root, path))).equals(readFileSync(join(root, found[1])));
    } catch {
      same = false;
    }
    if (!same) {
      differing += 1;
      continue;
    }
    copies.set(`/_next/static/${found[1].split("/").map((part) => encodeURIComponent(part)).join("/")}`, TYPES[found[2]]);
  }
  if (differing > 0) log(JSON.stringify({ event: "ui.brotli.copy_differs", files: differing }));

  function useBrotliCopy(request, response) {
    if (request.method !== "GET" && request.method !== "HEAD") return false;
    const address = typeof request.url === "string" ? request.url : "";
    const queryAt = address.indexOf("?");
    const path = queryAt === -1 ? address : address.slice(0, queryAt);
    const type = copies.get(path);
    if (type === undefined) return false;
    const compressed = acceptsBrotli(request.headers["accept-encoding"]);
    if (compressed) {
      request.url = `${path}.br${queryAt === -1 ? "" : address.slice(queryAt)}`;
      // Next's file sender keeps a type that is already set; without this the copy would go out as an unknown file.
      response.setHeader("content-type", type);
      response.setHeader("content-encoding", "br");
    }
    const writeHead = response.writeHead;
    response.writeHead = function writeHeadOfBuiltFile(...args) {
      // The answer differs by what the browser accepts, whichever copy went out.
      const vary = this.getHeader("vary");
      const names = (Array.isArray(vary) ? vary.join(",") : String(vary ?? "")).split(",")
        .map((name) => name.trim()).filter((name) => name !== "");
      if (!names.some((name) => name === "*" || name.toLowerCase() === "accept-encoding")) {
        this.setHeader("vary", [...names, "Accept-Encoding"].join(", "));
      }
      // Anything but the file itself (a 404 page, a 405) is not Brotli: it must not say so.
      const status = typeof args[0] === "number" ? args[0] : this.statusCode;
      if (compressed && status !== 200 && status !== 206 && status !== 304) {
        this.removeHeader("content-encoding");
        if (this.getHeader("content-type") === type) this.removeHeader("content-type");
      }
      return writeHead.apply(this, args);
    };
    return compressed;
  }
  useBrotliCopy.files = copies.size;
  return useBrotliCopy;
}
