// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { V4LevelTabs } from "../../apps/ui/components/v4/V4LevelTabs";
import { V4LevelText } from "../../apps/ui/components/v4/V4LevelText";
import { rulesFor, stylesheet } from "./kbd-r4-e-css.js";

/*
 * The level choice on the ask page (owner, 28 Dec 2026, draft A "without the button depth"): one flat key glides to the level
 * picked, and the level's sentence stands on a plate under it. The sentence used to be swapped in one frame, small and grey over
 * the threads; now the old words fade, the new ones settle in reading order, and nothing below them moves.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LEVELS = ["plain", "background", "expert"] as const;
type Level = (typeof LEVELS)[number];
const WORDS: Record<Level, string> = {
  plain: "The answer and its main points.", background: "A fuller answer, and how sure the AIs are.", expert: "The most detail: the reasons behind each point."
};
let root: Root | null = null, host: HTMLDivElement | null = null;
const show = async (value: Level, words: Record<Level, string> = WORDS): Promise<void> => {
  if (host === null) { host = document.createElement("div"); document.body.append(host); root = createRoot(host); }
  await act(async () => root!.render(<V4LevelText options={LEVELS} value={value} textOf={(level) => words[level]} />));
};
afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); root = null; host = null; });

const said = (): Element => host!.querySelector(".a4AskSample")!;
const drawn = (): Element => host!.querySelector(".a4LvSay")!;

describe("the level's sentence", () => {
  it("is read out whole, from one place that stays: the drawn words are hidden from screen readers", async () => {
    await show("plain");
    const place = said();
    expect(place.textContent).toBe(WORDS.plain);
    expect(place.getAttribute("aria-live")).toBe("polite");
    expect(drawn().closest("[aria-hidden=true]")).not.toBeNull();
    await show("expert");
    expect(said()).toBe(place);
    expect(place.textContent).toBe(WORDS.expert);
  });

  it("stands still when the page opens, and settles word by word once a level is picked, as the old one fades", async () => {
    await show("plain");
    expect(drawn().textContent).toBe(WORDS.plain);
    expect(host!.querySelector(".a4LvPlate")!.hasAttribute("data-moved")).toBe(false);
    expect(host!.querySelector(".a4LvGone")).toBeNull();
    await show("expert");
    expect(host!.querySelector(".a4LvPlate")!.hasAttribute("data-moved")).toBe(true);
    expect(host!.querySelector(".a4LvGone")!.getAttribute("data-text")).toBe(WORDS.plain);
    expect(drawn().textContent).toBe(WORDS.expert);
    const words = [...drawn().querySelectorAll<HTMLElement>(".a4LvW")];
    expect(words.map((word) => word.textContent)).toEqual(WORDS.expert.split(" "));
    expect(words.map((word) => word.style.getPropertyValue("--i"))).toEqual(words.map((_, i) => String(i)));
  });

  it("each pick draws new words, so each pick plays", async () => {
    await show("plain");
    await show("expert");
    const first = drawn();
    await show("background");
    expect(drawn()).not.toBe(first);
    expect(host!.querySelector(".a4LvGone")!.getAttribute("data-text")).toBe(WORDS.expert);
  });

  it("keeps the room of the longest sentence, with no second copy of the words in the page's text", async () => {
    await show("plain");
    expect([...host!.querySelectorAll(".a4LvHold")].map((hold) => hold.getAttribute("data-text"))).toEqual(LEVELS.map((level) => WORDS[level]));
    expect(host!.textContent).not.toContain(WORDS.expert);
  });

  it("a language that writes without spaces settles as one piece, so its lines still break where they should", async () => {
    await show("plain", { ...WORDS, plain: "更完整的答案、AI 有多确定，以及每个要点的依据从何而来。" });
    expect(drawn().querySelector(".a4LvW")).toBeNull();
    expect(drawn().textContent).toBe("更完整的答案、AI 有多确定，以及每个要点的依据从何而来。");
  });
});

describe("the pointer from the plate to the level picked", () => {
  it("is part of the row and is not read out", async () => {
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<V4LevelTabs options={LEVELS} value="plain" name="l" gold="expert" labelOf={(level) => level} onPick={vi.fn()} />));
    expect(host.querySelector(".a4AskLevelRow > .lvTip")?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("how it is drawn (read as text)", () => {
  const css = stylesheet("design/screens/10-ask.css");
  const body = (selector: string, at?: string): string => rulesFor(css, selector, at).map((rule) => rule.body).join(";");

  it("the sentence is 18px in full ink on a plate", () => {
    expect(body(".a4LvSays")).toContain("font-size:1.125rem");
    expect(body(".a4LvSays")).toContain("color:var(--ink)");
    expect(body(".a4LvPlate")).toContain("background:var(--surface)");
  });

  it("the key is flat: 56px, one colour, no shadow", () => {
    expect(body(".ak-level .a4AskLevelChip")).toContain("min-height:56px");
    expect(body(".lvFill")).toContain("background:var(--ink)");
    expect(body(".lvThumb")).not.toMatch(/shadow/u);
    expect(body(".ak-level .a4AskLevelRow")).not.toMatch(/shadow/u);
  });

  it("words move by opacity, transform and blur only, and only after a pick", () => {
    expect(body(".a4LvPlate[data-moved] .a4LvW")).toContain("animation:a4LvSettle");
    expect(body(".a4LvW")).not.toContain("animation");
    expect(css).toMatch(/@keyframes a4LvSettle\{from\{opacity:0;transform:translateY\(7px\);filter:blur\(3px\)\}\}/u);
  });

  it("with less motion asked for, the new sentence is simply there", () => {
    expect(body(".a4LvPlate[data-moved] .a4LvW", "prefers-reduced-motion")).toContain("animation:none");
    expect(body(".a4LvGone", "prefers-reduced-motion")).toContain("display:none");
  });
});
