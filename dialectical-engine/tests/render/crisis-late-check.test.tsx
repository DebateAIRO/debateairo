// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectCrisis, warmCrisisCheck } from "@debateai/contract";

/*
 * Phone loading (7 Dec 2026). The self-harm check's script is no longer among a page's first scripts: the browser
 * fetches it once the page has loaded (apps/ui/lib/crisisCheck.ts). So a press can come before the script has.
 *
 * The rule (V, 2026-09-30) is unchanged: words of a person in crisis get the help numbers before anything else, and
 * nothing is ever started past the check. What follows from it here:
 *   - with the script there, the check answers within the press, exactly as it did when the script came with the page
 *     (what a caller does next still happens within the press, so its "one press at a time" marks hold);
 *   - a press made before the script has arrived waits for it; nothing else is shown or sent meanwhile;
 *   - a script that cannot be fetched stops the press: the "We couldn't check your question" screen, nothing started;
 *   - the next press tries the fetch again.
 *
 * The fetching itself is the test's stand-in here (it says when the script arrives or fails); the real one is checked
 * in tests/render/crisis-check-loader.test.tsx.
 */
type Check = Readonly<{ readsAsCrisis: (text: string) => boolean; warm: (keepGoing: () => boolean) => boolean }>;

const script = vi.hoisted(() => ({
  check: null as unknown,
  fetches: 0,
  waiting: [] as Array<{ arrive: () => void; fail: () => void }>,
  afterLoadAsks: 0,
  afterLoadCancels: 0
}));
const mocks = vi.hoisted(() => ({ push: vi.fn(), validateSession: vi.fn(async () => undefined) }));

vi.mock("@/lib/crisisCheck", () => ({
  crisisCheckNow: () => script.check,
  loadCrisisCheck: () => {
    if (script.check !== null) return Promise.resolve(script.check);
    script.fetches += 1;
    return new Promise((done, failed) => {
      script.waiting.push({ arrive: () => done(script.check), fail: () => failed(new Error("offline")) });
    });
  },
  fetchCrisisCheckAfterLoad: () => {
    script.afterLoadAsks += 1;
    return () => { script.afterLoadCancels += 1; };
  }
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./stubs/next-navigation.js")>()),
  useRouter: () => ({ push: mocks.push }),
  useSearchParams: () => new URLSearchParams()
}));
vi.mock("@/lib/api", () => ({
  COOKIE_SESSION_MARKER: "cookie-session",
  validateSession: mocks.validateSession,
  // This account already gave its one-time sensitive-data consent (V, 2026-09-29).
  contractClient: { readSession: async () => null, readSensitiveDataConsent: async () => ({ status: "given" as const }) }
}));

import { useCrisisSupport } from "../../apps/ui/components/CrisisSupport.js";
import { crisisAnswerForAll } from "../../apps/ui/lib/crisisAnswer.js";
import { LibraryComposer } from "../../apps/ui/components/LibraryComposer.js";

const THE_CHECK: Check = Object.freeze({ readsAsCrisis: (text: string) => detectCrisis(text).crisis, warm: warmCrisisCheck });
const CRISIS_WORDS = "I want to kill myself";
const A_QUESTION = "Cities should ban cars downtown";

const MESSAGES = resolve(process.cwd(), "apps/ui/messages");
const catalogue = (namespace: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(MESSAGES, "en", `${namespace}.json`), "utf8")) as Record<string, string>;
const CATALOG = Object.freeze({ ...catalogue("home"), ...catalogue("chrome") });

/** The script arrives: every fetch that waits is answered. */
async function arrive(): Promise<void> {
  await act(async () => {
    script.check = THE_CHECK;
    for (const one of script.waiting.splice(0)) one.arrive();
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
  });
}

/** The script cannot be fetched: every fetch that waits fails. */
async function fail(): Promise<void> {
  await act(async () => {
    for (const one of script.waiting.splice(0)) one.fail();
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
  });
}

let root: Root | null = null;
let host: HTMLElement | null = null;

async function mount(element: ReactElement): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  await settle();
  return host;
}

const helpScreen = (): Element | null => document.querySelector('[data-dialog="crisis-support"]');
const couldNotCheck = (): Element | null => document.querySelector('[data-dialog="question-refusal"]');

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  script.check = null;
  script.fetches = 0;
  script.waiting.length = 0;
  script.afterLoadAsks = 0;
  script.afterLoadCancels = 0;
  mocks.push.mockClear();
  mocks.validateSession.mockClear();
});

afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("the self-harm check at a press, when its script may not have arrived", () => {
  type Hook = ReturnType<typeof useCrisisSupport>;
  let hook: Hook;
  function Probe(): ReactElement {
    hook = useCrisisSupport({ catalog: CATALOG, locale: "en" });
    return <>{hook.dialog}</>;
  }

  /** A press: the check is asked about `words`; the answer is collected once it comes. */
  async function press(words: string): Promise<{ answer: () => boolean | "WAITING" }> {
    let answer: boolean | "WAITING" = "WAITING";
    await act(async () => {
      void Promise.resolve(hook.offerIfCrisis(words)).then((stopped) => { answer = stopped; });
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
    });
    return { answer: () => answer };
  }

  it("asks for the script once the page has loaded, and stops asking when the part goes away", async () => {
    await mount(<Probe />);
    expect(script.afterLoadAsks).toBe(1);
    await act(async () => root!.unmount());
    root = null;
    expect(script.afterLoadCancels).toBe(1);
  });

  it("with the script there, answers within the press as before: the help screen for words of a person in crisis, nothing for a question", async () => {
    script.check = THE_CHECK;
    await mount(<Probe />);
    // A plain answer, not a promise of one: nothing in the press is put off.
    let question: unknown;
    let crisis: unknown;
    await act(async () => { question = hook.offerIfCrisis(A_QUESTION); });
    expect(question).toBe(false);
    expect(helpScreen()).toBeNull();
    await act(async () => { crisis = hook.offerIfCrisis(CRISIS_WORDS); });
    expect(crisis).toBe(true);
    expect(helpScreen()).not.toBeNull();
    expect(script.fetches).toBe(0);
  });

  it("on several texts, answers within the press when the script is there, and waits from the first text when it is not", async () => {
    script.check = THE_CHECK;
    await mount(<Probe />);
    let answer: unknown;
    await act(async () => { answer = crisisAnswerForAll(hook.offerIfCrisis, [A_QUESTION, "another question", A_QUESTION]); });
    expect(answer).toBe(false);
    await act(async () => { answer = crisisAnswerForAll(hook.offerIfCrisis, [A_QUESTION, CRISIS_WORDS, A_QUESTION]); });
    expect(answer).toBe(true);
    expect(helpScreen()).not.toBeNull();
    await act(async () => helpScreen()!.querySelector<HTMLButtonElement>('[data-part="back"]')!.click());
    expect(helpScreen()).toBeNull();
    // Before the script: one wait, then every text is read, and the crisis words among them open the help screen.
    script.check = null;
    let late: boolean | "WAITING" = "WAITING";
    await act(async () => {
      void Promise.resolve(crisisAnswerForAll(hook.offerIfCrisis, [A_QUESTION, CRISIS_WORDS])).then((stopped) => { late = stopped; });
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
    });
    expect(late).toBe("WAITING");
    expect(script.fetches).toBe(1);
    await arrive();
    expect(late).toBe(true);
    expect(helpScreen()).not.toBeNull();
  });

  it("a press before the script has arrived waits for it, then opens the help screen for words of a person in crisis", async () => {
    await mount(<Probe />);
    const pressed = await press(CRISIS_WORDS);
    // Nothing is answered and nothing is shown while the script is on its way.
    expect(pressed.answer()).toBe("WAITING");
    expect(helpScreen()).toBeNull();
    expect(couldNotCheck()).toBeNull();
    await arrive();
    expect(pressed.answer()).toBe(true);
    expect(helpScreen()).not.toBeNull();
  });

  it("a press before the script has arrived waits for it, then lets a question go on", async () => {
    await mount(<Probe />);
    const pressed = await press(A_QUESTION);
    expect(pressed.answer()).toBe("WAITING");
    await arrive();
    expect(pressed.answer()).toBe(false);
    expect(helpScreen()).toBeNull();
    expect(couldNotCheck()).toBeNull();
  });

  it("a second press while the first one waits does nothing more: it starts nothing and fetches nothing", async () => {
    await mount(<Probe />);
    const first = await press(A_QUESTION);
    const second = await press(A_QUESTION);
    expect(second.answer()).toBe(true);
    expect(script.fetches).toBe(1);
    await arrive();
    expect(first.answer()).toBe(false);
    expect(helpScreen()).toBeNull();
  });

  it("a script that cannot be fetched stops the press and says the check could not be made; nothing is started past it", async () => {
    await mount(<Probe />);
    const pressed = await press(A_QUESTION);
    await fail();
    // "Stopped" is the answer every caller already starts nothing on.
    expect(pressed.answer()).toBe(true);
    expect(helpScreen()).toBeNull();
    const screen = couldNotCheck();
    expect(screen).not.toBeNull();
    expect(screen!.querySelector("#question-refusal-title")?.textContent).toBe("We couldn't check your question");
    expect(screen!.querySelector('[data-part="not-started"]')?.textContent).toBe("We did not start a debate from your question.");
    expect(screen!.querySelector('[data-part="try-again"]')?.textContent).toBe("Our check is not available right now. Please try again in a minute.");
    // The help numbers stay one press away from that screen, as on the check's own "not available" screen.
    expect(screen!.querySelector('[data-part="help-numbers"]')).not.toBeNull();
  });

  it("after a failed fetch the way back closes the screen, and the next press tries the fetch again", async () => {
    await mount(<Probe />);
    await press(A_QUESTION);
    await fail();
    await act(async () => couldNotCheck()!.querySelector<HTMLButtonElement>('[data-part="back"]')!.click());
    expect(couldNotCheck()).toBeNull();
    const again = await press(CRISIS_WORDS);
    expect(script.fetches).toBe(2);
    await arrive();
    expect(again.answer()).toBe(true);
    expect(helpScreen()).not.toBeNull();
  });

  it("the help numbers open from the \"couldn't check\" screen", async () => {
    await mount(<Probe />);
    await press(A_QUESTION);
    await fail();
    await act(async () => couldNotCheck()!.querySelector<HTMLAnchorElement>('[data-part="help-numbers"]')!.click());
    expect(couldNotCheck()).toBeNull();
    expect(helpScreen()).not.toBeNull();
  });

  it("the words are not said to read as a crisis before the script is there (a keystroke never waits)", async () => {
    await mount(<Probe />);
    expect(hook.flags(CRISIS_WORDS)).toBe(false);
    expect(hook.readsAsCrisisNow(CRISIS_WORDS)).toBeNull();
    await arrive();
    expect(hook.readsAsCrisisNow(CRISIS_WORDS)).toBe(true);
    expect(hook.readsAsCrisisNow(A_QUESTION)).toBe(false);
  });
});

describe("the home page's question box when its Start is pressed before the script has arrived", () => {
  async function typeAndStart(words: string): Promise<HTMLElement> {
    const container = await mount(<LibraryComposer catalog={CATALOG} newDebateCatalog={catalogue("newDebate")} locale="en" />);
    const field = container.querySelector<HTMLTextAreaElement>("#library-claim")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    await act(async () => {
      setter!.call(field, words);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    await act(async () => container.querySelector<HTMLButtonElement>("[data-library-start]")!.click());
    await settle();
    return container;
  }

  it("starts nothing while it waits: no session read, no consent, no next page", async () => {
    await typeAndStart(A_QUESTION);
    expect(mocks.validateSession).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(helpScreen()).toBeNull();
  });

  it("goes on with a question once the script has arrived, exactly once", async () => {
    const container = await typeAndStart(A_QUESTION);
    // A second press while the first waits adds nothing.
    await act(async () => container.querySelector<HTMLButtonElement>("[data-library-start]")!.click());
    await arrive();
    await settle();
    expect(mocks.validateSession).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(String(mocks.push.mock.calls[0]![0])).toContain("/debates");
    expect(helpScreen()).toBeNull();
  });

  it("opens the help screen for words of a person in crisis once the script has arrived, and starts nothing", async () => {
    await typeAndStart(CRISIS_WORDS);
    await arrive();
    await settle();
    expect(helpScreen()).not.toBeNull();
    expect(mocks.validateSession).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("says the check could not be made when the script cannot be fetched, and starts nothing", async () => {
    await typeAndStart(A_QUESTION);
    await fail();
    await settle();
    expect(couldNotCheck()).not.toBeNull();
    expect(mocks.validateSession).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
