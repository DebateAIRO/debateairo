// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { V4PathLinkPrompt, V4PathPicker } from "../../apps/ui/components/v4/V4PathPicker.js";
import { pathPlanEmptyJoined, pathPlanFromMenu, pathPlanFromPicks, pathPlanMembersKey, pathPlanReduce, pathPlanRows, type PathPlan, type PathPlanAction } from "../../apps/ui/lib/v4/pathPlan.js";
import { NUCLEAR_MENU } from "../support/v4-start-menu.js";

/*
 * The ticked list, its linked paths and the joined words' boxes, with a page around them that holds the plan, what is being
 * linked and the bar's prompt. Everything is done with the keyboard's own means here (a focused control, pressed), and after each
 * press the focus is somewhere that is still there and one line says what happened. The plan is the real one; texts are made up.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const catalogOf = (locale: string) => JSON.parse(readFileSync(resolve(`apps/ui/messages/${locale}/v4.json`), "utf8")) as Record<string, string>;
const EN = catalogOf("en");
const RO = catalogOf("ro");
const AI = { title: "Hard weeks and using less", question: "How would Romania get through its hardest weeks?", combineRef: "cmb.sig" };

let root: Root | null = null;
let page: { plan: PathPlan; act(action: PathPlanAction): void; checkStart(): void; actions: PathPlanAction[] };

function Page({ start, max, place, locale, asked }: Readonly<{ start: PathPlan; max: number; place: "QUESTION" | "DIG"; locale: "en" | "ro"; asked?: ReadonlySet<string> }>) {
  const [plan, setPlan] = useState(start);
  const [linking, setLinking] = useState<string | null>(null);
  const [empty, setEmpty] = useState<ReturnType<typeof pathPlanEmptyJoined>>(null);
  const catalog = locale === "en" ? EN : RO;
  const dispatch = (action: PathPlanAction) => {
    page.actions.push(action);
    const { plan: next, refusal } = pathPlanReduce(page.plan, action);
    page.plan = next;
    setPlan(next);
    return refusal;
  };
  page.act = dispatch;
  page.checkStart = () => setEmpty(pathPlanEmptyJoined(page.plan));
  return (
    <>
      <V4PathPicker plan={plan} catalog={catalog} locale={locale} max={max} place={place} dispatch={dispatch} linking={linking} onLinking={setLinking} empty={empty} {...(asked === undefined ? {} : { asked })} />
      <div id="bar"><V4PathLinkPrompt plan={plan} linking={linking} catalog={catalog} onCancel={() => setLinking(null)} /></div>
    </>
  );
}

async function show(over: Partial<{ start: PathPlan; max: number; place: "QUESTION" | "DIG"; locale: "en" | "ro"; asked: ReadonlySet<string> }> = {}): Promise<void> {
  const start = over.start ?? pathPlanFromMenu(NUCLEAR_MENU, 5, false);
  page = { plan: start, act: () => undefined, checkStart: () => undefined, actions: [] };
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Page start={start} max={over.max ?? 5} place={over.place ?? "QUESTION"} locale={over.locale ?? "en"} {...(over.asked === undefined ? {} : { asked: over.asked })} />));
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** A control by role and name, as a screen reader finds it: not inert, not hidden from it. */
function named(role: "button" | "checkbox" | "textbox", name: string | RegExp): HTMLElement {
  const all = [...document.querySelectorAll<HTMLElement>(role === "button" ? "button" : role === "checkbox" ? "input[type=checkbox]" : "textarea,input:not([type=checkbox])")]
    .filter((one) => one.closest("[inert],[aria-hidden=true]") === null);
  const match = all.filter((one) => typeof name === "string" ? nameOf(one) === name : name.test(nameOf(one)));
  if (match.length !== 1) throw new Error(`${match.length} ${role}s named ${String(name)} among: ${all.map(nameOf).join(" | ")}`);
  return match[0]!;
}
function nameOf(element: HTMLElement): string {
  const label = element.getAttribute("aria-label");
  if (label !== null) return label;
  const by = element.getAttribute("aria-labelledby");
  if (by !== null) return document.getElementById(by)!.textContent!;
  if (element.id !== "") return document.querySelector(`label[for="${element.id}"]`)?.textContent ?? "";
  return element.textContent!.trim();
}
/** Reached and pressed with the keyboard: the focus is put on it, then the click Space and Enter give. */
async function press(element: HTMLElement): Promise<void> {
  expect(element.tabIndex).toBe(0);
  element.focus();
  await act(async () => element.click());
  expect(document.activeElement, "the focus is on something that is on the page").not.toBe(document.body);
}
const button = (name: string | RegExp) => press(named("button", name));
const tick = (name: string | RegExp) => press(named("checkbox", name));
const said = (): string => document.querySelector('[role="status"]')!.textContent!.trim();
const focusName = (): string => nameOf(document.activeElement as HTMLElement);
async function type(element: HTMLElement, value: string): Promise<void> {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function key(name: string): Promise<void> {
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
}
const bandText = (): string => document.querySelector("[data-pick-band]")!.textContent!;

const WINTER = "Keeping the lights on in a calm winter week";
const LESS = "Using less power first";
const linkThem = async (): Promise<void> => {
  await button(`Link “${WINTER}” with another path`);
  await button(new RegExp(`with “${LESS}”`, "u"));
};

describe("the ticked list", () => {
  it("is a list of tick boxes, each named by its path, with the overlap said in its description", async () => {
    await show();
    expect(document.querySelector("ul")!.getAttribute("aria-label")).toBe("Paths");
    expect(document.querySelectorAll("input[type=checkbox]")).toHaveLength(9);
    const box = named("checkbox", WINTER) as HTMLInputElement;
    expect(box.checked).toBe(true);
    const described = box.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent).join(" ");
    expect(described).toContain(`Overlaps with “${LESS}”`);
    expect(document.body.textContent).toContain(EN["v4.pick.intro"]);
  });

  it("unticking and ticking keep the focus on the box and say what the list now is", async () => {
    await show();
    await tick(WINTER);
    expect(focusName()).toBe(WINTER);
    expect(said()).toBe(`Unticked: ${WINTER}. 4 paths in all.`);
    await tick(WINTER);
    expect(said()).toBe(`Ticked: ${WINTER}, path 2. 5 paths in all.`);
  });

  it("a full plan says so under the row, with Link beside it; Escape closes the note and the box keeps the focus", async () => {
    await show();
    await tick("Building delays");
    const note = 'Your plan allows up to 5 paths, and you have 5. To add “Building delays”, untick another path, or link it to one you ticked: linked paths count as one.';
    expect(document.querySelector("[data-pick-note]")!.textContent).toContain(note);
    expect(said()).toBe(note);
    expect((named("checkbox", "Building delays") as HTMLInputElement).checked).toBe(false);
    await key("Escape");
    expect(document.querySelector("[data-pick-note]")).toBeNull();
    expect(focusName()).toBe("Building delays");
    await tick("Building delays");
    await button("Link “Building delays” with another path");
    await button(/with “Unproven designs and risk”/u);
    expect(page.plan.paths).toHaveLength(5);
    expect(bandText()).toContain("Building delays");
  });

  it("the note goes when the list changes from outside it (Undo in the page's bar)", async () => {
    await show({ start: pathPlanReduce(pathPlanFromMenu(NUCLEAR_MENU, 5, false), { type: "UNTICK", key: "kp05" }).plan });
    await tick("Unproven designs and risk");
    await tick("Building delays");
    expect(document.querySelector("[data-pick-note]")).not.toBeNull();
    await act(async () => page.act({ type: "UNDO" }));
    expect(document.querySelector("[data-pick-note]")).toBeNull();
  });

  it("Tick the first and Clear all work from the keyboard, and the focus stays on the page", async () => {
    await show({ max: 7 });
    await button("Tick the first 7 paths only");
    expect(page.plan.paths).toHaveLength(7);
    expect(said()).toBe("7 paths in all.");
    await button("Clear all");
    expect(page.plan.paths).toHaveLength(0);
    expect(focusName()).toBe("Whole-system costs");
    expect(document.querySelector('[data-pick-act="clear"]')).toBeNull();
  });

  it("a width the person's plan does not allow is not offered", async () => {
    await show({ max: 3, start: pathPlanFromMenu(NUCLEAR_MENU, 3, true) });
    expect([...document.querySelectorAll("[data-pick-first]")].map((one) => one.textContent)).toEqual(["3"]);
  });

  it("the person's own path is added, named theirs, and removed while it is not ticked", async () => {
    await show({ max: 7 });
    await button(EN["v4.start.own.label"]!);
    expect((document.activeElement as HTMLElement).tagName).toBe("INPUT");
    await type(document.activeElement as HTMLElement, "Fish in the Danube");
    await button(EN["v4.start.own.add"]!);
    expect(focusName()).toBe("Fish in the Danube");
    expect(document.querySelectorAll('[data-pick-row] [data-ai-generated]').length).toBeGreaterThan(0);
    expect((document.activeElement!.closest("[data-pick-row]")!.querySelector(".pk-ti") as HTMLElement).dataset.aiGenerated).toBeUndefined();
    await tick("Fish in the Danube");
    await button("Remove your path “Fish in the Danube”");
    expect(document.body.textContent).not.toContain("Fish in the Danube");
    expect(focusName()).toBe("Jobs in the regions");
    await button(EN["v4.start.own.label"]!);
    await button(EN["v4.start.own.add"]!);
    expect(document.querySelector(".pk-own [role=alert]")!.textContent).toBe(EN["v4.start.refusal.EMPTY"]);
    await key("Escape");
    expect(focusName()).toBe(EN["v4.start.own.label"]);
  });
});

describe("two paths that ask the very same", () => {
  it("the person's own path is refused when the list has it already, whatever its letters and spaces; it says so in the box", async () => {
    await show({ max: 7 });
    await button(EN["v4.start.own.label"]!);
    await type(document.activeElement as HTMLElement, "  falling   PRICES ");
    await button(EN["v4.start.own.add"]!);
    const alert = document.querySelector(".pk-own [role=alert]")!;
    expect(alert.textContent).toBe("This path is already on the list.");
    expect(document.activeElement!.getAttribute("aria-describedby")).toBe(alert.id);
    expect(page.actions).toEqual([]);
  });

  it("Link does not offer a path that asks the very same, nor stands on a path with nothing to be linked with", async () => {
    const two = [1, 2].map((pickNo) => ({ pickNo, title: `Card ${pickNo}`, question: `What of card ${pickNo}?`, own: false }));
    const plan = pathPlanFromPicks(two, false);
    const twin = { ...plan.paths[0]!, key: "p9" };
    await show({ place: "DIG", max: 7, start: { ...plan, paths: [...plan.paths, twin] } });
    await press(document.querySelector<HTMLElement>('[data-pick-row="p1"] [data-pick-act="link"]')!);
    expect([...document.querySelectorAll<HTMLElement>("[data-pick-target]")].map((one) => one.dataset.pickTarget)).toEqual(["p2"]);
    await key("Escape");
    await act(async () => { page.act({ type: "UNTICK", key: "p2" }); });
    await press(document.querySelector<HTMLElement>('[data-pick-row="p1"] [data-pick-act="link"]')!);
    await act(async () => root!.unmount());
    root = null;
    document.body.replaceChildren();
    await show({ place: "DIG", max: 7, start: { ...plan, paths: [plan.paths[0]!, twin] } });
    expect(document.querySelector('[data-pick-act="link"]')).toBeNull();
  });
});

describe("the cost beside the button", () => {
  const linked = (plan: PathPlan): PathPlan["paths"][number] => plan.paths.find((path) => path.linked !== undefined)!;
  const reduced = (plan: PathPlan, ...actions: PathPlanAction[]): PathPlan => actions.reduce((held, action) => pathPlanReduce(held, action).plan, plan);
  const again = async (start: PathPlan, asked: boolean): Promise<string> => {
    await act(async () => root?.unmount());
    document.body.replaceChildren();
    await show({ max: 7, start, ...(asked ? { asked: new Set([pathPlanMembersKey(linked(start))]) } : {}) });
    return document.querySelector("[data-pick-join]")!.textContent!;
  };

  it("is said while an AI would be asked, and not where its words are here already, or on their way", async () => {
    const one = reduced(pathPlanFromMenu(NUCLEAR_MENU, 5, false), { type: "LINK", key: "kp01", withKey: "kp02" });
    const writing = reduced(one, { type: "WRITE_JOINED", key: linked(one).key });
    const failed = reduced(writing, { type: "COMBINE_FAILED", key: linked(writing).key });
    const written = reduced(writing, { type: "COMBINE_WRITTEN", key: linked(writing).key, ...AI });
    const third = reduced(written, { type: "LINK", key: "kp03", withKey: linked(written).key });
    const mine = reduced(written, { type: "SET_JOINED_WORDS", key: linked(written).key, title: "Mine", question: "My words?" });
    const mineThird = reduced(mine, { type: "LINK", key: "kp03", withKey: linked(mine).key });
    for (const [name, plan, line, free] of [["not written", one, "v4.pick.writeCost", null], ["failed", failed, "v4.pick.counts", null],
      ["the AI's, out of date", third, "v4.pick.counts", null], ["the person's, out of date", mineThird, "v4.pick.againReplaces", "This replaces your words."]] as const) {
      const cost = await again(plan, false);
      expect(cost, name).toContain(EN[line]);
      expect(cost, name).not.toContain("This replaces your words.");
      const text = await again(plan, true);
      expect(text, name).not.toContain("quota");
      expect(text.includes("This replaces your words."), name).toBe(free !== null);
      expect(document.querySelector('[data-pick-act="write"],[data-pick-act="again"]'), name).not.toBeNull();
    }
  });
});

describe("linking", () => {
  it("Link makes every other row one target, the overlapping one first; the rest of the list waits; the bar says what to press", async () => {
    await show();
    await button(`Link “${WINTER}” with another path`);
    expect(document.querySelector("#bar")!.textContent).toContain(`Tap the path that goes with “${WINTER}”.`);
    expect(document.querySelector("#bar")!.textContent).toContain("Linking is free. You can take them apart again.");
    expect(focusName()).toBe(`Link “${WINTER}” with “${LESS}”. They overlap.`);
    expect(document.querySelectorAll("[data-pick-target]")).toHaveLength(8);
    expect(named("button", /with “Building delays”/u).getAttribute("aria-label")).toContain("Not ticked yet.");
    expect([...document.querySelectorAll("input[type=checkbox]")].every((box) => box.closest("[inert]") !== null)).toBe(true);
    expect(page.actions).toEqual([]);
  });

  it("Escape, Cancel on the row and Cancel in the bar each give it up, and the focus is back on the row's Link", async () => {
    await show();
    const link = `Link “${WINTER}” with another path`;
    await button(link);
    await key("Escape");
    expect([focusName(), said()]).toEqual([link, "Linking cancelled."]);
    await button(link);
    await button(`Cancel linking “${WINTER}”`);
    expect(focusName()).toBe(link);
    await button(link);
    await act(async () => { const cancel = document.querySelector<HTMLElement>("#bar button")!; cancel.focus(); cancel.click(); });
    expect(focusName()).toBe(link);
    expect(page.actions).toEqual([]);
  });

  it("given up from far down the list, the row's Link is brought back into sight with the focus; a row that was pressed is not moved", async () => {
    const shown: Element[] = [];
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element, how?: boolean | ScrollIntoViewOptions) {
      expect(how).toMatchObject({ block: "nearest" });
      shown.push(this);
    };
    try {
      await show();
      const link = named("button", `Link “${WINTER}” with another path`);
      await press(link);
      [...document.querySelectorAll<HTMLElement>("[data-pick-target]")].at(-1)!.focus();
      shown.length = 0;
      await key("Escape");
      expect(focusName()).toBe(`Link “${WINTER}” with another path`);
      expect(shown).toEqual([document.activeElement]);
      await linkThem();
      await press(document.querySelector<HTMLElement>('[data-pick-act="apart"]')!);
      shown.length = 0;
      await tick(LESS);
      expect(shown).toEqual([]);
    } finally {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  it("the two become one linked path, which takes the focus under a name that says so; nothing is asked of an AI", async () => {
    await show();
    await linkThem();
    const band = document.activeElement as HTMLElement;
    expect(band.getAttribute("role")).toBe("group");
    expect(focusName()).toBe(`Path 3, one path made of ${WINTER} + ${LESS}`);
    expect(bandText()).toContain("2 linked, investigated as one path");
    expect(bandText()).toContain("Write the joined path");
    expect(said()).toBe(`Linked: ${WINTER} + ${LESS} are now one path, number 3. 4 paths in all.`);
    expect(page.actions.map((action) => action.type)).toEqual(["LINK"]);
    expect(bandText()).not.toContain("Overlaps with");
  });

  it("Link one more adds a third, Take out makes it a path of its own with the focus on its Link; two have no Take out", async () => {
    await show();
    await linkThem();
    expect(document.querySelector('[data-pick-act="out"]')).toBeNull();
    await button("Link one more");
    await button(/with “Unproven designs and risk”/u);
    expect(bandText()).toContain("3 linked, investigated as one path");
    await button("Take “Unproven designs and risk” out and make it its own path");
    expect(focusName()).toBe("Link “Unproven designs and risk” with another path");
    expect(said()).toBe("“Unproven designs and risk” is its own path again. 4 paths in all.");
  });

  it("unticking inside a linked path keeps the focus on the same box, now a row of its own", async () => {
    await show();
    await linkThem();
    await tick(WINTER);
    expect(focusName()).toBe(WINTER);
    expect((document.activeElement as HTMLInputElement).checked).toBe(false);
    expect(document.querySelector("[data-pick-band]")).toBeNull();
  });

  it("Take apart gives the rows back, with the focus on the Link of the one whose place it was; the bracket is a pointer's shortcut to it", async () => {
    await show();
    const before = pathPlanRows(page.plan);
    await linkThem();
    const bracket = document.querySelector<HTMLElement>(".pk-bracket")!;
    expect([bracket.tabIndex, bracket.getAttribute("aria-hidden")]).toEqual([-1, "true"]);
    await button(`Take apart ${WINTER} + ${LESS}`);
    expect(focusName()).toBe(`Link “${LESS}” with another path`);
    expect(pathPlanRows(page.plan)).toEqual(before);
  });

  it("a path that holds four of the person's own views says why a fifth cannot be linked, and the linking ends", async () => {
    let plan = pathPlanReduce(pathPlanFromMenu(NUCLEAR_MENU, 5, false), { type: "UNTICK_ALL" }).plan;
    for (const text of ["One", "Two", "Three", "Four", "Five"]) plan = pathPlanReduce(plan, { type: "ADD_OWN_PATH", text, max: 7 }).plan;
    await show({ start: plan, max: 7 });
    await button("Link “One” with another path");
    await button(/with “Two”/u);
    for (const more of ["Three", "Four", "Five"]) {
      await button("Link one more");
      await button(new RegExp(`with “${more}”`, "u"));
    }
    expect(bandText()).toContain("4 linked");
    expect(bandText()).toContain("A path links up to 4 cards or views of your own.");
    expect(said()).toBe("A path links up to 4 cards or views of your own.");
    expect(document.querySelector("[data-pick-linking]")).toBeNull();
  });
});

describe("the joined words", () => {
  const write = async (): Promise<string> => {
    await linkThem();
    await button("Write the joined path");
    return pathPlanRows(page.plan).find((row) => row.kind === "LINKED")!.key;
  };

  it("the button says what it costs before the press; the wait takes the focus; the words that land are read out, marked and editable", async () => {
    await show();
    await linkThem();
    expect(bandText()).toContain("An AI writes the joined path, and you can change it. That counts on your quota.");
    await button("Write the joined path");
    expect(page.actions.filter((action) => action.type === "WRITE_JOINED")).toHaveLength(1);
    expect(focusName()).toBe("The joined path");
    expect(bandText()).toContain("An AI is writing one path from these 2…");
    const linkedKey = pathPlanRows(page.plan).find((row) => row.kind === "LINKED")!.key;
    await act(async () => page.act({ type: "COMBINE_WRITTEN", key: linkedKey, ...AI }));
    expect(focusName()).toBe("The joined path");
    expect(said()).toBe(`Written: ${AI.title}. ${AI.question} You can change it.`);
    expect(bandText()).toContain("Written by an AI. Check it against the paths above, and change anything you like.");
    expect(bandText()).not.toContain("Changed by you.");
    for (const [label, value] of [["Title", AI.title], ["What the AIs will look into", AI.question]] as const) {
      const box = named("textbox", label) as HTMLTextAreaElement;
      expect([box.value, box.dataset.aiGenerated, box.getAttribute("dir")]).toEqual([value, "true", "auto"]);
    }
  });

  it("words the person changes are theirs, keep the focus letter by letter, and Back to the AI's words brings the others", async () => {
    await show();
    const linkedKey = await write();
    await act(async () => page.act({ type: "COMBINE_WRITTEN", key: linkedKey, ...AI }));
    const box = named("textbox", "What the AIs will look into") as HTMLTextAreaElement;
    box.focus();
    await type(box, "Will my flat stay warm?");
    expect(document.activeElement).toBe(box);
    expect(box.dataset.aiGenerated).toBeUndefined();
    expect(bandText()).toContain("Changed by you.");
    expect(bandText()).not.toContain("Written by an AI.");
    await button("Back to the AI's words");
    expect(bandText()).toContain("Written by an AI.");
    expect(bandText()).not.toContain("Changed by you.");
    expect((named("textbox", "What the AIs will look into") as HTMLTextAreaElement).value).toBe(AI.question);
    expect([focusName(), said()]).toEqual(["The joined path", "The AI's words are back."]);
    await type(named("textbox", "Title"), "My flat in winter");
    expect(bandText()).toContain("Changed by you.");
    expect(bandText()).not.toContain("Written by an AI.");
  });

  it("a path linked after the words were written: the note says which, both ways on work, and replacing the person's words is said before the press", async () => {
    await show();
    const linkedKey = await write();
    await act(async () => page.act({ type: "COMBINE_WRITTEN", key: linkedKey, ...AI }));
    await button("Link one more");
    await button(/with “Unproven designs and risk”/u);
    expect(bandText()).toContain('“Unproven designs and risk” was linked after this was written, so these words may miss it.');
    expect(bandText(), "out of date, they are the AI's all the same").toContain("Written by an AI.");
    expect(said()).toMatch(/The joined path is out of date\.$/u);
    expect(bandText()).toContain("That counts on your quota.");
    expect(bandText()).not.toContain("replaces your words");
    await button("Keep these words");
    expect(bandText()).not.toContain("was linked after this was written");
    expect([focusName(), said()]).toEqual(["The joined path", "Kept as your words."]);
    // Kept, and not a letter changed: they are what the AI wrote.
    expect(bandText()).toContain("Written by an AI.");
    expect(bandText()).not.toContain("Changed by you.");
    const title = named("textbox", "Title") as HTMLTextAreaElement;
    expect(title.dataset.aiGenerated).toBe("true");
    // A real change of a letter is theirs, and only that; the AI's very words typed back are the AI's again, and still kept.
    await type(title, `${AI.title}!`);
    expect(bandText()).toContain("Changed by you.");
    expect(bandText()).not.toContain("Written by an AI.");
    expect(title.dataset.aiGenerated).toBeUndefined();
    await type(title, AI.title);
    expect(bandText()).toContain("Written by an AI.");
    expect(bandText()).not.toContain("Changed by you.");
    expect(bandText()).not.toContain("was linked after this was written");
    expect(title.dataset.aiGenerated).toBe("true");
    await button("Link one more");
    await button(/with “Whole-system costs”/u);
    expect(bandText()).toContain("That counts on your quota and replaces your words.");
    await button("Write it again");
    expect(bandText()).toContain("An AI is writing one path from these 4…");
  });

  it("Write it again over the person's words fails: the box says so, with their words in it, and it is read out", async () => {
    await show();
    const linkedKey = await write();
    await act(async () => page.act({ type: "COMBINE_WRITTEN", key: linkedKey, ...AI }));
    await type(named("textbox", "Title"), "My weeks");
    await button("Link one more");
    await button(/with “Unproven designs and risk”/u);
    const before = bandText();
    await button("Write it again");
    await act(async () => page.act({ type: "COMBINE_FAILED", key: linkedKey }));
    expect(before).not.toContain("could not write it");
    expect(bandText()).toContain("The AI could not write it this time. Your words are kept.");
    expect(bandText()).not.toContain("It tries again when you start");
    expect(said()).toBe("The AI could not write it this time. Your words are kept.");
    expect((named("textbox", "Title") as HTMLTextAreaElement).value).toBe("My weeks");
    named("button", "Write it again");
    await type(named("textbox", "Title"), "My week");
    expect(bandText()).not.toContain("could not write it");
  });

  it("a writing taken back with Undo, or stopped, is not told as words out of date; the person's own that are, are", async () => {
    await show();
    await linkThem();
    for (const back of [{ type: "UNDO" }, { type: "COMBINE_FAILED", key: "", quiet: true }] as const) {
      await button("Write the joined path");
      const key = pathPlanRows(page.plan).find((row) => row.kind === "LINKED")!.key;
      const asked = said();
      await act(async () => page.act(back.type === "UNDO" ? back : { ...back, key }));
      expect(bandText()).toContain("Write the joined path");
      expect(said()).toBe(asked);
    }
    const linkedKey = await (async () => { await button("Write the joined path"); return pathPlanRows(page.plan).find((row) => row.kind === "LINKED")!.key; })();
    await act(async () => page.act({ type: "COMBINE_WRITTEN", key: linkedKey, ...AI }));
    await button("Link one more");
    await button(/with “Unproven designs and risk”/u);
    await button("Write it again");
    await act(async () => page.act({ type: "UNDO" }));
    expect(said()).toBe("The joined path is out of date.");
  });

  it("two linked paths that both hold the person's words: linked, both are in the boxes", async () => {
    await show({ max: 7 });
    const own = async (title: string, question: string): Promise<void> => {
      const row = pathPlanRows(page.plan).filter((one) => one.kind === "LINKED").at(-1)!;
      await act(async () => {
        page.act({ type: "WRITE_JOINED", key: row.key });
        page.act({ type: "COMBINE_WRITTEN", key: row.key, ...AI });
        page.act({ type: "SET_JOINED_WORDS", key: row.key, title, question });
      });
    };
    await act(async () => { page.act({ type: "LINK", key: "kp01", withKey: "kp02" }); });
    await own("My costs", "What will I pay?");
    await act(async () => { page.act({ type: "LINK", key: "kp04", withKey: "kp05" }); });
    await own("My risks", "What can go wrong here?");
    await press([...document.querySelectorAll<HTMLElement>('[data-pick-act="more"]')][0]!);
    await press(document.querySelector<HTMLElement>("[data-pick-group] [data-pick-target], [data-pick-group] > .pk-over")!);
    expect(document.querySelectorAll("[data-pick-band]")).toHaveLength(1);
    expect((named("textbox", "Title") as HTMLTextAreaElement).value).toBe("My risks + My costs");
    expect((named("textbox", "What the AIs will look into") as HTMLTextAreaElement).value).toBe("What can go wrong here?\nWhat will I pay?");
  });

  it("no words came: it is read out, with Try again and Write it myself, which goes to the title", async () => {
    await show();
    const linkedKey = await write();
    await act(async () => page.act({ type: "COMBINE_FAILED", key: linkedKey }));
    expect(said()).toBe(EN["v4.pick.failed"]);
    named("button", "Try again");
    await button("Write it myself");
    expect(focusName()).toBe("Title");
  });

  it("Start with an empty box: the box takes the focus and says what to do, until there are words", async () => {
    await show();
    const linkedKey = await write();
    await act(async () => page.act({ type: "COMBINE_WRITTEN", key: linkedKey, ...AI }));
    await type(named("textbox", "Title"), " ");
    await act(async () => page.checkStart());
    const box = named("textbox", "Title");
    expect(document.activeElement).toBe(box);
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(box.getAttribute("aria-describedby")!)!.textContent).toBe(EN["v4.pick.empty"]);
    await type(box, "Mine");
    expect(box.getAttribute("aria-invalid")).toBeNull();
  });
});

describe("in a dig, and in Romanian", () => {
  it("a dig's cards have their own sentence, no Tick the first and no box for a path", async () => {
    await show({ place: "DIG", max: 7, start: pathPlanFromPicks([1, 2, 3].map((pickNo) => ({ pickNo, title: `Card ${pickNo}`, question: `What of card ${pickNo}?`, own: false })), false) });
    expect(document.body.textContent).toContain(EN["v4.pick.digIntro"]);
    expect(document.querySelector("[data-pick-first]")).toBeNull();
    expect(document.querySelector(".pk-own")).toBeNull();
    await button("Link “Card 1” with another path");
    await button(/with “Card 3”/u);
    expect(bandText()).toContain("2 linked, investigated as one path");
  });

  it("every sentence shown has its Romanian: no key and no English on the way through", async () => {
    await show({ locale: "ro" });
    await button(`Legați „${WINTER}” cu altă cale`);
    await button(new RegExp(`cu „${LESS}”`, "u"));
    await button(RO["v4.pick.write"]!);
    const linkedKey = pathPlanRows(page.plan).find((row) => row.kind === "LINKED")!.key;
    await act(async () => page.act({ type: "COMBINE_FAILED", key: linkedKey }));
    expect(bandText()).toContain("2 legate, cercetate ca o singură cale");
    expect(bandText()).toContain(RO["v4.pick.failed"]);
    expect(document.body.innerHTML).not.toMatch(/v4\.(?:pick|start)\./u);
    expect(said()).not.toMatch(/\b(?:the|path|Linked)\b/u);
  });
});

describe("the list's looks", () => {
  const css = readFileSync(resolve("apps/ui/app/design/screens/10-ask.css"), "utf8");
  const mine = css.slice(css.indexOf("/* The ticked list (V4PathPicker)"));

  it("takes places by start and end, keeps 44 px targets, and moves only for people who did not ask for less motion", () => {
    expect(mine).not.toMatch(/(?:margin|padding|border)-(?:left|right)|(?:^|[;{\s])(?:left|right):/u);
    expect(mine).toContain(".pk .btn{height:auto;min-height:44px");
    const still = mine.replace(/@media \(prefers-reduced-motion:no-preference\)\{[\s\S]*?\n\}/u, "");
    expect(still).not.toMatch(/animation/u);
    expect(mine).toContain("@media (prefers-reduced-motion:reduce){.pk-card,.pk-box{transition:none}}");
  });
});
