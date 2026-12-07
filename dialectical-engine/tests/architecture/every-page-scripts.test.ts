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
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const UI = resolve(import.meta.dirname, "../../apps/ui");
const CONTRACT = resolve(import.meta.dirname, "../../packages/contract/src");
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

type Read = Readonly<{ imports: readonly string[]; contractNames: readonly string[]; browser: boolean }>;

function read(file: string): Read {
  const source = readFileSync(file, "utf8");
  const imports: string[] = [];
  const contractNames: string[] = [];
  const statement = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^'"]*?)\s*(?:from\s*)?["']([^"']+)["']/gu;
  for (const found of source.matchAll(statement)) {
    if (found[2] !== undefined) continue;
    const names = (found[3] ?? "").trim();
    const typesOnly = /^\{[^}]*\}$/u.test(names)
      && names.slice(1, -1).split(",").every((name) => name.trim() === "" || name.trim().startsWith("type "));
    if (typesOnly) continue;
    if (found[1] === "export" && !found[0].includes("from")) continue;
    imports.push(found[4]!);
    if (found[4] === "@debateai/contract") {
      // The values a file reads from the contract: `{ A, type B, C as D }` gives A and C; `* as all` gives `*`.
      const listed = /^\{[^}]*\}$/u.test(names) ? names.slice(1, -1).split(",").map((name) => name.trim()) : ["*"];
      for (const name of listed) {
        if (name !== "" && !name.startsWith("type ")) contractNames.push(name.split(/\s+as\s+/u)[0]!);
      }
    }
  }
  return { imports, contractNames, browser: /^\s*["']use client["']/u.test(source) };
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

/** The values of the contract that the browser files reached from `entry` read, each with the files that read it. */
function contractValuesOf(reached: ReadonlyMap<string, readonly string[]>): ReadonlyMap<string, readonly string[]> {
  const values = new Map<string, string[]>();
  for (const file of reached.keys()) {
    for (const name of read(file).contractNames) values.set(name, [...(values.get(name) ?? []), relative(UI, file)]);
  }
  return values;
}

/** True when a file of the contract reads the schema library, itself or through a file it imports a value from. */
function readsSchemaLibrary(file: string, seen: Set<string> = new Set()): boolean {
  const path = join(CONTRACT, file);
  if (seen.has(path)) return false;
  seen.add(path);
  for (const named of read(path).imports) {
    if (named === "zod") return true;
    const next = named.startsWith(".") ? fileAt(resolve(dirname(path), named)) : null;
    if (next !== null && next.startsWith(CONTRACT) && readsSchemaLibrary(relative(CONTRACT, next), seen)) return true;
  }
  return false;
}

/*
 * The contract's values a page may read without the schema library coming with it, each with the file that holds it.
 * Every other value of the contract lives beside schemas: one such import in a file every page gets sends every page
 * the schemas of that file and the library that runs them (about 29 kB compressed for the library alone).
 */
const WITHOUT_SCHEMAS: Readonly<Record<string, string>> = {
  ContractHttpError: "http-error.ts",
  MADE_BY_NEWER_RELEASE: "http-error.ts",
  CALL_KINDS: "call-kinds.ts",
  harmHelplineFor: "harm-helpline.ts",
  askQuestionMaxBytes: "ask-question-size.ts",
  RUN_VISIBILITY_PUBLIC_STAGES: "run-visibility-stages.ts"
};

describe("the contract's values that come without the schema library", () => {
  it.each(Object.entries(WITHOUT_SCHEMAS))("%s lives in %s, which reads no schema library", (name, file) => {
    expect(readFileSync(join(CONTRACT, file), "utf8")).toMatch(new RegExp(`export (?:const|class|function) ${name}\\b`, "u"));
    expect(readsSchemaLibrary(file)).toBe(false);
  });

  it("the walk finds the schema library where it is", () => {
    expect(readsSchemaLibrary("call-counts.ts")).toBe(true);
    expect(readsSchemaLibrary("index.ts")).toBe(true);
  });

  it("the files they moved out of still export them", () => {
    expect(readFileSync(join(CONTRACT, "index.ts"), "utf8")).toMatch(/export \{ MADE_BY_NEWER_RELEASE \};/u);
    expect(readFileSync(join(CONTRACT, "call-counts.ts"), "utf8")).toMatch(/export \{ CALL_KINDS, type CallKind \};/u);
    expect(readFileSync(join(CONTRACT, "index.ts"), "utf8")).toMatch(/export \{ askQuestionMaxBytes \} from "\.\/ask-question-size\.js";/u);
    expect(readFileSync(join(CONTRACT, "index.ts"), "utf8")).toMatch(/export \{ RUN_VISIBILITY_PUBLIC_STAGES \};/u);
  });
});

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
    "components/ui/threads.mjs",
    // The API client's maker and every route's schemas arrive apart from the page (lib/contractClientLate.ts).
    "lib/contractClientPart.ts",
    // Signing out forgets the phone-completion draft (lib/phoneCompletionDraftClear.ts); it does not check one.
    "lib/phoneCompletionDraft.ts"
  ])("%s is not sent with every page", (file) => {
    expect(chainTo(file), `brought in by: ${chainTo(file)}`).toBe("");
  });

  it("the sign-in pages' English lines are not sent with every page", () => {
    const withEnglish = [...reached.keys()].filter((file) => /messages\/en\/auth\.json/u.test(readFileSync(file, "utf8")));
    expect(withEnglish.map((file) => relative(UI, file))).toEqual([]);
  });

  it("no file sent with every page reads a value of the contract that brings the schemas", () => {
    const values = contractValuesOf(reached);
    const allowed = ["ContractHttpError", "MADE_BY_NEWER_RELEASE"];
    const others = [...values].filter(([name]) => !allowed.includes(name)).map(([name, files]) => `${name} (${files.join(", ")})`);
    expect(others).toEqual([]);
    expect([...values.keys()].sort()).toEqual(allowed);
  });

  it("the client's maker is reached by the one late import, and by nothing else", () => {
    const late = readFileSync(join(UI, "lib/contractClientLate.ts"), "utf8");
    expect(late).toMatch(/import\("\.\/contractClientPart\.js"\)/u);
    const naming: string[] = [];
    const walk = (folder: string): void => {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        const path = join(folder, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.(?:tsx?|mjs)$/u.test(entry.name) && /contractClientPart/u.test(readFileSync(path, "utf8"))) naming.push(relative(UI, path));
      }
    };
    walk(UI);
    expect(naming, "only the late import names the maker's file").toEqual(["lib/contractClientLate.ts"]);
    expect(readFileSync(join(UI, "lib/phoneCompletionDraft.ts"), "utf8"))
      .toMatch(/export \{ PHONE_COMPLETION_DRAFT_KEY, clearPhoneCompletionDraft \};/u);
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


/*
 * The landing page (/) is the first page a phone opens. Signed out it calls nothing, so it gets no schema and no schema
 * library: the few values of the contract it reads are the ones that live in files without schemas.
 */
describe("what the landing page sends to the browser", () => {
  const reached = browserFilesOf("app/page.tsx");

  it("walks the landing page's browser parts (the walk itself works)", () => {
    expect(reached.size).toBeGreaterThan(60);
  });

  it("reads only the contract's values that come without the schema library", () => {
    const values = contractValuesOf(reached);
    const others = [...values].filter(([name]) => !(name in WITHOUT_SCHEMAS)).map(([name, files]) => `${name} (${files.join(", ")})`);
    expect(others).toEqual([]);
  });

  it("does not get the client's maker among its first scripts", () => {
    expect(reached.has(join(UI, "lib/contractClientPart.ts"))).toBe(false);
  });
});

/*
 * Sign-in and recovery check only an address. Sign-up also checks a phone number, with the phone-number rules of every
 * country (about 28 kB compressed). The two address shapes live in lib/emailShape.ts, so a page that checks only an
 * address does not get those rules.
 */
describe("what the sign-in and recovery pages send to the browser", () => {
  it.each(["app/login/page.tsx", "app/recover/page.tsx", "app/recover/help/page.tsx"])("%s does not get sign-up's phone-number check", (page) => {
    const reached = browserFilesOf(page);
    expect(reached.size).toBeGreaterThan(40);
    expect((reached.get(join(UI, "lib/authFormValidation.ts")) ?? []).join(" -> ")).toBe("");
    const phoneReaders = [...reached.keys()].filter((file) => /@debateai\/kernel\/manualPhone/u.test(readFileSync(file, "utf8")));
    expect(phoneReaders.map((file) => relative(UI, file))).toEqual([]);
  });

  it("sign-up's checks still export the two address shapes", () => {
    expect(readFileSync(join(UI, "lib/authFormValidation.ts"), "utf8")).toMatch(/export \{ emailShape, signInEmailShape \};/u);
  });
});


/*
 * A public debate's page is where a phone lands from a shared link, most often signed out. The contract's main file
 * (index.ts) holds every route's schemas and reads the staff-access rules: about 25 kB compressed that such a reader
 * never uses (a signed-in reader gets them with the API client, after the page). The page read two small values from
 * it, the question box's size and the public mark's stages; they live in files of their own now. This holds the page
 * to it: no value its browser files read is defined in the main file, or in a file that reads the main file.
 */
describe("what a public debate's page sends to the browser", () => {
  const reached = browserFilesOf("app/public/debate/[id]/page.tsx");
  const contractFiles = readdirSync(CONTRACT).filter((name) => name.endsWith(".ts"));
  /** The contract file that defines a value; null for a name the contract only passes on from another package. */
  const definedIn = (name: string): string | null => contractFiles.find((file) =>
    new RegExp(`export (?:const|class|function|async function) ${name}\\b`, "u").test(readFileSync(join(CONTRACT, file), "utf8"))) ?? null;
  /** True when a file of the contract reads the main file, itself or through a file it imports a value from. */
  const readsMainFile = (file: string, seen: Set<string> = new Set()): boolean => {
    if (file === "index.ts") return true;
    if (seen.has(file)) return false;
    seen.add(file);
    return read(join(CONTRACT, file)).imports.some((named) => {
      const next = named.startsWith(".") ? fileAt(resolve(CONTRACT, named)) : null;
      return next !== null && next.startsWith(CONTRACT) && readsMainFile(relative(CONTRACT, next), seen);
    });
  };

  it("walks the page's browser parts (the walk itself works)", () => {
    expect(reached.size).toBeGreaterThan(100);
    expect(contractValuesOf(reached).size).toBeGreaterThan(30);
    expect(definedIn("WEB_CONTRACT_LIMITS")).toBe("web.ts");
    expect(definedIn("RiskTierSchema")).toBe("index.ts");
    expect(readsMainFile("publication-review-snapshot.ts")).toBe(true);
    expect(readsMainFile("web.ts")).toBe(false);
  });

  it("reads no value that is defined in the contract's main file or in a file that reads it", () => {
    const fromMainFile = [...contractValuesOf(reached)]
      .filter(([name]) => { const file = definedIn(name); return file !== null && readsMainFile(file); })
      .map(([name, files]) => `${name} (${files.join(", ")})`);
    expect(fromMainFile).toEqual([]);
  });
});
