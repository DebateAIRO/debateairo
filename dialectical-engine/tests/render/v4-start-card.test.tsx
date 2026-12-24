// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StartStepRoomSchema, type StartMenu, type StartStepRoom } from "../../packages/contract/src/index.js";

import {
  V4StartAnswersFold, V4StartCard, startNoneLineKey, startRefusalLine, startWiderWidth
} from "../../apps/ui/components/v4/V4StartCard.js";
import { startPathsShare, type MoneyLine } from "../../apps/ui/lib/v4/money.js";
import {
  PATH_PLAN_LIMITS, pathPlanFromMenu, pathPlanReduce, pathPlanWithRevision, type PathPlan, type PathPlanAction
} from "../../apps/ui/lib/v4/pathPlan.js";
import type { StartCardPhase, StartNoneLine, V4StartCardState } from "../../apps/ui/lib/v4/useStartPaths.js";
import { NUCLEAR_MENU, NUCLEAR_MENU_REV2, START_FIXTURE_QUESTION, TWO_PATH_MENU, signedMenu } from "../support/v4-start-menu.js";

/*
 * V4 start step, Task 73 (read-d4, choose-d1, choose-f4, choose-f5, choose-f11, choose-f10, choose-f3, choose-f15, choose-f8,
 * choose-f7, choose-f16, choose-f2, chat-quota-word-on-choosing-card, read-d2; owner answers Q6, Q8 and "Four per path" A of
 * 5 Nov): the card "What we'll look into". While the AIs read, a low paper band with the question's dot, one dot per AI (lit
 * as each answers), the status words and dashed places the size of real rows (the only dashed things on the card); at
 * READY the rows take the places. Why a list is missing, in one line each; no "Read it again" and no out-of-date line
 * anywhere; late ideas; Undo and Ctrl/Cmd+Z; the ticked list with the person's own path (its rows, links and joined words have
 * their own file, v4-path-picker.test.tsx). The answered clarifying questions fold into one line once the person first acts
 * on a path.
 * The plan is the real path plan model; only the hook (useStartPaths) is stood in by a small holder. Shares are made up, as
 * Task 69's test has them: Plus [6, 9, 12, 15, 18, 21, 24] for 1..7 paths, Free [8, 12, 16].
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const CSS = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/10-ask.css"), "utf8");
const PLUS: StartStepRoom = StartStepRoomSchema.parse({ lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [6, 9, 12, 15, 18, 21, 24] });
const FREE: StartStepRoom = StartStepRoomSchema.parse({ lists: "ON", widths: { options: [3], default: 3 }, share_by_paths: [8, 12, 16] });

/** What a test sets on the stood-in hook; the plan itself lives in the holder and changes only through the real model. */
type Stage = Readonly<{
  phase: StartCardPhase;
  progress?: Readonly<{ answered: number; of: number }> | null;
  plan?: PathPlan | null;
  /** How wide before a plan lands. */
  width?: number;
  noneLine?: StartNoneLine | null;
  /** The answers changed since the list was written, and why the last rewriting brought nothing. */
  answersChanged?: boolean;
  againLine?: StartNoneLine | null;
  room?: StartStepRoom;
  /** The room's widest after a site update (narrowedTo while the plan holds more). */
  widest?: number | null;
  freePlan?: boolean;
  narrow?: boolean;
  questionsShown?: boolean;
  quotaLine?: MoneyLine | null;
}>;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
/** Every action the card sent, in order. */
let actions: PathPlanAction[] = [];
let latest: PathPlan | null = null;
/** The hook's "where does it fit" call: the card asks it nothing. */
const fitOwn = vi.fn(async (_text: string): Promise<string | null> => null);
/** The changes the page was told of. */
const onChange = vi.fn();
/** The page's crisis check: these test words open the help screen (it returns true), nothing else does. */
const offerIfCrisis = vi.fn((text: string): boolean => /hurt myself/iu.test(text));
let control: {
  stage(next: Partial<Stage>): void;
  /** A change the hook makes itself (a written combine, How wide from the bar): not one the card sent. */
  outside(action: PathPlanAction): void;
  revise(menu: StartMenu): void;
  land(plan: PathPlan, phase?: StartCardPhase): void;
} | null = null;

const keysOf = (plan: PathPlan | null): readonly string[] => plan === null ? [] : [...plan.paths, ...plan.more].map((path) => path.key);

/** The hook's part, stood in: the plan in state, dispatch through the real model, the share and narrowedTo as the hook reads them. */
function Holder({ initial }: Readonly<{ initial: Stage }>) {
  const [stage, setStage] = useState<Stage>(initial);
  const [plan, setPlan] = useState<PathPlan | null>(initial.plan ?? null);
  const now = useRef<PathPlan | null>(initial.plan ?? null);
  const landed = useRef<readonly string[]>(keysOf(initial.plan ?? null));
  const [folded, setFolded] = useState(false);
  const [linking, setLinking] = useState<string | null>(null);
  const set = (next: PathPlan): void => {
    now.current = next;
    latest = next;
    setPlan(next);
  };
  const dispatch = (action: PathPlanAction) => {
    actions.push(action);
    const result = pathPlanReduce(now.current!, action);
    set(result.plan);
    return result.refusal;
  };
  control = {
    stage: (next) => setStage((before) => ({ ...before, ...next })),
    outside: (action) => set(pathPlanReduce(now.current!, action).plan),
    revise: (menu) => set(pathPlanWithRevision(now.current!, menu)),
    land: (next, phase = "READY") => {
      landed.current = keysOf(next);
      set(next);
      setStage((before) => ({ ...before, phase }));
    }
  };
  const room = stage.room ?? PLUS;
  const width = plan?.width ?? stage.width ?? room.widths.default;
  const widest = stage.widest ?? null;
  const lateIdeas = plan === null ? 0 : plan.more.filter((path) => path.isNew && !landed.current.includes(path.key)).length;
  const start: V4StartCardState = {
    phase: stage.phase,
    progress: stage.progress ?? null,
    plan,
    menu: plan === null ? null : signedMenu(NUCLEAR_MENU),
    dispatch,
    languageOffer: null,
    chooseLanguage: () => undefined,
    refusal: null,
    sharePercent: startPathsShare(room, plan?.paths.length ?? width),
    shareDelta: null,
    startReady: true,
    online: true,
    handOver: async () => { throw new Error("NOT_IN_THIS_TEST"); },
    width,
    noneReason: null,
    noneLine: stage.noneLine ?? null,
    answersChanged: stage.answersChanged ?? false,
    againLine: stage.againLine ?? null,
    checkedLine: START_FIXTURE_QUESTION,
    fitOwn,
    markStale: () => undefined,
    narrowedTo: widest !== null && plan !== null && plan.paths.length > widest ? widest : null,
    lateLists: [],
    lateIdeas,
    justLanded: false,
    keepMyWords: () => null,
    shaped: false
  };
  return (
    <>
      <div className="testQuestions">
        <V4StartAnswersFold folded={folded} onShow={() => setFolded(false)} catalog={CATALOG}>
          <p className="testAnswered">Which region? The north.</p>
        </V4StartAnswersFold>
        <p className="testOpen">Over what time?</p>
      </div>
      <V4StartCard
        start={start}
        widths={room.widths}
        freePlan={stage.freePlan ?? false}
        catalog={CATALOG}
        locale="en"
        offerIfCrisis={offerIfCrisis}
        onMakeMyQuestion={() => undefined}
        questionsShown={stage.questionsShown ?? true}
        quotaLine={stage.quotaLine ?? null}
        narrow={stage.narrow ?? false}
        onPathsUsed={() => setFolded(true)}
        onChange={onChange}
        linking={linking}
        onLinking={setLinking}
        empty={null}
      />
    </>
  );
}

function stubMotion(): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })
  });
}

async function mount(initial: Stage): Promise<HTMLDivElement> {
  stubMotion();
  latest = initial.plan ?? null;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Holder initial={initial} />));
  return host;
}

const ready = (plan: PathPlan = pathPlanFromMenu(NUCLEAR_MENU, 5, false), more: Partial<Stage> = {}): Promise<HTMLDivElement> =>
  mount({ phase: "READY", plan, ...more });

/** A second card in the same test: the first one goes first (its Ctrl/Cmd+Z listener with it). */
async function remount(plan: PathPlan, more: Partial<Stage> = {}): Promise<HTMLDivElement> {
  act(() => root?.unmount());
  host?.remove();
  actions = [];
  return ready(plan, more);
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  actions = [];
  latest = null;
  control = null;
  fitOwn.mockClear();
  onChange.mockClear();
  offerIfCrisis.mockClear();
});

const card = (): HTMLElement | null => host!.querySelector<HTMLElement>(".a4StartCard");
const cardText = (): string => card()?.textContent ?? "";
const status = (): string => card()!.querySelector<HTMLElement>(".a4StartBandStatus")?.textContent ?? "";
const spoken = (): string => card()!.querySelector<HTMLElement>(".a4StartSpoken")?.textContent ?? "";
const places = (): HTMLElement[] => [...card()!.querySelectorAll<HTMLElement>(".a4StartPlace")];
const rows = (): HTMLElement[] => [...card()!.querySelectorAll<HTMLElement>("[data-pick-row]")];
const tickBox = (n: number): HTMLInputElement => rows()[n - 1]!.querySelector<HTMLInputElement>("[data-pick-box]")!;
const ticked = (): number[] => rows().flatMap((_, at) => tickBox(at + 1).checked ? [at + 1] : []);
/** Buttons on the card outside any ⋯ menu, by their visible words. */
const buttons = (name: string): HTMLButtonElement[] =>
  [...host!.querySelectorAll<HTMLButtonElement>("button")].filter((one) => one.closest('[role="menu"]') === null && one.textContent?.trim() === name);
const button = (name: string): HTMLButtonElement => {
  const found = buttons(name);
  expect(found, name).toHaveLength(1);
  return found[0]!;
};
const press = async (element: HTMLElement): Promise<void> => {
  await act(async () => { element.click(); });
};
const ownField = (): HTMLInputElement | null => card()!.querySelector<HTMLInputElement>(".pk-own input");
const typeInto = async (element: HTMLInputElement, value: string): Promise<void> => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const addOwn = async (words: string): Promise<void> => {
  if (ownField() === null) await press(button("Add your own path"));
  await typeInto(ownField()!, words);
  await press(button("Add"));
};
const keyZ = async (target: EventTarget, modifier: "ctrlKey" | "metaKey"): Promise<void> => {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "z", [modifier]: true, bubbles: true, cancelable: true })); });
};
const hidden = (element: Element): boolean => element.closest("[hidden]") !== null;

describe("the waiting band (read-d4, choose-d1, owner answer Q6)", () => {
  it("is nothing in OFF and IDLE", async () => {
    await mount({ phase: "OFF" });
    expect(card()).toBeNull();
    await act(async () => control!.stage({ phase: "IDLE" }));
    expect(card()).toBeNull();
  });

  it("says each phase in one polite status line, under the title 'What we'll look into'", async () => {
    await mount({ phase: "CHECKING" });
    expect(card()!.querySelector("h2")?.textContent).toBe("What we'll look into");
    const line = (): HTMLElement => card()!.querySelector<HTMLElement>(".a4StartBandStatus")!;
    expect(line().getAttribute("role")).toBe("status");
    expect(status()).toBe("Checking your question…");
    await act(async () => control!.stage({ phase: "LANGUAGE_CHOICE" }));
    expect(status()).toBe("Choose how to write your question, and the AIs will start reading it.");
    await act(async () => control!.stage({ phase: "READING", progress: { answered: 0, of: 4 } }));
    expect(line().querySelector(".a4StartBandWords")?.textContent).toBe("The AIs are reading your question…");
    expect(line().querySelector(".a4StartBandCount")?.textContent).toBe("0 of 4 have answered");
    await act(async () => control!.stage({ phase: "MERGING", progress: { answered: 4, of: 4 } }));
    expect(status()).toBe("Putting their ideas together…");
    expect(card()!.querySelectorAll('[role="status"]')).toHaveLength(2);
  });

  it("READING with progress {2,4}: four dots, two lit, '2 of 4 have answered'; the question is a dot at its start edge", async () => {
    await mount({ phase: "READING", progress: { answered: 2, of: 4 } });
    const dots = [...card()!.querySelectorAll(".a4StartDot")];
    expect(dots).toHaveLength(4);
    expect(dots.filter((dot) => dot.classList.contains("a4StartDot--lit"))).toHaveLength(2);
    const question = card()!.querySelector(".a4StartBand .a4StartBandQuestion")!;
    expect(question).not.toBeNull();
    expect(question.compareDocumentPosition(dots[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(status()).toContain("2 of 4 have answered");
    // It counts AIs, never items.
    expect(cardText()).not.toMatch(/\bideas?\b|\bitems?\b|viewpoints?/iu);
  });

  it("five places on Plus, three on Free, on a phone three and 'and 2 more'; only the places are dashed", async () => {
    await mount({ phase: "READING", progress: { answered: 1, of: 4 }, width: 5 });
    expect(places()).toHaveLength(5);
    for (const place of places()) expect(place.classList.contains("a4StartPlace--dashed")).toBe(true);
    const dashed = [...card()!.querySelectorAll("*")].filter((element) => /dashed/u.test(element.getAttribute("class") ?? ""));
    expect(dashed).toHaveLength(5);
    expect(dashed.every((element) => element.classList.contains("a4StartPlace"))).toBe(true);
    expect(cardText()).not.toContain("more");
    await act(async () => control!.stage({ room: FREE, freePlan: true, width: 3 }));
    expect(places()).toHaveLength(3);
    await act(async () => control!.stage({ room: PLUS, freePlan: false, width: 5, narrow: true }));
    expect(places()).toHaveLength(3);
    expect(card()!.querySelector(".a4StartPlacesMore")?.textContent).toBe("and 2 more");
  });

  it("READY: the band clears, the places go and every path is a row, the first five ticked; a screen reader hears how many there are", async () => {
    await mount({ phase: "MERGING", progress: { answered: 4, of: 4 }, width: 5 });
    expect(places()).toHaveLength(5);
    expect(rows()).toEqual([]);
    await act(async () => control!.land(pathPlanFromMenu(NUCLEAR_MENU, 5, false)));
    expect(places()).toEqual([]);
    expect(card()!.querySelector(".a4StartBand")).toBeNull();
    expect(rows()).toHaveLength(9);
    expect(ticked()).toEqual([1, 2, 3, 4, 5]);
    expect(card()!.querySelector(".a4StartRows")?.classList.contains("a4StartRows--clear")).toBe(true);
    expect(spoken()).toBe("9 paths ready to choose from");
    expect(card()!.querySelector(".a4StartSpoken")?.getAttribute("role")).toBe("status");
  });

  it("a two-path menu at width 5: two rows and no place left", async () => {
    await mount({ phase: "MERGING", progress: { answered: 4, of: 4 }, width: 5 });
    await act(async () => control!.land(pathPlanFromMenu(TWO_PATH_MENU, 5, false)));
    expect(rows()).toHaveLength(2);
    expect(places()).toEqual([]);
    expect(spoken()).toBe("2 paths ready to choose from");
  });
});

describe("the lines above and below the list", () => {
  it("the Free line only on Free with no clarifying question on screen (choose-f15)", async () => {
    await mount({ phase: "READING", progress: { answered: 0, of: 2 }, room: FREE, freePlan: true, width: 3, questionsShown: false });
    expect(cardText()).toContain("Free looks into up to 3 paths.");
    await act(async () => control!.stage({ questionsShown: true }));
    expect(cardText()).not.toContain("Free looks into");
    await act(async () => control!.stage({ room: PLUS, freePlan: false, questionsShown: false }));
    expect(cardText()).not.toContain("Free looks into");
  });

  it("no line says that a reload reads the question again, before a menu is held or after", async () => {
    await mount({ phase: "READING", progress: { answered: 1, of: 4 } });
    expect(cardText()).not.toContain("Reloading this page");
    await act(async () => control!.land(pathPlanFromMenu(NUCLEAR_MENU, 5, false)));
    expect(cardText()).not.toContain("Reloading this page");
    expect(card()!.querySelectorAll(".a4StartCardLine")).toHaveLength(0);
  });

  it("a late revision: the new idea is a row at the end, unticked and marked new, and how many there are now is said once", async () => {
    await ready();
    await act(async () => control!.revise(NUCLEAR_MENU_REV2));
    expect(rows()).toHaveLength(10);
    expect(rows().at(-1)!.textContent).toContain("Cooling water in hot summers");
    expect(rows().at(-1)!.textContent).toContain(CATALOG["v4.start.tag.new"]!);
    expect(ticked()).toEqual([1, 2, 3, 4, 5]);
    expect(spoken()).toBe("10 paths ready to choose from");
    // No line sends the person to a place that is not on the page.
    expect(cardText()).not.toContain("More to explore");
  });

  it("each missing-list line says why (choose-f11, choose-f3), and Free's quota line is the page's reset line", async () => {
    const lines: ReadonlyArray<readonly [StartNoneLine, string]> = [
      ["PASSING", "We couldn't read your question with several AIs just now. Start still works: the debate will choose its own paths."],
      ["NOT_OFFERED", "Start works: the debate will choose its paths."],
      ["TOO_SLOW", "The AIs are taking too long. Start works: the debate will choose its paths."],
      ["OFFLINE", "You're offline. Your choices are kept on this page."],
      ["SIGNED_OUT", "Please sign in again. Your paths stay on this page."],
      ["BUSY", "The AIs we need are busy right now. Your debate has not started. Please try again in a few minutes."]
    ];
    await mount({ phase: "NONE", noneLine: "PASSING" });
    for (const [line, words] of lines) {
      await act(async () => control!.stage({ noneLine: line }));
      expect(card()!.querySelector(".a4StartMissing")?.textContent, line).toBe(words);
      expect(CATALOG[startNoneLineKey(line)], line).toBe(words);
      expect(places()).toEqual([]);
    }
    const quotaLine: MoneyLine = { key: "v4.money.startsWait.PERSON_DAY", values: { time: "08:00" } };
    await act(async () => control!.stage({ noneLine: "QUOTA", quotaLine }));
    expect(card()!.querySelector(".a4StartMissing")?.textContent)
      .toBe("You've used what today allows. New questions and digs can start after 08:00. Anything already running will finish.");
    // Without the page's reset line, the quota line still says why.
    await act(async () => control!.stage({ quotaLine: null }));
    expect(card()!.querySelector(".a4StartMissing")?.textContent).toBe(CATALOG[startNoneLineKey("QUOTA")]);
  });

  it("a list that could not be written again because the quota is used up: the page's own line, with its time, else the plain one", async () => {
    const quotaLine: MoneyLine = { key: "v4.money.startsWait.PERSON_DAY", values: { time: "08:00" } };
    const why = (): string | undefined => card()!.querySelector(".a4StartAgainWhy")?.textContent ?? undefined;
    await mount({ phase: "READY", plan: pathPlanFromMenu(NUCLEAR_MENU, 5, false), answersChanged: true, againLine: "QUOTA", quotaLine });
    expect(why()).toBe("You've used what today allows. New questions and digs can start after 08:00. Anything already running will finish.");
    await act(async () => control!.stage({ quotaLine: null }));
    expect(why()).toBe(CATALOG[startNoneLineKey("QUOTA")]);
    // Any other reason has its own line, whatever the quota says.
    await act(async () => control!.stage({ againLine: "OFFLINE", quotaLine }));
    expect(why()).toBe(CATALOG[startNoneLineKey("OFFLINE")]);
  });

  it("REFUSED and STALE say their one line", async () => {
    await mount({ phase: "REFUSED" });
    expect(card()!.querySelector(".a4StartMissing")?.textContent).toBe("We can't look into this question as it is.");
    await act(async () => control!.stage({ phase: "STALE" }));
    expect(card()!.querySelector(".a4StartMissing")?.textContent).toBe("We need to read your question again. Press Back, then Next.");
  });

  it("no 'Read it again' button and no out-of-date line in any phase (read-d2, owner answer Q8); no allowance, nothing left", async () => {
    await mount({ phase: "CHECKING" });
    const phases: readonly Partial<Stage>[] = [
      { phase: "LANGUAGE_CHOICE" }, { phase: "READING", progress: { answered: 1, of: 3 } }, { phase: "MERGING" },
      { phase: "NONE", noneLine: "PASSING" }, { phase: "NONE", noneLine: "QUOTA", quotaLine: { key: "v4.money.startsWait.PERSON_MONTH", values: { date: "December 1" } } },
      { phase: "REFUSED" }, { phase: "STALE" }
    ];
    const check = (): void => {
      expect([...host!.querySelectorAll("button")].filter((one) => /read it again/iu.test(one.textContent ?? ""))).toEqual([]);
      expect(host!.textContent).not.toMatch(/out of date/iu);
      expect(host!.textContent).not.toMatch(/allowance|left after/iu);
    };
    check();
    for (const stage of phases) {
      await act(async () => control!.stage(stage));
      check();
    }
    await act(async () => control!.land(pathPlanFromMenu(NUCLEAR_MENU, 5, false)));
    check();
    await act(async () => control!.stage({ phase: "STALE" }));
    check();
  });

  it("more paths ticked than a site update now allows: the card says why, nothing is taken off, the boxes past the limit say how to make room", async () => {
    await ready(pathPlanFromMenu(NUCLEAR_MENU, 5, false), { room: StartStepRoomSchema.parse({ lists: "ON", widths: { options: [3], default: 3 } }), widest: 3 });
    expect(ticked()).toEqual([1, 2, 3, 4, 5]);
    expect(cardText()).toContain("We've updated the site: it now looks into up to 3 paths.");
    await press(tickBox(5));
    await press(tickBox(4));
    expect(ticked()).toEqual([1, 2, 3]);
    expect(cardText()).not.toContain("We've updated the site");
    await press(tickBox(4));
    expect(ticked()).toEqual([1, 2, 3]);
    expect(rows()[3]!.querySelector("[data-pick-note]")).not.toBeNull();
  });
});

describe("Undo and Ctrl/Cmd+Z", () => {
  it("the Undo button and Ctrl/Cmd+Z undo the last change; typing keeps its own undo", async () => {
    await ready();
    expect(buttons("Undo")).toEqual([]);
    await press(tickBox(5));
    expect(ticked()).toEqual([1, 2, 3, 4]);
    await press(button("Undo"));
    expect(actions.at(-1)).toEqual({ type: "UNDO" });
    expect(ticked()).toEqual([1, 2, 3, 4, 5]);
    expect(buttons("Undo")).toEqual([]);
    await press(tickBox(5));
    await keyZ(document.body, "ctrlKey");
    expect(actions.at(-1)).toEqual({ type: "UNDO" });
    expect(ticked()).toEqual([1, 2, 3, 4, 5]);
    await press(tickBox(5));
    await keyZ(document.body, "metaKey");
    expect(ticked()).toEqual([1, 2, 3, 4, 5]);
    // In a text box, Ctrl/Cmd+Z is the text's own undo: the list does not change.
    await press(tickBox(5));
    const count = actions.length;
    await press(button("Add your own path"));
    await act(async () => { ownField()!.focus(); });
    await keyZ(ownField()!, "ctrlKey");
    await keyZ(ownField()!, "metaKey");
    expect(actions).toHaveLength(count);
    expect(ticked()).toEqual([1, 2, 3, 4]);
  });
});

describe("the ticked list in the card", () => {
  it("the title alone in the head: no count, no order and no 'press the ones that belong together'", async () => {
    await ready();
    const head = card()!.querySelector<HTMLElement>(".a4StartCardHead")!;
    expect(head.querySelector("h2")!.textContent).toBe("What we'll look into");
    expect(card()!.getAttribute("aria-labelledby")).toBe(head.querySelector("h2")!.id);
    expect(card()!.querySelector(".a4StartCardHint")).toBeNull();
    expect(cardText()).not.toMatch(/press the ones|most important first/u);
    expect(CSS).toContain(".ap-head{display:flex;align-items:flex-start;gap:14px;min-width:0}");
  });

  it("'Tick the first' offers the widths the person's plan has; on Free, three", async () => {
    await ready();
    const firsts = (): string[] => [...card()!.querySelectorAll<HTMLElement>("[data-pick-first]")].map((one) => one.dataset.pickFirst!);
    expect(firsts()).toEqual(["3", "5", "7"]);
    await press(card()!.querySelector<HTMLElement>('[data-pick-first="7"]')!);
    expect(ticked()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    await remount(pathPlanFromMenu(NUCLEAR_MENU, 3, true), { room: FREE, freePlan: true, questionsShown: false });
    expect(firsts()).toEqual(["3"]);
    expect(ticked()).toEqual([1, 2, 3]);
    expect(cardText()).toContain("Free looks into up to 3 paths.");
    await press(tickBox(4));
    expect(ticked()).toEqual([1, 2, 3]);
  });

  it("the page is told of every change, and never of one the hook makes itself", async () => {
    await ready();
    await press(tickBox(5));
    expect(onChange).toHaveBeenCalledTimes(1);
    await press(button("Undo"));
    expect(onChange).toHaveBeenCalledTimes(2);
    await act(async () => control!.revise(NUCLEAR_MENU_REV2));
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

describe("the answered clarifying questions fold (read-d4 A)", () => {
  it("fold into one line at the first change to a path; 'Show the questions' opens them; unanswered ones stay open", async () => {
    await ready();
    const answered = host!.querySelector(".testAnswered")!;
    expect(hidden(answered)).toBe(false);
    expect(host!.textContent).not.toContain("Your answers are in your question above.");
    await press(tickBox(5));
    expect(hidden(answered)).toBe(true);
    expect(hidden(host!.querySelector(".testOpen")!)).toBe(false);
    expect(host!.querySelector(".a4StartFold")?.textContent).toBe("Your answers are in your question above. Show the questions");
    await press(button("Show the questions"));
    expect(hidden(answered)).toBe(false);
    expect(host!.querySelector(".a4StartFold")).toBeNull();
  });
});

describe("your own path (spec §2 item 5)", () => {
  it("is added as a ticked row of its own, with the words as written; no AI is asked where it fits", async () => {
    await ready();
    await addOwn("  Fish in the Danube  ");
    expect(offerIfCrisis).toHaveBeenCalledWith("Fish in the Danube");
    expect(fitOwn).not.toHaveBeenCalled();
    expect(actions.map((one) => one.type)).toEqual(["ADD_OWN_PATH"]);
    expect(latest!.paths.at(-1)!.question).toBe("Fish in the Danube");
    expect(rows().at(-1)!.textContent).toContain(CATALOG["v4.start.tag.ADDED_BY_YOU"]!);
    expect(ticked()).toContain(rows().length);
    expect(ownField()).toBeNull();
  });

  it("crisis words add nothing, whether the page knows at once or has to look first; the words stay in the box", async () => {
    await ready();
    await addOwn("I want to hurt myself");
    expect(offerIfCrisis).toHaveBeenCalledWith("I want to hurt myself");
    expect(actions).toEqual([]);
    expect(ownField()!.value).toBe("I want to hurt myself");
    let answer: (crisis: boolean) => void = () => undefined;
    (offerIfCrisis as unknown as { mockImplementationOnce(give: () => Promise<boolean>): void })
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    await addOwn("Fish in the Danube");
    // A second press while the page looks adds nothing twice.
    await press(button("Add"));
    expect(actions).toEqual([]);
    await act(async () => answer(false));
    expect(actions.map((one) => one.type)).toEqual(["ADD_OWN_PATH"]);
    expect(latest!.paths.filter((path) => path.question === "Fish in the Danube")).toHaveLength(1);
  });

  it("empty words say so in the box, and nothing is added", async () => {
    await ready();
    await addOwn("   ");
    expect(card()!.querySelector(".pk-own [role='alert']")?.textContent).toBe("Write a few words first.");
    expect(rows()).toHaveLength(9);
    expect(latest!.paths).toHaveLength(5);
  });
});

describe("startRefusalLine, startNoneLineKey and startWiderWidth", () => {
  const plus5 = pathPlanFromMenu(NUCLEAR_MENU, 5, false);

  it("say each refusal in the owner's answer A words (draft wording)", () => {
    expect(startRefusalLine("VIEWPOINTS_FULL", plus5, PLUS.widths, CATALOG)).toBe("This path is full. Start a new path, or move one out.");
    expect(startRefusalLine("OWN_WORDS_FULL", plus5, PLUS.widths, CATALOG))
      .toBe("A path holds up to four of your own points. Start a new path for this one.");
    // "four" is the limit the model holds.
    expect(PATH_PLAN_LIMITS.ownWordsAndPicksPerPathMax).toBe(4);
    expect(startRefusalLine("EMPTY", plus5, PLUS.widths, CATALOG)).toBe("Write a few words first.");
    expect(startRefusalLine("LAST_PATH", plus5, PLUS.widths, CATALOG)).toBe("Keep at least one path to look into.");
    expect(startRefusalLine("TOO_LONG", plus5, PLUS.widths, CATALOG)).toBe("That is too long. Please keep it under 1000 characters.");
    expect(startRefusalLine("TOO_LONG", plus5, PLUS.widths, CATALOG, { action: { type: "REWRITE", key: "kp01", title: "t".repeat(121), question: "Q?" } }))
      .toBe("That is too long. Please keep it under 120 characters.");
    expect(startRefusalLine("TOO_LONG", plus5, PLUS.widths, CATALOG, { action: { type: "REWRITE", key: "kp01", title: "T", question: "q".repeat(1001) } }))
      .toBe("That is too long. Please keep it under 1000 characters.");
  });

  it("the full list: look wider with its share, the widest, and Free", () => {
    expect(startRefusalLine("PATHS_FULL", plus5, PLUS.widths, CATALOG, { wider: { percent: 24, delta: 6 } })).toBe(
      "All 5 paths are in use. Add it to a path where it fits, swap it for one of them, or look wider: 7 paths (about 24%, +6%)."
    );
    expect(startRefusalLine("PATHS_FULL", plus5, PLUS.widths, CATALOG))
      .toBe("All 5 paths are in use. Add it to a path where it fits, or swap it for one of them.");
    expect(startRefusalLine("PATHS_FULL", pathPlanFromMenu(NUCLEAR_MENU, 7, false), PLUS.widths, CATALOG, { wider: { percent: 30, delta: 6 } }))
      .toBe("All 7 paths are in use. Add it to a path where it fits, or swap it for one of them.");
    expect(startRefusalLine("PATHS_FULL", pathPlanFromMenu(NUCLEAR_MENU, 3, true), FREE.widths, CATALOG))
      .toBe("Free looks into up to 3 paths. Add it to a path where it fits, or swap it for one of them.");
  });

  it("the next width up, none at the widest, on Free or without widths", () => {
    expect(startWiderWidth(PLUS.widths, 5, false)).toBe(7);
    expect(startWiderWidth(PLUS.widths, 3, false)).toBe(5);
    expect(startWiderWidth(PLUS.widths, 7, false)).toBeNull();
    expect(startWiderWidth(FREE.widths, 3, true)).toBeNull();
    expect(startWiderWidth(null, 5, false)).toBeNull();
  });

  it("a key per missing-list line", () => {
    const lines: readonly StartNoneLine[] = ["PASSING", "NOT_OFFERED", "QUOTA", "OFFLINE", "SIGNED_OUT", "TOO_SLOW", "BUSY"];
    for (const line of lines) expect(CATALOG[startNoneLineKey(line)], line).toBeTruthy();
  });

  it("every new card line is in quota words: none says allowance or what would be left", () => {
    const keys = Object.keys(CATALOG).filter((key) => /^v4\.start\.(?:title|freeLine|reloadLine|phase|answered|morePlaces|readyAnnounce|late|none|refused|answersFolded|showQuestions|undo|combinedAnnounce|notice|own|full|refusal)/u.test(key));
    expect(keys.length).toBeGreaterThan(30);
    expect(keys.filter((key) => /allowance|left after|\$|€/iu.test(CATALOG[key]!))).toEqual([]);
  });
});

describe("the card's CSS (Task 77's rules, ahead of time)", () => {
  // The redesign (2026-11-28): the card is drawn by 10-ask.css; what the app adds there keeps Task 77's rules.
  const added = CSS.slice(CSS.indexOf("/* ---- what the app needs")).replace(".ap-meter{margin-right:0;margin-inline-end:10px}", "");

  it("what the app adds uses logical properties only; only the open places (the ticked list's too), the seed's slots and the assumed answer are dashed", () => {
    expect(added.length).toBeGreaterThan(100);
    const own = added.replace(/\/\*[\s\S]*?\*\//gu, "");
    expect(own).not.toMatch(/(?:^|[\s;{])(?:left|right|margin-left|margin-right|padding-left|padding-right)\s*:/mu);
    expect(own).not.toMatch(/text-align:\s*(?:left|right)/u);
    const all = CSS.replace(/\/\*[\s\S]*?\*\//gu, "");
    const dashedRules = [...all.matchAll(/([^{}]+)\{[^}]*dashed[^}]*\}/gu)].map((match) => match[1]!.trim());
    // The ticked list's open places: a joined path with no words yet, and the rows a path can be linked with.
    expect(dashedRules).toEqual([".ak-open", ".ap-pill.as", ".ap-ghost", ".pk-join", ".pk-over"]);
  });
});
