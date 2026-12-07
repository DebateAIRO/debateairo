/*
 * What every page sends to the browser (phone loading, 7 Dec 2026).
 *
 * The root layout (apps/ui/app/layout.tsx) is on every page, so whatever its browser parts import is downloaded and read
 * by every phone before any page answers a tap: the landing page, the sign-in page, a public debate. A single small
 * import from a large file brings the whole file and everything that file imports. Three such imports were found and
 * undone; this test walks the layout's imports the way the build does and names the files that must stay out.
 *
 * The walk: from the layout, through server files to the first "use client" file, and from there through every import
 * that is not type-only. Files of other packages are not followed.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const UI = resolve(import.meta.dirname, "../../apps/ui");
const ENDINGS = ["", ".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"];

function fileAt(base: string): string | null {
  for (const ending of ENDINGS) {
    const path = base + ending;
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  return base.endsWith(".js") ? fileAt(base.slice(0, -3)) : null;
}

function fileOf(from: string, named: string): string | null {
  if (named.startsWith("@/")) return fileAt(join(UI, named.slice(2)));
  if (named.startsWith(".")) return fileAt(resolve(dirname(from), named));
  return null;
}

type Read = Readonly<{ imports: readonly string[]; browser: boolean }>;

function read(file: string): Read {
  const source = readFileSync(file, "utf8");
  const imports: string[] = [];
  const statement = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^'"]*?)\s*(?:from\s*)?["']([^"']+)["']/gu;
  for (const found of source.matchAll(statement)) {
    if (found[2] !== undefined) continue;
    const names = (found[3] ?? "").trim();
    const typesOnly = /^\{[^}]*\}$/u.test(names)
      && names.slice(1, -1).split(",").every((name) => name.trim() === "" || name.trim().startsWith("type "));
    if (typesOnly) continue;
    if (found[1] === "export" && !found[0].includes("from")) continue;
    imports.push(found[4]!);
  }
  return { imports, browser: /^\s*["']use client["']/u.test(source) };
}

/** Every file of the website the browser gets with `entry`, each with the chain of imports that brings it. */
function browserFilesOf(entry: string): ReadonlyMap<string, readonly string[]> {
  const reached = new Map<string, readonly string[]>();
  const seen = new Set<string>();
  const queue: Array<readonly [string, readonly string[], boolean]> = [[join(UI, entry), [], false]];
  while (queue.length > 0) {
    const [file, chain, inBrowser] = queue.shift()!;
    const key = `${file}|${inBrowser}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const { imports, browser } = read(file);
    const here = [...chain, relative(UI, file)];
    const forBrowser = inBrowser || browser;
    if (forBrowser && !reached.has(file)) reached.set(file, here);
    for (const named of imports) {
      const next = fileOf(file, named);
      if (next !== null && /\.(?:tsx?|mjs|js)$/u.test(next)) queue.push([next, here, forBrowser]);
    }
  }
  return reached;
}

describe("what every page sends to the browser", () => {
  const reached = browserFilesOf("app/layout.tsx");
  const chainTo = (file: string): string => (reached.get(join(UI, file)) ?? []).join(" -> ");

  it("walks the layout's browser parts (the walk itself works)", () => {
    expect(chainTo("components/TopBar.tsx")).toBe("app/layout.tsx -> components/TopBar.tsx");
    expect(reached.size).toBeGreaterThan(40);
  });

  it.each([
    // The top bar needs one address from the map shelf, not the shelf, its cards and the map's own reading code.
    "components/v4/V4MapShelf.tsx",
    "components/v4/V4TrustBar.tsx",
    "components/v4/V4Totals.tsx",
    "lib/v4/mapLooks.ts",
    // The top bar, the account menu and the quota pill need the API client, not the older debate screens' data functions.
    "lib/api.ts",
    "lib/v3/adapter.ts",
    "lib/v3/labels.ts",
    "lib/v3/requestFailure.ts",
    // The layout needs the sign-in pages' catalogue provider, not the sign-in screen, its threads and its English lines.
    "components/AuthShell.tsx",
    "components/ui/ThreadsCanvas.tsx",
    "components/ui/threads.mjs"
  ])("%s is not sent with every page", (file) => {
    expect(chainTo(file), `brought in by: ${chainTo(file)}`).toBe("");
  });

  it("the sign-in pages' English lines are not sent with every page", () => {
    const withEnglish = [...reached.keys()].filter((file) => /messages\/en\/auth\.json/u.test(readFileSync(file, "utf8")));
    expect(withEnglish.map((file) => relative(UI, file))).toEqual([]);
  });

  it("the older file still exports the client, for the files that need both", () => {
    expect(readFileSync(join(UI, "lib/api.ts"), "utf8")).toMatch(/export \* from "\.\/contractClient\.js";/u);
  });

  it("the provider and the address still come from where they always did", () => {
    const shell = readFileSync(join(UI, "components/AuthShell.tsx"), "utf8");
    expect(shell).toMatch(/export \{ AuthCatalogProvider \} from "@\/components\/AuthCatalogProvider"/u);
    const shelf = readFileSync(join(UI, "components/v4/V4MapShelf.tsx"), "utf8");
    expect(shelf).toMatch(/export \{ ALL_MAPS_PARAM, allMapsHref \} from "@\/lib\/v4\/allMaps"/u);
  });
});

/*
 * The ask page (/debates) before anything is started. The map of a debate is drawn there only once a person has pressed
 * Start; the dig panel never is; the older debate screens' data functions never are. They are fetched late or live in
 * files of their own, so the page a person types a question into does not wait for them.
 */
describe("what the ask page sends before a question is started", () => {
  const reached = browserFilesOf("app/debates/page.tsx");
  const chainTo = (file: string): string => (reached.get(join(UI, file)) ?? []).join(" -> ");

  it("walks the ask page's browser parts (the walk itself works)", () => {
    expect(chainTo("components/v4/V4AskClient.tsx")).toBe("app/debates/page.tsx -> components/v4/V4AskClient.tsx");
  });

  it.each([
    // The map before the first run read is drawn after Start, through components/v4/V4PendingMapLazy.tsx.
    "components/v4/V4PendingMap.tsx",
    "components/v4/V4MapTree.tsx",
    "components/v4/V4PathRewrite.tsx",
    // The ask page shows the money lines, not the dig panel they used to live beside.
    "components/v4/V4DigSuggest.tsx",
    "components/v4/V4DigPaths.tsx",
    // Starting a debate needs lib/askApi.ts, not the older debate screens' data functions.
    "lib/api.ts",
    "lib/v3/adapter.ts",
    "lib/v3/labels.ts"
  ])("%s is not among the ask page's first scripts", (file) => {
    expect(chainTo(file), `brought in by: ${chainTo(file)}`).toBe("");
  });

  it("the pending map is fetched by the one late import, and the old files still export what moved", () => {
    const late = readFileSync(join(UI, "components/v4/V4PendingMapLazy.tsx"), "utf8");
    expect(late).toMatch(/import\("@\/components\/v4\/V4PendingMap"\)/u);
    expect(readFileSync(join(UI, "components/v4/V4DigSuggest.tsx"), "utf8")).toMatch(/export \{ V4MoneyLines \} from "@\/components\/v4\/V4MoneyLines"/u);
    expect(readFileSync(join(UI, "lib/api.ts"), "utf8")).toMatch(/export \* from "\.\/askApi\.js";/u);
  });
});
