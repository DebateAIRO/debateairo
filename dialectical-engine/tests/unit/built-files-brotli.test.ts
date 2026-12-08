import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptsBrotli, brotliOf, BuiltFilesBrotliPlugin, createBrotliResponder } from "../../apps/ui/built-files-brotli.mjs";

/**
 * Phone loading (7 Dec 2026). A page's scripts and styles are most of what a phone downloads before the page answers
 * a tap. The build writes a Brotli copy beside each (about 15% smaller than the proxy's gzip), and the website's own
 * server sends the copy to a browser that accepts it (apps/ui/built-files-brotli.mjs). These tests hold which files
 * get a copy, who is sent one, and that a copy that is not its file is never sent.
 */

const SCRIPT = Buffer.from(`self.webpackChunk.push([[42],{1:function(){${"console.log('a debate');".repeat(200)}}}]);`);
const STYLE = Buffer.from(".card{color:#123}".repeat(200));

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A build folder with `files` under its `static` folder. */
function buildFolder(files: Readonly<Record<string, Buffer>>): string {
  const distDir = mkdtempSync(join(tmpdir(), "built-files-brotli-"));
  folders.push(distDir);
  for (const [path, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(distDir, "static", path)), { recursive: true });
    writeFileSync(join(distDir, "static", path), bytes);
  }
  return distDir;
}

const USUAL = {
  "chunks/42-abc.js": SCRIPT,
  "chunks/42-abc.js.br": brotliOf(SCRIPT),
  "chunks/app/debates/[id]/page-def.js": SCRIPT,
  "chunks/app/debates/[id]/page-def.js.br": brotliOf(SCRIPT),
  "css/site.css": STYLE,
  "css/site.css.br": brotliOf(STYLE)
};

/** `accept: null`: the browser sent no Accept-Encoding header. */
function exchange(url: string, { method = "GET", accept = "gzip, deflate, br, zstd" as string | null } = {}) {
  const headers = new Map<string, string>();
  const sent: { status?: number; headers?: Record<string, string> } = {};
  const request = { method, url, headers: accept === null ? {} : { "accept-encoding": accept } };
  const response = {
    statusCode: 200,
    setHeader(name: string, value: string | number | readonly string[]) {
      headers.set(name.toLowerCase(), String(value));
      return this;
    },
    getHeader: (name: string) => headers.get(name.toLowerCase()),
    removeHeader(name: string) {
      headers.delete(name.toLowerCase());
    },
    writeHead(status: number) {
      sent.status = status;
      sent.headers = Object.fromEntries(headers);
      return this;
    }
  };
  return { request, response, headers, sent };
}

describe("which browsers accept Brotli", () => {
  it.each([
    ["br", true],
    ["gzip, deflate, br, zstd", true],
    ["gzip, BR;q=0.8", true],
    ["br ; q=1", true],
    ["gzip, deflate", false],
    ["br;q=0, gzip", false],
    ["br;q=0.0", false],
    ["brotli", false],
    ["", false]
  ])("%j → %s", (header, accepted) => {
    expect(acceptsBrotli(header)).toBe(accepted);
  });

  it("a header that is missing or repeated is not read as accepting it", () => {
    expect(acceptsBrotli(undefined)).toBe(false);
    expect(acceptsBrotli(["br"])).toBe(false);
  });
});

describe("the build step", () => {
  class RawSource {
    constructor(private readonly bytes: Buffer) {}
    buffer() {
      return this.bytes;
    }
  }
  const WEBPACK = { Compilation: { PROCESS_ASSETS_STAGE_REPORT: 5000 }, sources: { RawSource } };

  function run(assets: Readonly<Record<string, Buffer>>) {
    const emitted = new Map<string, Buffer>();
    const taps: { name: string; stage: number }[] = [];
    const compilation = {
      getAssets: () => Object.entries(assets).map(([name, bytes]) => ({ name, source: new RawSource(bytes) })),
      emitAsset: (name: string, source: RawSource) => void emitted.set(name, source.buffer()),
      hooks: { processAssets: { tap: (options: { name: string; stage: number }, callback: () => void) => { taps.push(options); callback(); } } }
    };
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      new BuiltFilesBrotliPlugin(WEBPACK).apply({ hooks: { thisCompilation: { tap: (_name: string, callback: (made: unknown) => void) => callback(compilation) } } });
      return { emitted, taps, lines: log.mock.calls.map((call) => String(call[0])) };
    } finally {
      log.mockRestore();
    }
  }

  it("writes a copy beside each script and style file, and the copy is the file", () => {
    const { emitted, taps, lines } = run({
      "static/chunks/42-abc.js": SCRIPT,
      "static/chunks/app/debates/[id]/page-def.js": SCRIPT,
      "static/css/site.css": STYLE
    });
    expect(taps).toEqual([{ name: "BuiltFilesBrotliPlugin", stage: 5000 }]);
    expect([...emitted.keys()]).toEqual([
      "static/chunks/42-abc.js.br",
      "static/chunks/app/debates/[id]/page-def.js.br",
      "static/css/site.css.br"
    ]);
    expect(brotliDecompressSync(emitted.get("static/chunks/42-abc.js.br")!).equals(SCRIPT)).toBe(true);
    expect(brotliDecompressSync(emitted.get("static/css/site.css.br")!).equals(STYLE)).toBe(true);
    expect(emitted.get("static/chunks/42-abc.js.br")!.length).toBeLessThan(SCRIPT.length);
    const bytes = SCRIPT.length * 2 + STYLE.length;
    expect(JSON.parse(lines[0]!)).toMatchObject({ event: "ui.build.brotli", files: 3, bytes });
  });

  it("leaves alone what is not a built script or style file, what is tiny and what does not shrink", () => {
    const noise = Buffer.from(Array.from({ length: 4_096 }, (_, at) => (at * 7919 + (at >> 3) * 104729) % 251));
    const { emitted } = run({
      "static/media/inter.woff2": SCRIPT,
      "static/chunks/42-abc.js.map": SCRIPT,
      "static/chunks/main.hot-update.js": SCRIPT,
      "server/app/page.js": SCRIPT,
      "static/chunks/tiny.js": SCRIPT.subarray(0, 1_023),
      "static/chunks/noise.js": Buffer.from(brotliOf(noise))
    });
    expect([...emitted.keys()]).toEqual([]);
  });
});

describe("the server's part", () => {
  it("a browser that accepts Brotli is handed the copy, named with the file's own type", () => {
    const useBrotliCopy = createBrotliResponder(buildFolder(USUAL));
    expect(useBrotliCopy.files).toBe(3);
    const script = exchange("/_next/static/chunks/42-abc.js");
    expect(useBrotliCopy(script.request, script.response)).toBe(true);
    expect(script.request.url).toBe("/_next/static/chunks/42-abc.js.br");
    expect(Object.fromEntries(script.headers)).toEqual({
      "content-type": "application/javascript; charset=UTF-8",
      "content-encoding": "br"
    });
    const style = exchange("/_next/static/css/site.css?dpl=r46", { method: "HEAD", accept: "br" });
    expect(useBrotliCopy(style.request, style.response)).toBe(true);
    expect(style.request.url).toBe("/_next/static/css/site.css.br?dpl=r46");
    expect(style.headers.get("content-type")).toBe("text/css; charset=UTF-8");
  });

  it("knows a file by the address Next writes into its pages: a route's [id] folder arrives encoded", () => {
    const useBrotliCopy = createBrotliResponder(buildFolder(USUAL));
    const asked = exchange("/_next/static/chunks/app/debates/%5Bid%5D/page-def.js");
    expect(useBrotliCopy(asked.request, asked.response)).toBe(true);
    expect(asked.request.url).toBe("/_next/static/chunks/app/debates/%5Bid%5D/page-def.js.br");
  });

  it("a browser that does not accept it gets the file as before, and the answer says it depends on that", () => {
    const useBrotliCopy = createBrotliResponder(buildFolder(USUAL));
    for (const accept of ["gzip, deflate", "br;q=0, gzip", null]) {
      const asked = exchange("/_next/static/chunks/42-abc.js", { accept });
      expect(useBrotliCopy(asked.request, asked.response)).toBe(false);
      expect(asked.request.url).toBe("/_next/static/chunks/42-abc.js");
      expect([...asked.headers.keys()]).toEqual([]);
      asked.response.writeHead(200);
      expect(asked.sent).toEqual({ status: 200, headers: { vary: "Accept-Encoding" } });
    }
  });

  it("adds Accept-Encoding to Vary once, beside what is already there", () => {
    const useBrotliCopy = createBrotliResponder(buildFolder(USUAL));
    const fresh = exchange("/_next/static/chunks/42-abc.js");
    useBrotliCopy(fresh.request, fresh.response);
    fresh.response.setHeader("Vary", "RSC, Next-Router-State-Tree");
    fresh.response.writeHead(200);
    expect(fresh.sent.headers).toMatchObject({ vary: "RSC, Next-Router-State-Tree, Accept-Encoding", "content-encoding": "br" });
    const named = exchange("/_next/static/chunks/42-abc.js");
    useBrotliCopy(named.request, named.response);
    named.response.setHeader("Vary", "accept-encoding");
    named.response.writeHead(200);
    expect(named.sent.headers?.vary).toBe("accept-encoding");
  });

  it.each([200, 206, 304])("status %i keeps the encoding", (status) => {
    const useBrotliCopy = createBrotliResponder(buildFolder(USUAL));
    const asked = exchange("/_next/static/chunks/42-abc.js");
    useBrotliCopy(asked.request, asked.response);
    asked.response.writeHead(status);
    expect(asked.sent.headers).toMatchObject({ "content-encoding": "br", "content-type": "application/javascript; charset=UTF-8" });
  });

  it("an answer that is not the file (not found, refused) never says it is Brotli", () => {
    const useBrotliCopy = createBrotliResponder(buildFolder(USUAL));
    for (const status of [404, 405, 416, 500]) {
      const asked = exchange("/_next/static/chunks/42-abc.js");
      useBrotliCopy(asked.request, asked.response);
      asked.response.writeHead(status);
      expect(asked.sent).toEqual({ status, headers: { vary: "Accept-Encoding" } });
    }
    // The status set on the answer counts when none is passed; a type the error page set itself stays.
    const page = exchange("/_next/static/chunks/42-abc.js");
    useBrotliCopy(page.request, page.response);
    page.response.statusCode = 404;
    page.response.setHeader("content-type", "text/html; charset=utf-8");
    (page.response.writeHead as () => unknown)();
    expect(page.sent.headers).toEqual({ "content-type": "text/html; charset=utf-8", vary: "Accept-Encoding" });
  });

  it("touches nothing else: other addresses, other methods, the copy asked for by name", () => {
    const useBrotliCopy = createBrotliResponder(buildFolder(USUAL));
    const untouched = [
      exchange("/"),
      exchange("/pricing"),
      exchange("/_next/static/chunks/unknown.js"),
      exchange("/_next/static/chunks/42-abc.js.br"),
      exchange("/_next/static/chunks/../chunks/42-abc.js"),
      exchange("/_next/static/chunks/42-abc.js", { method: "POST" }),
      exchange("/api/v1/health")
    ];
    for (const asked of untouched) {
      const { url } = asked.request;
      const { writeHead } = asked.response;
      expect(useBrotliCopy(asked.request, asked.response)).toBe(false);
      expect(asked.request.url).toBe(url);
      expect(asked.response.writeHead).toBe(writeHead);
      expect([...asked.headers.keys()]).toEqual([]);
    }
  });

  it("a copy that is not its file is never sent, and the start says so once", () => {
    const log = vi.fn();
    const useBrotliCopy = createBrotliResponder(
      buildFolder({
        ...USUAL,
        "chunks/other.js": SCRIPT,
        "chunks/other.js.br": brotliOf(STYLE),
        "chunks/broken.js": SCRIPT,
        "chunks/broken.js.br": Buffer.from("not brotli at all"),
        "chunks/gone.js.br": brotliOf(SCRIPT),
        "media/inter.woff2": SCRIPT,
        "media/inter.woff2.br": brotliOf(SCRIPT)
      }),
      { log }
    );
    expect(useBrotliCopy.files).toBe(3);
    expect(log.mock.calls).toEqual([[JSON.stringify({ event: "ui.brotli.copy_differs", files: 2 })]]);
    for (const path of ["chunks/other.js", "chunks/broken.js", "chunks/gone.js", "media/inter.woff2"]) {
      const asked = exchange(`/_next/static/${path}`);
      expect(useBrotliCopy(asked.request, asked.response)).toBe(false);
      expect(asked.request.url).toBe(`/_next/static/${path}`);
    }
  });

  it("a build with no copies, or no build folder, changes nothing and says nothing", () => {
    const log = vi.fn();
    const plain = createBrotliResponder(buildFolder({ "chunks/42-abc.js": SCRIPT }), { log });
    const missing = createBrotliResponder(join(tmpdir(), "built-files-brotli-not-there"), { log });
    for (const useBrotliCopy of [plain, missing]) {
      expect(useBrotliCopy.files).toBe(0);
      const asked = exchange("/_next/static/chunks/42-abc.js");
      expect(useBrotliCopy(asked.request, asked.response)).toBe(false);
    }
    expect(log).not.toHaveBeenCalled();
  });
});

describe("where it is wired", () => {
  it("the build step runs in the browser build only: not in the server build, not in the development server", async () => {
    // @ts-expect-error -- next.config.mjs has no declaration file
    const config = (await import("../../apps/ui/next.config.mjs")).default as {
      webpack(config: { resolve: Record<string, unknown>; plugins: unknown[] }, options: { isServer: boolean; dev: boolean; webpack: unknown }): { plugins: unknown[] };
    };
    const pluginsFor = (isServer: boolean, dev: boolean) =>
      config.webpack({ resolve: {}, plugins: [] }, { isServer, dev, webpack: {} }).plugins.filter((plugin) => plugin instanceof BuiltFilesBrotliPlugin);
    expect(pluginsFor(false, false)).toHaveLength(1);
    expect(pluginsFor(true, false)).toEqual([]);
    expect(pluginsFor(false, true)).toEqual([]);
    expect(pluginsFor(true, true)).toEqual([]);
  });

  it("the copies are written after the page lists are settled (the step is registered last)", async () => {
    // @ts-expect-error -- next.config.mjs has no declaration file
    const config = (await import("../../apps/ui/next.config.mjs")).default as {
      webpack(config: { resolve: Record<string, unknown>; plugins: unknown[] }, options: { isServer: boolean; dev: boolean; webpack: unknown }): { plugins: unknown[] };
    };
    const { plugins } = config.webpack({ resolve: {}, plugins: [] }, { isServer: false, dev: false, webpack: {} });
    expect(plugins.at(-1)).toBeInstanceOf(BuiltFilesBrotliPlugin);
  });

  it("server.mjs reads the copies once, outside --dev, and hands a request over after the health answer and before Next", () => {
    const source = readFileSync(new URL("../../apps/ui/server.mjs", import.meta.url), "utf8");
    const at = (needle: string) => {
      const index = source.indexOf(needle);
      expect(index, needle).toBeGreaterThan(-1);
      return index;
    };
    expect(source).toContain("const useBrotliCopy = development ? null : createBrotliResponder(distDir);");
    expect(at("if (readiness(request, response)) return;")).toBeLessThan(at("if (useBrotliCopy !== null) useBrotliCopy(request, response);"));
    expect(at("if (useBrotliCopy !== null) useBrotliCopy(request, response);")).toBeLessThan(at("void handle(request, response)"));
  });
});
