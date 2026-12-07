// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Phone loading (7 Dec 2026). The self-harm check and its lists in 35 languages are one script of about 700 kB before
 * compression. It used to be among the first scripts of every page where a signed-in person can ask, so the page waited
 * for it before it answered a tap. Now the browser fetches it once the page has loaded (or at the first sign of writing,
 * or at a press, whichever comes first), through apps/ui/lib/crisisCheck.ts. A press never goes past the check: it waits
 * for the script (tests/render/crisis-late-check.test.tsx).
 *
 * This file checks the fetching itself, on the real file (named by path: every other test is handed a stand-in whose
 * check is there at once, vitest.config.ts).
 */
type Loader = typeof import("../../apps/ui/lib/crisisCheck.js");
type FetchPart = NonNullable<Parameters<Loader["loadCrisisCheck"]>[0]>;
type Part = Awaited<ReturnType<FetchPart>>;

/** What the fetched file holds: the contract's two functions, under the contract's names. */
const thePart = (): Part => ({
  detectCrisis: (text: string) => Object.freeze({ crisis: text.includes("crisis") }),
  warmCrisisCheck: () => true
}) as unknown as Part;

async function freshLoader(): Promise<Loader> {
  vi.resetModules();
  return import("../../apps/ui/lib/crisisCheck.js");
}

function readyState(state: DocumentReadyState): void {
  Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
}

afterEach(() => {
  vi.doUnmock("@/lib/crisisCheckPart");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "readyState");
});

describe("the fetching of the self-harm check's script", () => {
  it("holds no check until the script has arrived, and holds it from then on", async () => {
    let arrive: () => void = () => {};
    const arrived = new Promise<void>((done) => { arrive = done; });
    vi.doMock("@/lib/crisisCheckPart", async () => { await arrived; return thePart(); });
    const loader = await freshLoader();
    expect(loader.crisisCheckNow()).toBeNull();
    const asked = loader.loadCrisisCheck();
    await Promise.resolve();
    expect(loader.crisisCheckNow()).toBeNull();
    arrive();
    const check = await asked;
    expect(check.readsAsCrisis("a crisis")).toBe(true);
    expect(check.readsAsCrisis("a question")).toBe(false);
    expect(loader.crisisCheckNow()).toBe(check);
    // Asked again, it answers with the same check and fetches nothing.
    expect(await loader.loadCrisisCheck()).toBe(check);
  });

  it("fetches the script once, however many ask for it at the same time", async () => {
    let fetched = 0;
    vi.doMock("@/lib/crisisCheckPart", () => { fetched += 1; return thePart(); });
    const loader = await freshLoader();
    const [one, two, three] = await Promise.all([loader.loadCrisisCheck(), loader.loadCrisisCheck(), loader.loadCrisisCheck()]);
    expect(fetched).toBe(1);
    expect(two).toBe(one);
    expect(three).toBe(one);
  });

  it("a fetch that failed is tried again at the next ask, never remembered as an answer", async () => {
    const fetchPart = vi.fn<FetchPart>();
    fetchPart.mockRejectedValueOnce(new Error("offline"));
    fetchPart.mockResolvedValueOnce(thePart());
    const loader = await freshLoader();
    await expect(loader.loadCrisisCheck(fetchPart)).rejects.toThrow("offline");
    expect(loader.crisisCheckNow()).toBeNull();
    const check = await loader.loadCrisisCheck(fetchPart);
    expect(fetchPart).toHaveBeenCalledTimes(2);
    expect(loader.crisisCheckNow()).toBe(check);
  });
});

describe("the fetch that follows the page's own loading", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("does not start while the page is still loading, and starts once it has loaded", async () => {
    readyState("loading");
    const loader = await freshLoader();
    const fetchPart = vi.fn<FetchPart>(async () => thePart());
    loader.fetchCrisisCheckAfterLoad(fetchPart);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchPart).not.toHaveBeenCalled();
    readyState("complete");
    window.dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchPart).toHaveBeenCalledTimes(1);
    expect(loader.crisisCheckNow()).not.toBeNull();
  });

  it("starts by itself on a page that has already loaded, with no sign from the person", async () => {
    readyState("complete");
    const loader = await freshLoader();
    const fetchPart = vi.fn<FetchPart>(async () => thePart());
    loader.fetchCrisisCheckAfterLoad(fetchPart);
    expect(fetchPart).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchPart).toHaveBeenCalledTimes(1);
  });

  it("waits for the browser's idle time where the browser offers it", async () => {
    readyState("complete");
    const idle: Array<() => void> = [];
    vi.stubGlobal("requestIdleCallback", (run: () => void) => { idle.push(run); return idle.length; });
    vi.stubGlobal("cancelIdleCallback", () => undefined);
    const loader = await freshLoader();
    const fetchPart = vi.fn<FetchPart>(async () => thePart());
    loader.fetchCrisisCheckAfterLoad(fetchPart);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchPart).not.toHaveBeenCalled();
    expect(idle).toHaveLength(1);
    idle[0]!();
    expect(fetchPart).toHaveBeenCalledTimes(1);
  });

  it("does nothing once the page part that asked for it is gone", async () => {
    readyState("loading");
    const loader = await freshLoader();
    const fetchPart = vi.fn<FetchPart>(async () => thePart());
    const cancel = loader.fetchCrisisCheckAfterLoad(fetchPart);
    cancel();
    readyState("complete");
    window.dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchPart).not.toHaveBeenCalled();
  });

  it("a fetch that fails after the page loaded is left for the next press to try again", async () => {
    readyState("complete");
    const loader = await freshLoader();
    const fetchPart = vi.fn<FetchPart>().mockRejectedValue(new Error("offline"));
    loader.fetchCrisisCheckAfterLoad(fetchPart);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchPart).toHaveBeenCalledTimes(1);
    expect(loader.crisisCheckNow()).toBeNull();
  });
});

/*
 * The script stays out of a page's first scripts only while no file of the website names the check plainly: one plain
 * import anywhere and the bundler puts the lists back with the page. The check is named in one file alone, and that
 * file is reached only through the loader's `import()`.
 */
describe("no file of the website reads the self-harm check plainly", () => {
  const ROOT = resolve(import.meta.dirname, "../..");
  const UI = join(ROOT, "apps/ui");
  // An import or re-export statement (not a type's) that names one of the check's functions.
  const READS_THE_CHECK = /^(?:import|export)\s+(?!type\b)[^;]*?\b(?:detectCrisis|warmCrisisCheck|crisisCheckTexts|crisisCheckOverlong|compileCrisisPattern|normalizeForCrisisCheck|normalizeKeepingAccents)\b[^;]*?from\s*"[^"]+"/mu;

  function sources(dir: string, found: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".next") || entry.name === "messages") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) sources(path, found);
      else if (/\.(?:ts|tsx|mjs)$/u.test(entry.name)) found.push(path);
    }
    return found;
  }

  it("only apps/ui/lib/crisisCheckPart.ts reads the check's functions", () => {
    const reading = sources(UI).filter((path) => READS_THE_CHECK.test(readFileSync(path, "utf8"))).map((path) => relative(ROOT, path)).sort();
    expect(reading).toEqual(["apps/ui/lib/crisisCheckPart.ts"]);
  });

  it("the check's file is reached only through the loader's import()", () => {
    const part = readFileSync(join(UI, "lib/crisisCheckPart.ts"), "utf8");
    expect(part).toMatch(/export \{ detectCrisis, warmCrisisCheck \} from "@debateai\/contract";/u);
    const importing = sources(UI).filter((path) => /crisisCheckPart/u.test(readFileSync(path, "utf8"))
      && !path.endsWith("crisisCheckPart.ts")).map((path) => relative(ROOT, path));
    expect(importing).toEqual(["apps/ui/lib/crisisCheck.ts"]);
    const loader = readFileSync(join(UI, "lib/crisisCheck.ts"), "utf8");
    expect(loader).toMatch(/import\("@\/lib\/crisisCheckPart"\)/u);
    expect(loader).not.toMatch(/^import (?!type )[^;]*crisisCheckPart/mu);
  });

  it("the word that names the API's refusal does not bring the lists with it", () => {
    // CRISIS_SUPPORT_OFFERED is read by pages that only show the help screen: it lives in a file with no lists.
    const code = readFileSync(join(ROOT, "packages/contract/src/crisis-code.ts"), "utf8");
    expect(code).toMatch(/export const CRISIS_SUPPORT_OFFERED = "CRISIS_SUPPORT_OFFERED" as const;/u);
    expect(code).not.toMatch(/^import /mu);
    expect(readFileSync(join(ROOT, "packages/contract/src/crisis.ts"), "utf8")).toMatch(/from "\.\/crisis-code\.js"/u);
  });
});
