// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFocusFixup } from "./kbd-focus-fixup";
import { guardSettled, pressByKeyboard, startFocusGuard } from "./kbd-guard-harness";
import { StartStepRoomSchema, type StartMenu, type StartStepRoom } from "../../packages/contract/src/index.js";

import { V4StartAnswersFold, V4StartCard } from "../../apps/ui/components/v4/V4StartCard.js";
import { startPathsShare, type MoneyLine } from "../../apps/ui/lib/v4/money.js";
import {
  pathPlanFromMenu, pathPlanReduce, pathPlanWithRevision, type PathPlan, type PathPlanAction
} from "../../apps/ui/lib/v4/pathPlan.js";
import type { StartCardPhase, StartNoneLine, V4StartCardState } from "../../apps/ui/lib/v4/useStartPaths.js";
import { NUCLEAR_MENU, START_FIXTURE_QUESTION, signedMenu } from "../support/v4-start-menu.js";
import { StartOldParts } from "../support/v4-start-old-parts.js";

/*
 * Keyboard audit, 12 Nov 2026, wave 2 (V4A-6, V4A-9, V4A-10), under the site's focus guard: a dig's row with its "Rewrite it
 * for me" / "Keep my wording", and the choosing card's own path and Undo (the button and Ctrl/Cmd+Z). The card, the rows and
 * the plan model are the real ones, with the holder of v4-start-card.test.tsx (copied, so that file stays as it is). Every
 * text is made up.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const PLUS: StartStepRoom = StartStepRoomSchema.parse({ lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [6, 9, 12, 15, 18, 21, 24] });

/** What a test sets on the stood-in hook; the plan itself lives in the holder and changes only through the real model. */
type Stage = Readonly<{
  phase: StartCardPhase;
  progress?: Readonly<{ answered: number; of: number }> | null;
  plan?: PathPlan | null;
  /** How wide before a plan lands. */
  width?: number;
  noneLine?: StartNoneLine | null;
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
const fitOwn = vi.fn(async (_text: string): Promise<string | null> => null);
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
  host.id = "main-content";
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Holder initial={initial} />));
  return host;
}

const ready = (plan: PathPlan = pathPlanFromMenu(NUCLEAR_MENU, 5, false), more: Partial<Stage> = {}): Promise<HTMLDivElement> =>
  mount({ phase: "READY", plan, ...more });

/** The list with ⋯ menus, as a dig still shows it. */
async function mountList(plan: PathPlan): Promise<void> {
  stubMotion();
  latest = plan;
  host = document.createElement("div");
  host.id = "main-content";
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <StartOldParts initial={plan} menu={NUCLEAR_MENU} widths={PLUS.widths} wider={null} catalog={CATALOG} onAction={(action, next) => { actions.push(action); latest = next; }} />
  ));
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
  offerIfCrisis.mockClear();
});

/** The plan after some actions, through the real model (each must change it). */
function planAfter(start: PathPlan, ...steps: ReadonlyArray<PathPlanAction | ((plan: PathPlan) => PathPlanAction)>): PathPlan {
  return steps.reduce<PathPlan>((plan, step) => {
    const result = pathPlanReduce(plan, typeof step === "function" ? step(plan) : step);
    expect(result.refusal).toBeNull();
    expect(result.plan).not.toBe(plan);
    return result.plan;
  }, start);
}

const card = (): HTMLElement | null => host!.querySelector<HTMLElement>(".a4StartCard");
const cardText = (): string => card()?.textContent ?? "";
const rows = (): HTMLElement[] => [...card()!.querySelectorAll<HTMLElement>(".a4StartRow")];
const rowButton = (n: number): HTMLButtonElement => rows()[n - 1]!.querySelector<HTMLButtonElement>(".a4StartRowButton")!;
const listRows = (): HTMLElement[] => [...card()!.querySelectorAll<HTMLElement>("[data-pick-row]")];
const tickBox = (n: number): HTMLInputElement => listRows()[n - 1]!.querySelector<HTMLInputElement>("[data-pick-box]")!;
const ticked = (): number[] => listRows().flatMap((_, at) => tickBox(at + 1).checked ? [at + 1] : []);
/** Buttons on the card outside any ⋯ menu, by their visible words. */
const buttons = (name: string): HTMLButtonElement[] =>
  [...host!.querySelectorAll<HTMLButtonElement>("button")].filter((one) => one.closest('[role="menu"]') === null && one.textContent?.trim() === name);
const button = (name: string): HTMLButtonElement => {
  const found = buttons(name);
  expect(found, name).toHaveLength(1);
  return found[0]!;
};
const ownField = (): HTMLInputElement | null => card()!.querySelector<HTMLInputElement>(".pk-own input");
const typeInto = async (element: HTMLInputElement, value: string): Promise<void> => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

// KBD_NO_GUARD=1 runs the same steps without the guard, to see the loss the audit found.
const guarded = process.env.KBD_NO_GUARD !== "1";
let stopGuard: () => void = () => undefined;
beforeEach(() => { stopGuard = guarded ? startFocusGuard() : installFocusFixup(); });
afterEach(() => { stopGuard(); });

async function keyPress(target: HTMLElement): Promise<void> {
  pressByKeyboard(target);
  await guardSettled();
}
describe("a row's 'Rewrite it for me' / 'Keep my wording' (V4A-6)", () => {
  const asking = (): PathPlan => planAfter(pathPlanFromMenu(NUCLEAR_MENU, 5, false),
    { type: "REWRITE", key: "kp01", question: "Mine?" }, { type: "MOVE_CHIP", chipKey: "pt15", toPathKey: "kp01" });

  // The guard's landing is good enough here: focus keeps the row's place (the row's body, the part around the two buttons;
  // the tick box sits before it), and the row's own button is its first Tab stop, so the next Tab is on the row again.
  const body = (): Element => rows()[0]!.querySelector(".a4StartRowBody")!;
  const firstStop = (within: Element): Element | undefined =>
    [...within.querySelectorAll<HTMLElement>("button, a[href], input, textarea")].find((one) => one.tabIndex >= 0);

  it("Keep my wording: the two buttons go; focus keeps the row's place, and the next Tab is the row's own button", async () => {
    await mountList(asking());
    await keyPress(buttons("Keep my wording")[0]!);
    expect(buttons("Keep my wording")).toEqual([]);
    expect(document.activeElement).toBe(body());
    expect(firstStop(body())).toBe(rowButton(1));
  });

  it("Rewrite it for me: the same, while its question is written", async () => {
    await mountList(asking());
    await keyPress(buttons("Rewrite it for me")[0]!);
    expect(cardText()).toContain("Writing one question that covers them…");
    expect(document.activeElement).toBe(body());
    expect(firstStop(body())).toBe(rowButton(1));
  });
});

describe("the person's own path (V4A-9)", () => {
  it("the button opens the box with the focus in it; added, the focus is back on the button", async () => {
    await ready();
    await keyPress(button("Add your own path"));
    expect(document.activeElement).toBe(ownField());
    await typeInto(ownField()!, "Fish in the Danube");
    await keyPress(button("Add"));
    expect(latest!.paths.at(-1)!.question).toBe("Fish in the Danube");
    expect(ownField()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(card()!.contains(document.activeElement)).toBe(true);
  });

  it("while the page looks at the words, and when it says no, the focus stays where it was", async () => {
    await ready();
    await keyPress(button("Add your own path"));
    await typeInto(ownField()!, "I want to hurt myself");
    await keyPress(button("Add"));
    expect(actions).toEqual([]);
    expect(document.activeElement).toBe(button("Add"));
  });
});

describe("the card's Undo button and Ctrl/Cmd+Z (V4A-10)", () => {
  it("the last Undo: the button goes; focus is on the first path's box", async () => {
    await ready();
    await keyPress(tickBox(5));
    expect(ticked()).toEqual([1, 2, 3, 4]);
    await keyPress(button("Undo"));
    expect(buttons("Undo")).toEqual([]);
    expect(ticked()).toEqual([1, 2, 3, 4, 5]);
    expect(document.activeElement).toBe(tickBox(1));
  });

  it("an Undo with more left keeps focus on Undo", async () => {
    await ready();
    await keyPress(tickBox(5));
    await keyPress(tickBox(4));
    await keyPress(button("Undo"));
    expect(ticked()).toEqual([1, 2, 3, 4]);
    expect(document.activeElement).toBe(button("Undo"));
  });

  it("Ctrl+Z on something the undo takes away: focus is on the first path's box", async () => {
    await ready();
    await keyPress(listRows()[1]!.querySelector<HTMLElement>('[data-pick-act="link"]')!);
    await keyPress(card()!.querySelector<HTMLElement>("[data-pick-target]")!);
    expect(actions.at(-1)!.type).toBe("LINK");
    const apart = card()!.querySelector<HTMLElement>('[data-pick-act="apart"]')!;
    await act(async () => { apart.focus(); });
    await act(async () => { apart.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true })); });
    await guardSettled();
    expect(actions.at(-1)).toEqual({ type: "UNDO" });
    expect(card()!.querySelector("[data-pick-group]")).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(card()!.contains(document.activeElement)).toBe(true);
  });
});
