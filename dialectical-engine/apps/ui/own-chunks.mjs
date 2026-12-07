/*
 * A page asks the browser for its own scripts only (phone loading, 7 Dec 2026).
 *
 * What was wrong. For every part a page draws in the browser, the server names the script files the browser must fetch
 * first. Next builds that list per route by merging the lists of every file in the route's folders, the page files of
 * the folders above it included (flight-manifest-plugin: `manifestsPerGroup`, `mergeManifest`). The home page
 * (app/page.tsx) sits in the folder above every route and is merged after the root layout, so for each part the two
 * share (a link, the account menu, the language switcher, the footer) the home page's list won: every page of the site
 * told the phone to fetch the home page's scripts as well, about 50 kB compressed, the crisis help-line directory among
 * them. The debate page got the ask page's (app/debates/page.tsx) the same way.
 *
 * What this does. After Next has written a route's list, each part whose list names a script of another page gets, in
 * its place, the scripts of the route's own files: its layouts, its page and the special files beside them (error,
 * not-found, loading). A part the route draws is always reached from one of those files, so that file's scripts hold
 * the part and everything the part reads; the union of them is therefore always enough. Every other list is left
 * exactly as Next wrote it.
 *
 * It refuses, and fails the build, when it cannot reproduce the lists Next wrote from the build's own data: after a
 * Next upgrade that changes them, the build stops here instead of shipping lists this file no longer understands.
 */

const NAME = "OwnChunksPlugin";
const MANIFEST_FILE = /_client-reference-manifest\.js$/u;
const MANIFEST_TEXT = /^(globalThis\.__RSC_MANIFEST=\(globalThis\.__RSC_MANIFEST\|\|\{\}\);globalThis\.__RSC_MANIFEST\[("(?:[^"\\]|\\.)*")\]=)([\s\S]+)$/u;
const PAGE_ENTRY = /\/page(\.[^/]+)?$/u;

/** Next's own rule (flight-manifest-plugin, `entryNameToGroupName`): the folder an entry's list is merged under. */
export function groupNameOf(entryName) {
  let groupName = entryName.slice(0, entryName.lastIndexOf("/"))
    .replace(/\/@[^/]+/gu, "")
    .replace(/\/\([^/]+\)(?=(\/|$))/gu, "")
    .replace(/\/\[?\[\.\.\.[^\]]*\]\]?/gu, "");
  groupName = groupName.replace(/^.+\/\(\.\.\.\)/gu, "app/").replace(/\/\(\.\)/gu, "/");
  while (/\/[^/]+\/\(\.\.\)/u.test(groupName)) groupName = groupName.replace(/\/[^/]+\/\(\.\.\)/gu, "/");
  return groupName;
}

/**
 * A page file that draws one address and nothing else: no slot (`@name`), no catch-all, no intercepting folder. Those
 * three can be drawn together with another page, so their scripts are never treated as another page's.
 */
function isPlainPage(entryName) {
  return PAGE_ENTRY.test(entryName) && !/\/@|\[\.\.\.|\(\.+\)/u.test(entryName);
}

/**
 * Gives the parts of one route its own scripts where Next named another page's.
 *
 * `pageEntry`: the route's entry name ("app/debates/[id]/page"). `manifest`: the route's merged list as Next wrote it;
 * it is changed in place. `entries`: every `app/...` entry of the build, each with its script list in Next's form
 * (`[chunk id, file, chunk id, file, ...]`) and the ids of the modules in those scripts.
 * Returns how many parts were given the route's own list.
 */
export function giveRouteItsOwnChunks(pageEntry, manifest, entries) {
  const folders = [""];
  for (const segment of groupNameOf(pageEntry).split("/")) folders.push(folders.at(-1) === "" ? segment : `${folders.at(-1)}/${segment}`);
  const merged = entries.filter((entry) => folders.includes(groupNameOf(entry.name)));
  const own = merged.filter((entry) => !(isPlainPage(entry.name) && entry.name.replace(PAGE_ENTRY, "/page") !== pageEntry));
  if (!own.some((entry) => entry.name.replace(PAGE_ENTRY, "/page") === pageEntry)) {
    throw new Error(`the build has no entry for ${pageEntry}`);
  }
  const ownList = [];
  const ownFiles = new Set();
  const ownModules = new Set();
  for (const entry of own) {
    for (let at = 0; at < entry.chunkList.length; at += 2) {
      const file = entry.chunkList[at + 1];
      if (ownFiles.has(file)) continue;
      ownFiles.add(file);
      ownList.push(entry.chunkList[at], file);
    }
    for (const id of entry.moduleIds) ownModules.add(id);
  }
  let given = 0;
  for (const part of Object.values(manifest.clientModules)) {
    const namesAnotherPage = part.chunks.some((value, at) => at % 2 === 1 && !ownFiles.has(value));
    if (!namesAnotherPage || !ownModules.has(String(part.id))) continue;
    part.chunks = ownList;
    given += 1;
  }
  return given;
}

/** Next's form of an entry's scripts (flight-manifest-plugin, `getAppPathRequiredChunks`). */
function chunkListOf(entrypoint, alwaysLoaded, systemEntries) {
  const list = [];
  for (const chunk of entrypoint.chunks) {
    if (systemEntries.has(chunk.name || "") || chunk.id == null) continue;
    for (const file of chunk.files) {
      if (!file.endsWith(".js") || file.endsWith(".hot-update.js") || alwaysLoaded.has(file)) continue;
      list.push(String(chunk.id), file.split("/").map((part) => encodeURIComponent(part)).join("/"));
    }
  }
  return list;
}

export class OwnChunksPlugin {
  /** `webpack`: the instance Next hands to the `webpack` function of next.config. */
  constructor(webpack) {
    this.webpack = webpack;
  }

  apply(compiler) {
    const { Compilation, sources, WebpackError } = this.webpack;
    compiler.hooks.thisCompilation.tap(NAME, (compilation) => {
      // Next writes the lists at the ANALYSE stage; REPORT comes after it.
      compilation.hooks.processAssets.tap({ name: NAME, stage: Compilation.PROCESS_ASSETS_STAGE_REPORT }, () => {
        try {
          this.rewrite(compilation, sources);
        } catch (failure) {
          compilation.errors.push(new WebpackError(`${NAME}: ${failure instanceof Error ? failure.message : String(failure)}`));
        }
      });
    });
  }

  rewrite(compilation, sources) {
    const systemEntries = new Set(["main", "react-refresh", "amp", "main-app"]);
    const alwaysLoaded = new Set();
    for (const file of compilation.entrypoints.get("main-app")?.getFiles() ?? []) alwaysLoaded.add(file.replace(/\\/gu, "/"));
    const entries = [];
    for (const [name, entrypoint] of compilation.entrypoints) {
      if (!/^app[\\/]/u.test(name)) continue;
      const moduleIds = new Set();
      for (const chunk of entrypoint.chunks) {
        for (const module of compilation.chunkGraph.getChunkModulesIterable(chunk)) {
          const id = compilation.chunkGraph.getModuleId(module);
          if (id !== null) moduleIds.add(String(id));
        }
      }
      entries.push({ name, chunkList: chunkListOf(entrypoint, alwaysLoaded, systemEntries), moduleIds });
    }
    const known = new Set(entries.map((entry) => JSON.stringify(entry.chunkList)));
    // Next also lists the parts of its own two entries, which every page loads before anything else.
    for (const name of ["main-app", "app-pages-internals"]) {
      const entrypoint = compilation.entrypoints.get(name);
      if (entrypoint !== undefined) known.add(JSON.stringify(chunkListOf(entrypoint, alwaysLoaded, systemEntries)));
    }
    const pages = [];
    for (const asset of compilation.getAssets()) {
      if (!MANIFEST_FILE.test(asset.name)) continue;
      const text = asset.source.source().toString();
      const found = MANIFEST_TEXT.exec(text);
      if (found === null) throw new Error(`${asset.name} is not in the form this build step knows`);
      const route = JSON.parse(found[2]);
      const manifest = JSON.parse(found[3]);
      if (typeof manifest.clientModules !== "object" || manifest.clientModules === null) throw new Error(`${asset.name} has no clientModules`);
      for (const [resource, part] of Object.entries(manifest.clientModules)) {
        if (!Array.isArray(part.chunks) || part.chunks.length % 2 !== 0) throw new Error(`${asset.name}: ${resource} has no script list`);
        // Every list Next wrote must be one this file would have written for some entry, byte for byte.
        if (!known.has(JSON.stringify(part.chunks))) throw new Error(`${asset.name}: the script list of ${resource} is not any entry's list`);
      }
      if (PAGE_ENTRY.test(route)) pages.push({ name: asset.name, head: found[1], route, manifest });
    }
    if (pages.length === 0) throw new Error("the build wrote no page lists");
    let given = 0;
    let changed = 0;
    for (const page of pages) {
      const entryName = `app${page.route}`;
      if (!entries.some((entry) => entry.name.replace(PAGE_ENTRY, "/page") === entryName)) continue; // an encoded name (`%5F`): left as Next wrote it
      const count = giveRouteItsOwnChunks(entryName, page.manifest, entries);
      if (count === 0) continue;
      for (const part of Object.values(page.manifest.clientModules)) {
        for (let at = 1; at < part.chunks.length; at += 2) {
          const file = decodeURIComponent(part.chunks[at]);
          if (compilation.getAsset(file) === undefined) throw new Error(`${page.name} names ${file}, which the build does not have`);
        }
      }
      compilation.updateAsset(page.name, new sources.RawSource(page.head + JSON.stringify(page.manifest)));
      given += count;
      changed += 1;
    }
    console.log(JSON.stringify({ event: "ui.build.own-chunks", pages: pages.length, changed, parts: given }));
  }
}
