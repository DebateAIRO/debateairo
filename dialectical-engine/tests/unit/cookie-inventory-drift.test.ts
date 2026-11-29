import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { LEGAL_BROWSER_STORAGE, LEGAL_COOKIES } from "../../apps/ui/lib/legal/pages.js";

/**
 * SPEC-v2 S01-R17 — the storage inventory law: what the product WRITES equals what /cookies LISTS.
 *
 * WRITTEN is discovered from source text, never from a hand list, with the scanned-file rule and
 * the receiver rule of R17 (the same rules as `slices/S01/checks/r17-red-set.py`, which stays the
 * independent second implementation). LISTED is `LEGAL_COOKIES` ∪ `LEGAL_BROWSER_STORAGE`, the
 * data /cookies and the storage card render. A new cookie or storage key without a /cookies row,
 * or a row nothing writes, turns this suite red and names the item.
 */

const ROOTS = ["apps/ui", "apps/api/src", "packages"] as const;
const EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs", ".jsx"]);
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".next", "dist", "coverage"]);
const TEST_DIRECTORIES = new Set(["tests", "test", "__tests__", "fixtures"]);
// Any Next.js build folder (".next", or a dev server's NEXT_DIST_DIR such as ".next-redesign") is generated, not
// shipped source (as s1-1-depth-contract and tiers-s02-rosters skip it).
const skippedDirectory = (name: string): boolean => SKIPPED_DIRECTORIES.has(name) || name.startsWith(".next");
const TEST_NAME_PARTS = [".test.", ".spec.", "source-test"] as const;

/** R17's scanned-file rule, over a path relative to the repository root (`/`-separated). */
function isScannedPath(path: string): boolean {
  const parts = path.split("/");
  const name = parts.at(-1) ?? "";
  if (!EXTENSIONS.has(extname(name))) return false;
  if (parts.slice(0, -1).some((part) => skippedDirectory(part) || TEST_DIRECTORIES.has(part))) return false;
  return !TEST_NAME_PARTS.some((part) => name.includes(part));
}

function walk(root: string, directory: string, out: Map<string, string>): void {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!skippedDirectory(entry.name)) walk(root, path, out);
      continue;
    }
    if (!entry.isFile()) continue;
    const rel = relative(root, path).split(sep).join("/");
    if (isScannedPath(rel)) out.set(rel, readFileSync(path, "utf8"));
  }
}

/** Every scanned source file of the repository at `root`, keyed by its root-relative path. */
function scannedSources(root: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const dir of ROOTS) walk(root, join(root, dir), out);
  return out;
}

/** `const NAME = "value"` declarations across all sources; the first declaration of a name wins. */
function stringConstants(sources: ReadonlyMap<string, string>): Map<string, string> {
  const constants = new Map<string, string>();
  for (const text of sources.values()) {
    for (const match of text.matchAll(/(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*["'`]([^"'`$]+)["'`]/g)) {
      if (!constants.has(match[1]!)) constants.set(match[1]!, match[2]!);
    }
  }
  return constants;
}

type WrittenScan = { written: Set<string>; unresolved: string[] };

/**
 * WRITTEN, from source text: (1)-(3) cookie names in files that mention `set-cookie` or assign
 * `document.cookie` — `${CONST}=` builders, literal `"set-cookie", "name=` pairs, and the names
 * `lawfulSetCookie` compares against, read from that function's body only; (4) the key of every
 * `.setItem(` call, whatever its receiver. A key that resolves to no string is `unresolved`.
 * Constants resolve from `constantSources` (default: the scanned sources themselves).
 */
function scanWritten(sources: ReadonlyMap<string, string>, constantSources: ReadonlyMap<string, string> = sources): WrittenScan {
  const constants = stringConstants(constantSources);
  const resolve = (token: string): string | undefined => {
    const trimmed = token.trim();
    const literal = /^["'`]([^"'`$]+)["'`]$/.exec(trimmed);
    return literal ? literal[1] : constants.get(trimmed);
  };
  const written = new Set<string>();
  const unresolved: string[] = [];
  for (const [path, text] of sources) {
    if (/set-cookie/i.test(text) || /document\.cookie\s*=/.test(text)) {
      for (const match of text.matchAll(/\$\{([A-Z][A-Z0-9_]*)\}=/g)) {
        const value = constants.get(match[1]!);
        if (value) written.add(value);
      }
      for (const match of text.matchAll(/["']set-cookie["']\s*,\s*["'`]([A-Za-z0-9_.-]+)=/gi)) written.add(match[1]!);
      const body = /function lawfulSetCookie\b[\s\S]*?\n}\n/.exec(text)?.[0] ?? "";
      for (const match of body.matchAll(/name\s*[!=]==\s*([A-Z][A-Z0-9_]*)/g)) {
        const value = constants.get(match[1]!);
        if (value) written.add(value);
      }
      // Resolve this file's concrete local cookie names (including `${n}-csrf`).
      const local = new Map(constants);
      for (const match of text.matchAll(/\b([a-z][A-Za-z0-9_]*)\s*=\s*["'](__Host-[^"']+)["']/g)) local.set(match[1]!,match[2]!);
      for (const match of text.matchAll(/\b([a-z][A-Za-z0-9_]*)\s*=\s*`\$\{([a-z][A-Za-z0-9_]*)\}(-[A-Za-z0-9_-]+)`/g)) {
        const parent=local.get(match[2]!);if(parent)local.set(match[1]!,parent+match[3]!);
      }
      for (const match of text.matchAll(/\$\{([a-z][A-Za-z0-9_]*)\}=/g)) {
        const name=local.get(match[1]!);if(name)written.add(name);
      }
      // Only arguments of the actual bounded social-cookie producer count.
      if (/\bsocialCookie\s*=\s*\([^)]*\)\s*=>\s*`\$\{name\}=/s.test(text)) {
        for(const match of text.matchAll(/\bsocialCookie\(\s*([^,]+),/g)) {
          for(const token of match[1]!.matchAll(/\b[A-Z][A-Z0-9_]*\b/g)){const name=constants.get(token[0]);if(name)written.add(name);}
        }
      }
    }
    for (const match of text.matchAll(/([A-Za-z_][\w.]*(?:\(\))?\??)\.setItem\(\s*([^,)]+)/g)) {
      const value = resolve(match[2]!);
      if (value === undefined) {
        unresolved.push(`${path}:${text.slice(0, match.index).split("\n").length} ${match[2]!.trim()}`);
      } else {
        written.add(value);
      }
    }
  }
  return { written, unresolved };
}

const listed = new Set([...LEGAL_COOKIES, ...LEGAL_BROWSER_STORAGE].map(({ name }) => name));

describe("the storage inventory of record equals what the product writes (SPEC-v2 R17)", () => {
  const scan = scanWritten(scannedSources(process.cwd()));

  it("WRITTEN equals LISTED, both ways", () => {
    expect(scan.written.size).toBeGreaterThan(0);
    expect({
      writtenNotListed: [...scan.written].filter((name) => !listed.has(name)).sort(),
      listedNotWritten: [...listed].filter((name) => !scan.written.has(name)).sort()
    }).toEqual({ writtenNotListed: [], listedNotWritten: [] });
  });

  it("every write site's key resolves to a string", () => {
    expect(scan.unresolved).toEqual([]);
  });

  it("every cookie the API sets is one the UI's /api proxy passes to the browser", () => {
    // The browser reaches the API only through apps/ui/app/api/[...path]/route.ts; a cookie the API
    // writes that lawfulSetCookie does not name is stripped there and never reaches the browser.
    const sources = scannedSources(process.cwd());
    const constants = stringConstants(sources);
    const api = new Map([...sources].filter(([path]) => path.startsWith("apps/api/src/")));
    const apiWritten = [...scanWritten(api, sources).written];
    const route = sources.get("apps/ui/app/api/[...path]/route.ts") ?? "";
    const body = /function lawfulSetCookie\b[\s\S]*?\n}\n/.exec(route)?.[0] ?? "";
    const passed = new Set([...body.matchAll(/\b[A-Z][A-Z0-9_]*\b/g)].flatMap((token) => constants.get(token[0]) ?? []));
    expect(apiWritten.length).toBeGreaterThan(0);
    expect(apiWritten.filter((name) => !passed.has(name)).sort()).toEqual([]);
  });
  it("counts concrete MFA CSRF and both social flow producers without unrelated identifiers", () => {
    const sources=new Map([["apps/api/a.ts", 'const SOCIAL_FLOW_COOKIE="__Host-flow", UNUSED="__Host-unused"; const SOCIAL_APPLE_FLOW_COOKIE="__Host-apple";const n="__Host-mfa",csrfName=`${n}-csrf`;const socialCookie=(name:string,value:string)=>`${name}=${value}`;reply.header("set-cookie",[`${n}=v`,`${csrfName}=c`,socialCookie(provider===\'apple\'?SOCIAL_APPLE_FLOW_COOKIE:SOCIAL_FLOW_COOKIE,value)]);']]);
    expect([...scanWritten(sources).written].sort()).toEqual(["__Host-apple","__Host-flow","__Host-mfa","__Host-mfa-csrf"]);
    expect([...scanWritten(new Map([["apps/api/a.ts",'const SOCIAL_FLOW_COOKIE="__Host-flow";const socialCookie=(name:string)=>name;/* set-cookie */ socialCookie(SOCIAL_FLOW_COOKIE);']])).written]).toEqual([]);
  });

  it("the scan keeps the scanned-file rule of SPEC-v2 R17", () => {
    expect(isScannedPath("apps/ui/lib/sessionProxy.test.mjs")).toBe(false);
    expect(isScannedPath("apps/ui/components/support/conversation.ts")).toBe(true);
    expect(isScannedPath("apps/api/src/index.ts")).toBe(true);
    expect(isScannedPath("apps/ui/components/authRoutes.source-test.mjs")).toBe(false);
    expect(isScannedPath("packages/contract/src/index.spec.ts")).toBe(false);
    expect(isScannedPath("apps/ui/tests/helper.ts")).toBe(false);
    expect(isScannedPath("packages/support-kb/test/helper.ts")).toBe(false);
    expect(isScannedPath("apps/api/src/__tests__/helper.ts")).toBe(false);
    expect(isScannedPath("packages/support-kb/fixtures/cookie.ts")).toBe(false);
    expect(isScannedPath("apps/ui/node_modules/pkg/index.js")).toBe(false);
    expect(isScannedPath("apps/ui/.next/server/page.js")).toBe(false);
    expect(isScannedPath("apps/ui/.next-redesign/server/page.js")).toBe(false);
    expect(isScannedPath("packages/contract/dist/index.js")).toBe(false);
    expect(isScannedPath("apps/ui/coverage/serve/a.ts")).toBe(false);
    expect(isScannedPath("apps/ui/lib/consent.md")).toBe(false);
    for (const extension of [".ts", ".tsx", ".js", ".mjs", ".cjs", ".jsx"]) {
      expect(isScannedPath(`apps/ui/lib/writer${extension}`), extension).toBe(true);
    }
  });

  it("the receiver rule counts .setItem( on any receiver", () => {
    const sources = new Map([
      ["apps/ui/a.ts", 'const KEY = "k";\nexport function save(store: { setItem(k: string, v: string): void }, x: string) {\n  store.setItem(KEY, x);\n}\n'],
      ["apps/ui/b.ts", 'sessionStore()?.setItem("s", "1");\nwindow.localStorage.setItem(`l`, "1");\n'],
      ["apps/ui/c.ts", "store.setItem(runtimeKey, x);\n"]
    ]);
    const { written, unresolved } = scanWritten(sources);
    expect([...written].sort()).toEqual(["k", "l", "s"]);
    expect(unresolved).toEqual(["apps/ui/c.ts:1 runtimeKey"]);
  });

  it("the proxy rule reads only the body of lawfulSetCookie", () => {
    const route = [
      'const SESSION_COOKIE = "__Host-s";',
      'const SUPPORT_CASE_HEADER = "x-support-case-token";',
      "// forwards set-cookie headers",
      "function lawfulSetCookie(name: string) {",
      "  return name === SESSION_COOKIE;",
      "}",
      "export function other(name: string) {",
      "  return name === SUPPORT_CASE_HEADER;",
      "}",
      ""
    ].join("\n");
    expect([...scanWritten(new Map([["apps/ui/route.ts", route]])).written]).toEqual(["__Host-s"]);
  });
});

/**
 * The counts in the cookie notice and in the /cookies storage intro are prose, not data, so nothing
 * above keeps them true: the notice said "four cookies and four items" long after the inventory had
 * grown to 13 and 8. Every locale writes its counts as digits, and this reads them back against
 * `LEGAL_COOKIES` and `LEGAL_BROWSER_STORAGE`; a new row with no copy change turns this red.
 */
describe("the counts the copy states equal the inventory of record, in every locale", () => {
  const messagesDir = join(process.cwd(), "apps/ui/messages");
  const locales = readdirSync(messagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const catalog = (locale: string, file: string): Record<string, string> =>
    JSON.parse(readFileSync(join(messagesDir, locale, file), "utf8")) as Record<string, string>;
  const englishLegal = catalog("en", "legal.json");
  const kindOf = (kindKey: string) => englishLegal[kindKey];
  const local = LEGAL_BROWSER_STORAGE.filter(({ kindKey }) => kindOf(kindKey) === "Local storage").length;
  const session = LEGAL_BROWSER_STORAGE.filter(({ kindKey }) => kindOf(kindKey) === "Session storage").length;
  /** The whole numbers a sentence states, in the order it states them. */
  const numbersIn = (text: string) => (text.match(/\d+/g) ?? []).map(Number);

  it("sorts every browser-storage row into local or session storage", () => {
    expect(locales).toHaveLength(35);
    expect(local + session).toBe(LEGAL_BROWSER_STORAGE.length);
    expect(local).toBeGreaterThan(0);
    expect(session).toBeGreaterThan(0);
  });

  it.each(locales)("%s: the cookie notice states the cookie and storage counts", (locale) => {
    expect(numbersIn(catalog(locale, "consent.json")["consent.bar.body"]!).sort((a, b) => a - b)).toEqual(
      [LEGAL_COOKIES.length, LEGAL_BROWSER_STORAGE.length].sort((a, b) => a - b)
    );
  });

  it.each(locales)("%s: the /cookies storage intro states the storage, local and session counts", (locale) => {
    expect(numbersIn(catalog(locale, "legal.json")["legal.cookies.storageIntro"]!).sort((a, b) => a - b)).toEqual(
      [LEGAL_BROWSER_STORAGE.length, local, session].sort((a, b) => a - b)
    );
  });

  // The card states the total in its first fact (the design's CookieCard draws the lede's two sentences as two facts),
  // and its second fact states no number.
  it.each(locales)("%s: the What-we-store card states the total", (locale) => {
    expect(numbersIn(catalog(locale, "consent.json")["consent.preferences.factCount"]!)).toEqual([
      LEGAL_COOKIES.length + LEGAL_BROWSER_STORAGE.length
    ]);
    expect(numbersIn(catalog(locale, "consent.json")["consent.preferences.factNothing"]!)).toEqual([]);
  });
});
