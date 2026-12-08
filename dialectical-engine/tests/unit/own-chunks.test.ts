import { describe, expect, it, vi } from "vitest";
import { giveRouteItsOwnChunks, groupNameOf, OwnChunksPlugin, type BuildEntry, type RouteManifest } from "../../apps/ui/own-chunks.mjs";

/**
 * Phone loading (7 Dec 2026). Next names, for each part a page draws in the browser, the scripts to fetch first, and
 * builds that list by merging the lists of every page file in the folders above the route. The home page sits above
 * every route, so every page told the phone to fetch the home page's scripts too (about 50 kB compressed). The build
 * step in apps/ui/own-chunks.mjs gives such a part the route's own scripts instead; these tests hold what it changes,
 * what it leaves alone and when it stops the build.
 */

const entry = (name: string, files: readonly string[], modules: readonly string[]): BuildEntry => ({
  name,
  chunkList: files.flatMap((file) => [file.replace(/\D/gu, "") || file, `static/chunks/${file}.js`]),
  moduleIds: new Set(modules)
});
const listOf = (...files: string[]) => files.flatMap((file) => [file.replace(/\D/gu, "") || file, `static/chunks/${file}.js`]);

// Shared: 100. Layout: 200. Home: 300, 301 (the crisis-line directory). Ask page: 400. Debate page: 500. Pricing: 600.
const LAYOUT = entry("app/layout", ["100", "200"], ["link", "menu", "footer"]);
const ERROR = entry("app/error", ["100", "210"], ["link", "errorCard"]);
const HOME = entry("app/page", ["100", "300", "301"], ["link", "menu", "footer", "hero"]);
const PRICING = entry("app/pricing/page", ["100", "600"], ["link", "menu", "ring"]);
const ASK = entry("app/debates/page", ["100", "400"], ["link", "menu", "questionBox"]);
const DEBATE = entry("app/debates/[id]/page", ["100", "500"], ["link", "menu", "map"]);
const ENTRIES = [LAYOUT, ERROR, HOME, PRICING, ASK, DEBATE];

/** What Next writes for a route: the lists of the merged entries, a later entry's list replacing an earlier one's. */
function mergedAsNextDoes(pageEntry: string, entries: readonly BuildEntry[]): RouteManifest {
  const folders = ["", ...groupNameOf(pageEntry).split("/").map((_, at, all) => all.slice(0, at + 1).join("/"))];
  const clientModules: RouteManifest["clientModules"] = {};
  for (const folder of folders) {
    for (const one of entries) {
      if (groupNameOf(one.name) !== folder) continue;
      for (const id of one.moduleIds) clientModules[`/src/${id}.tsx`] = { id, chunks: [...one.chunkList] };
    }
  }
  return { clientModules };
}

describe("the folder an entry's list is merged under (Next's rule)", () => {
  it.each([
    ["app/page", "app"],
    ["app/layout", "app"],
    ["app/pricing/page", "app/pricing"],
    ["app/debates/[id]/page", "app/debates/[id]"],
    ["app/(shop)/cart/page", "app/cart"],
    ["app/@modal/login/page", "app/login"],
    ["app/api/[...path]/route", "app/api"],
    ["app/docs/[[...slug]]/page", "app/docs"],
    ["app/feed/(.)photo/page", "app/feed/photo"]
  ])("%s → %s", (name, folder) => {
    expect(groupNameOf(name)).toBe(folder);
  });
});

describe("a page asks for its own scripts", () => {
  it("the fault this fixes: as Next writes it, the pricing page names the home page's scripts for the parts they share", () => {
    const manifest = mergedAsNextDoes("app/pricing/page", ENTRIES);
    expect(manifest.clientModules["/src/footer.tsx"]?.chunks).toEqual(HOME.chunkList);
  });

  it("a part the route shares with the home page gets the scripts of the route's own files, each once, in order", () => {
    const manifest = mergedAsNextDoes("app/pricing/page", ENTRIES);
    const given = giveRouteItsOwnChunks("app/pricing/page", manifest, ENTRIES);
    const own = listOf("100", "200", "210", "600");
    expect(manifest.clientModules["/src/footer.tsx"]?.chunks).toEqual(own);
    expect(manifest.clientModules["/src/errorCard.tsx"]?.chunks).toEqual(ERROR.chunkList);
    expect(manifest.clientModules["/src/ring.tsx"]?.chunks).toEqual(PRICING.chunkList);
    expect(given).toBe(1);
    for (const part of Object.values(manifest.clientModules)) {
      if (part.id === "hero") continue;
      expect(part.chunks.join(" ")).not.toMatch(/30[01]\.js/u);
    }
  });

  it("a part only another page draws keeps the list Next wrote: this route never asks for it", () => {
    const manifest = mergedAsNextDoes("app/pricing/page", ENTRIES);
    giveRouteItsOwnChunks("app/pricing/page", manifest, ENTRIES);
    expect(manifest.clientModules["/src/hero.tsx"]?.chunks).toEqual(HOME.chunkList);
  });

  it("the debate page loses the ask page's scripts and the home page's", () => {
    const manifest = mergedAsNextDoes("app/debates/[id]/page", ENTRIES);
    expect(manifest.clientModules["/src/footer.tsx"]?.chunks).toEqual(HOME.chunkList);
    expect(giveRouteItsOwnChunks("app/debates/[id]/page", manifest, ENTRIES)).toBeGreaterThan(0);
    expect(manifest.clientModules["/src/footer.tsx"]?.chunks).toEqual(listOf("100", "200", "210", "500"));
    expect(manifest.clientModules["/src/map.tsx"]?.chunks).toEqual(DEBATE.chunkList);
    expect(manifest.clientModules["/src/questionBox.tsx"]?.chunks).toEqual(ASK.chunkList);
  });

  it("the home page itself is left exactly as Next wrote it", () => {
    const manifest = mergedAsNextDoes("app/page", ENTRIES);
    const before = JSON.stringify(manifest);
    expect(giveRouteItsOwnChunks("app/page", manifest, ENTRIES)).toBe(0);
    expect(JSON.stringify(manifest)).toBe(before);
  });

  it("every part a route draws ends with a list that holds the part: one of the route's own files has it", () => {
    for (const page of [HOME, PRICING, ASK, DEBATE]) {
      const manifest = mergedAsNextDoes(page.name, ENTRIES);
      giveRouteItsOwnChunks(page.name, manifest, ENTRIES);
      const own = ENTRIES.filter((one) => one === LAYOUT || one === ERROR || one === page);
      for (const one of own) {
        for (const id of one.moduleIds) {
          const files = manifest.clientModules[`/src/${id}.tsx`]?.chunks.filter((_, at) => at % 2 === 1) ?? [];
          const holders = own.filter((candidate) => candidate.moduleIds.has(id));
          expect(holders.some((holder) => holder.chunkList.filter((_, at) => at % 2 === 1).every((file) => files.includes(file))), `${page.name}: ${id}`).toBe(true);
        }
      }
    }
  });

  it("a slot's page, drawn together with the route's page, counts as the route's own", () => {
    const slot = entry("app/@modal/pricing/page", ["100", "650"], ["link", "sheet"]);
    const entries = [...ENTRIES, slot];
    const manifest = mergedAsNextDoes("app/pricing/page", entries);
    giveRouteItsOwnChunks("app/pricing/page", manifest, entries);
    expect(manifest.clientModules["/src/sheet.tsx"]?.chunks).toEqual(slot.chunkList);
    expect(manifest.clientModules["/src/footer.tsx"]?.chunks).toEqual(listOf("100", "200", "210", "600", "650"));
  });

  it("refuses a route the build has no entry for", () => {
    expect(() => giveRouteItsOwnChunks("app/nowhere/page", { clientModules: {} }, ENTRIES)).toThrow("the build has no entry for app/nowhere/page");
  });
});

// ---- the build step itself, on a build made of the entries above ----

class RawSource {
  constructor(readonly text: string) {}
  source() { return this.text; }
}
const WEBPACK = { Compilation: { PROCESS_ASSETS_STAGE_REPORT: 5000 }, sources: { RawSource }, WebpackError: Error };
const manifestText = (route: string, manifest: unknown) =>
  `globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});globalThis.__RSC_MANIFEST[${JSON.stringify(route)}]=${JSON.stringify(manifest)}`;

function build(change: (assets: Map<string, RawSource>) => void = () => {}) {
  const chunkOf = new Map<string, { id: string; name: string; files: string[]; modules: string[] }>();
  const entrypoints = new Map<string, { chunks: unknown[]; getFiles(): string[] }>();
  const assets = new Map<string, RawSource>();
  for (const one of ENTRIES) {
    const chunks: { id: string; name: string; files: string[]; modules: string[] }[] = [];
    for (let at = 0; at < one.chunkList.length; at += 2) {
      const file = String(one.chunkList[at + 1]);
      if (!chunkOf.has(file)) chunkOf.set(file, { id: String(one.chunkList[at]), name: "", files: [file, `${file}.map`], modules: [] });
      const chunk = chunkOf.get(file)!;
      // A module sits in the last script of its entry, the shared script holds none: enough for the step's own reading.
      if (at === one.chunkList.length - 2) chunk.modules.push(...one.moduleIds);
      chunks.push(chunk);
      assets.set(file, new RawSource(""));
    }
    entrypoints.set(one.name, { chunks, getFiles: () => chunks.flatMap((chunk) => chunk.files) });
  }
  const main = { id: "1", name: "main-app", files: ["static/chunks/main-app.js"], modules: [] };
  entrypoints.set("main-app", { chunks: [main], getFiles: () => main.files });
  for (const page of [HOME, PRICING, ASK, DEBATE]) {
    const route = page.name.replace(/^app/u, "");
    assets.set(`server/app${route}_client-reference-manifest.js`, new RawSource(manifestText(route, mergedAsNextDoes(page.name, ENTRIES))));
  }
  assets.set("server/app/api/health/route_client-reference-manifest.js", new RawSource(manifestText("/api/health/route", { clientModules: {} })));
  change(assets);
  const compilation = {
    entrypoints,
    errors: [] as Error[],
    chunkGraph: {
      getChunkModulesIterable: (chunk: { modules: string[] }) => chunk.modules,
      getModuleId: (module: string) => module
    },
    getAssets: () => [...assets].map(([name, source]) => ({ name, source })),
    getAsset: (name: string) => (assets.has(name) ? { name, source: assets.get(name) } : undefined),
    updateAsset: (name: string, source: RawSource) => { assets.set(name, source); },
    hooks: { processAssets: { tap: vi.fn() } }
  };
  return { compilation, assets };
}
function read(assets: Map<string, RawSource>, route: string): RouteManifest {
  const text = assets.get(`server/app${route}_client-reference-manifest.js`)!.source();
  return JSON.parse(text.slice(text.indexOf('"]=') + 3)) as RouteManifest;
}

describe("the build step", () => {
  it("rewrites the lists of the pages that named another page's scripts, and no other file", () => {
    const { compilation, assets } = build();
    const before = new Map([...assets].map(([name, source]) => [name, source.source()]));
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      new OwnChunksPlugin(WEBPACK).rewrite(compilation, WEBPACK.sources);
      expect(JSON.parse(String(said.mock.calls.at(-1)?.[0]))).toEqual({ event: "ui.build.own-chunks", pages: 4, changed: 3, parts: 3 });
    } finally { said.mockRestore(); }
    expect(read(assets, "/pricing/page").clientModules["/src/footer.tsx"]?.chunks).toEqual(listOf("100", "200", "210", "600"));
    expect(read(assets, "/debates/[id]/page").clientModules["/src/footer.tsx"]?.chunks).toEqual(listOf("100", "200", "210", "500"));
    expect(read(assets, "/debates/[id]/page").clientModules["/src/menu.tsx"]?.chunks).toEqual(DEBATE.chunkList);
    const changed = [...assets].filter(([name, source]) => source.source() !== before.get(name)).map(([name]) => name).sort();
    expect(changed).toEqual([
      "server/app/debates/[id]/page_client-reference-manifest.js",
      "server/app/debates/page_client-reference-manifest.js",
      "server/app/pricing/page_client-reference-manifest.js"
    ]);
    expect(assets.get("server/app/pricing/page_client-reference-manifest.js")!.source().startsWith(
      'globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});globalThis.__RSC_MANIFEST["/pricing/page"]={'
    )).toBe(true);
  });

  it.each([
    ["a list that is not any entry's list (Next changed how it writes them)", (assets: Map<string, RawSource>) => {
      const manifest = mergedAsNextDoes("app/pricing/page", ENTRIES);
      manifest.clientModules["/src/ring.tsx"] = { id: "ring", chunks: ["600", "static/chunks/600.js"] };
      assets.set("server/app/pricing/page_client-reference-manifest.js", new RawSource(manifestText("/pricing/page", manifest)));
    }, "the script list of /src/ring.tsx is not any entry's list"],
    ["a list file in a form it does not know", (assets: Map<string, RawSource>) => {
      assets.set("server/app/pricing/page_client-reference-manifest.js", new RawSource("self.__RSC_MANIFEST={}"));
    }, "is not in the form this build step knows"],
    ["a part with no script list", (assets: Map<string, RawSource>) => {
      assets.set("server/app/pricing/page_client-reference-manifest.js", new RawSource(manifestText("/pricing/page", { clientModules: { "/src/ring.tsx": { id: "ring" } } })));
    }, "/src/ring.tsx has no script list"],
    ["a build with no page lists at all", (assets: Map<string, RawSource>) => {
      for (const name of [...assets.keys()]) if (name.endsWith("page_client-reference-manifest.js")) assets.delete(name);
    }, "the build wrote no page lists"]
  ])("refuses %s, and changes nothing", (_what, change, message) => {
    const { compilation, assets } = build(change);
    const before = new Map([...assets].map(([name, source]) => [name, source.source()]));
    expect(() => new OwnChunksPlugin(WEBPACK).rewrite(compilation, WEBPACK.sources)).toThrow(message);
    expect(new Map([...assets].map(([name, source]) => [name, source.source()]))).toEqual(before);
  });

  it("a refusal fails the build: it is put among the build's errors", () => {
    const { compilation } = build((assets) => {
      assets.set("server/app/pricing/page_client-reference-manifest.js", new RawSource("self.__RSC_MANIFEST={}"));
    });
    let run: () => void = () => { throw new Error("the step did not register"); };
    const tap = vi.fn((_options: { name: string; stage: number }, callback: () => void) => { run = callback; });
    const compiler = { hooks: { thisCompilation: { tap: (_name: string, callback: (made: unknown) => void) => callback({ ...compilation, errors: compilation.errors, hooks: { processAssets: { tap } } }) } } };
    new OwnChunksPlugin(WEBPACK).apply(compiler);
    expect(tap.mock.calls[0]?.[0]).toEqual({ name: "OwnChunksPlugin", stage: 5000 });
    run();
    expect(compilation.errors.map((failure) => failure.message)).toEqual([
      "OwnChunksPlugin: server/app/pricing/page_client-reference-manifest.js is not in the form this build step knows"
    ]);
  });
});

describe("where the build step runs", () => {
  it("in the browser build only: not in the server build, not in the development server", async () => {
    // @ts-expect-error -- next.config.mjs has no declaration file
    const config = (await import("../../apps/ui/next.config.mjs")).default as {
      webpack(config: { resolve: Record<string, unknown>; plugins: unknown[] }, options: { isServer: boolean; dev: boolean; webpack: unknown }): { plugins: unknown[] };
    };
    const pluginsFor = (isServer: boolean, dev: boolean) => config.webpack({ resolve: {}, plugins: [] }, { isServer, dev, webpack: WEBPACK }).plugins;
    // The step that writes Brotli copies (built-files-brotli.mjs) is registered after it.
    expect(pluginsFor(false, false).filter((plugin) => plugin instanceof OwnChunksPlugin)).toHaveLength(1);
    expect(pluginsFor(false, false)[0]).toBeInstanceOf(OwnChunksPlugin);
    expect(pluginsFor(true, false)).toEqual([]);
    expect(pluginsFor(false, true)).toEqual([]);
    expect(pluginsFor(true, true)).toEqual([]);
  });
});
