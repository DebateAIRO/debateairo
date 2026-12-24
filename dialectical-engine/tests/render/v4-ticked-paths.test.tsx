// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { V4TickedPaths } from "../../apps/ui/components/v4/V4TickedPaths.js";
import { pathPlanFromMenu, pathPlanMembersKey, pathPlanReduce, pathPlanRows, type PathPlan, type PathPlanAction } from "../../apps/ui/lib/v4/pathPlan.js";
import { NUCLEAR_MENU } from "../support/v4-start-menu.js";

/*
 * What the bar says of the ticked list: a mark for each path and each place left, the room there is, the paths by name with the
 * linked ones together, and the one line to know before Start. The plan is the real one; its texts are made up.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const catalogOf = (locale: string) => JSON.parse(readFileSync(resolve(`apps/ui/messages/${locale}/v4.json`), "utf8")) as Record<string, string>;
const START = pathPlanFromMenu(NUCLEAR_MENU, 5, false);
const reduced = (plan: PathPlan, ...actions: PathPlanAction[]): PathPlan => actions.reduce((held, action) => pathPlanReduce(held, action).plan, plan);
const linkedKey = (plan: PathPlan): string => pathPlanRows(plan).find((row) => row.kind === "LINKED")!.key;
const TITLES = START.paths.map((path) => path.title);
const ONE_LINK = reduced(START, { type: "LINK", key: "kp01", withKey: "kp02" });
const WRITTEN = reduced(ONE_LINK, { type: "WRITE_JOINED", key: linkedKey(ONE_LINK) },
  { type: "COMBINE_WRITTEN", key: linkedKey(ONE_LINK), title: "Bills and dark weeks", question: "What would people pay?", combineRef: "cmb.sig" });
const WRITES = "The joined path is written when you start. That counts on your quota.";

let root: Root | null = null;
let host: HTMLDivElement;
async function show(plan: PathPlan, max = 7, locale: "en" | "ro" = "en", asked: ReadonlySet<string> = new Set()): Promise<void> {
  if (root === null) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(<V4TickedPaths plan={plan} max={max} asked={asked} catalog={catalogOf(locale)} locale={locale} />));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
});
const said = (): string | null => host.querySelector(".a4StartBarGet")?.textContent ?? null;
const room = (): string => host.querySelector(".pk-pips")!.textContent!;
const note = (): string => host.querySelector('[role="status"]')!.textContent!;
const pips = (): string[] => [...host.querySelectorAll(".pk-pips i")].map((one) => `${one.className}${one.childElementCount === 0 ? "" : one.childElementCount}`);

describe("the ticked list, said in the bar", () => {
  it("every ticked path by its name, and the room left", async () => {
    await show(START);
    expect(said()).toBe(`You will investigate 5 paths: ${TITLES.join(", ")}.`);
    expect(room()).toBe("room for 2 more");
    expect(note()).toBe("");
    expect(pips()).toEqual(["", "", "", "", "", "e", "e"]);
  });

  it("linked paths are named together and count as one; the line says the joined path is written at Start, and counts", async () => {
    await show(ONE_LINK, 5);
    expect(said()).toBe(`You will investigate 4 paths: ${TITLES[0]} + ${TITLES[1]} together, ${TITLES.slice(2).join(", ")}.`);
    expect(room()).toBe("room for 1 more");
    expect(note()).toBe(WRITES);
    expect(pips()).toEqual(["j2", "", "", "", "e"]);
  });

  it("the line counts every joined path Start would ask for: not one an AI has written or is writing, nor the person's own words; an AI's words for other paths, yes", async () => {
    const two = reduced(ONE_LINK, { type: "LINK", key: "kp03", withKey: "kp04" });
    await show(two);
    expect(note()).toBe("2 joined paths are written when you start. That counts on your quota.");
    await show(WRITTEN);
    expect(note()).toBe("");
    await show(reduced(ONE_LINK, { type: "WRITE_JOINED", key: linkedKey(ONE_LINK) }));
    expect(note()).toBe("");
    const third = reduced(WRITTEN, { type: "LINK", key: "kp03", withKey: linkedKey(WRITTEN) });
    await show(third);
    expect(note()).toBe(WRITES);
    await show(reduced(WRITTEN, { type: "SET_JOINED_WORDS", key: linkedKey(WRITTEN), title: "Mine", question: "My words?" }, { type: "LINK", key: "kp03", withKey: linkedKey(WRITTEN) }));
    expect(note()).toBe("");
  });

  it("nothing is said of a joined path whose words are here already, or on their way: Start asks for none of them", async () => {
    const two = reduced(ONE_LINK, { type: "LINK", key: "kp03", withKey: "kp04" });
    const linked = two.paths.filter((path) => path.linked !== undefined).map(pathPlanMembersKey);
    expect(linked).toHaveLength(2);
    await show(two, 7, "en", new Set([linked[0]!]));
    expect(note()).toBe(WRITES);
    await show(two, 7, "en", new Set(linked));
    expect(note()).toBe("");
  });

  it("full, too many, and none: what to do is the line, and no sentence of paths", async () => {
    await show(START, 5);
    expect(room()).toBe("all 5 places are taken");
    await show(START, 3);
    expect(room()).toBe("2 too many");
    expect(note()).toBe("Your plan allows up to 3. To start, untick 2 or link some together.");
    expect(said()).toBeNull();
    expect(pips()).toEqual(["", "", "", "x", "x"]);
    await show(reduced(START, { type: "UNTICK_ALL" }), 3);
    expect(room()).toBe("room for 3 more");
    expect(note()).toBe("Nothing ticked yet. Tick at least one path to start.");
    expect(said()).toBeNull();
    await show(reduced(START, { type: "TICK_FIRST", count: 3 }, { type: "UNTICK", key: "kp03" }, { type: "UNTICK", key: "kp02" }), 3);
    expect(said()).toBe(`You will investigate 1 path: ${TITLES[0]}.`);
  });

  it("the marks are drawn, not read out: the words beside them say the same; an AI's title carries the AI mark, the person's does not", async () => {
    await show(reduced(START, { type: "ADD_OWN_PATH", text: "Fish in the Danube", max: 7 }));
    expect(host.querySelector(".pk-pips > span")!.getAttribute("aria-hidden")).toBe("true");
    const names = [...host.querySelectorAll<HTMLElement>(".a4StartBarGet [dir=auto]")];
    expect(names).toHaveLength(6);
    expect(names.filter((one) => one.hasAttribute("data-ai-generated"))).toHaveLength(5);
    expect(names.at(-1)!.textContent).toBe("Fish in the Danube");
    expect(names.at(-1)!.hasAttribute("data-ai-generated")).toBe(false);
  });

  it("in Romanian", async () => {
    await show(ONE_LINK, 5, "ro");
    expect(said()).toBe(`Veți cerceta 4 căi: ${TITLES[0]} + ${TITLES[1]} împreună, ${TITLES.slice(2).join(", ")}.`);
    expect(room()).toBe("mai este loc pentru una");
    expect(note()).toBe("Calea unită se scrie când porniți. Acest pas se scade din cotă.");
    await show(START, 4, "ro");
    expect(room()).toBe("una în plus");
    expect(note()).toBe("Planul dumneavoastră permite cel mult 4. Ca să începeți, debifați una sau legați unele între ele.");
  });
});
