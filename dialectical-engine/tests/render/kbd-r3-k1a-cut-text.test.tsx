// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { V4NotStarted } from "../../apps/ui/components/v4/V4NotStarted.js";

/*
 * Keyboard audit round 2, wave 3 (2026-11-12), CSS-7 (V4A-19), the V4 parts: text cut short whose whole words lived only in
 * a `title` tooltip, which a keyboard can never open.
 *  - "Not started yet" (V4NotStarted): the saved question is held to two lines; while its line holds the keyboard's ring
 *    (Pick up or Delete), the whole question shows. A screen reader already has it: the question is the line's text and
 *    describes both buttons.
 * jsdom computes no style, so the rules are read as text.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const read = (file: string): string => readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/debates", file), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "");
const LONG = "Should a small town in the hills build a new road through the old forest when the people who live there disagree about the jobs, the noise, the animals and the cost of keeping it up for thirty years?";

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});
async function mount(node: React.ReactNode): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  return host;
}

describe("CSS-7: cut-off V4 text shows whole without a pointer", () => {
  // Wave-3 fix round (A4 iii): every question in the list shows whole while the ring is anywhere in it, so moving down the
  // list does not grow one line and shrink another under the person's focus.
  it("Not started yet: every question shows whole while the keyboard's ring is anywhere in the list", () => {
    // The redesign (2026-11-28): the ask page's rules are in app/design/screens/10-ask.css; the question is the design's .ak-q2.
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/10-ask.css"), "utf8");
    expect(css).not.toMatch(/\.a4NotStartedItem:has\(:focus-visible\)/);
    // V 2026-12-14 (finding 26, "two lines that fade"): the question is held to two lines by its own part (V4TitleFade, app.css
    // .tf), the second fading out. The rule lets that part grow to its words and takes the fade away.
    const rule = /\.a4NotStartedList:has\(:focus-visible\) \.tf\s*\{([^}]*)\}/.exec(css);
    expect(rule, "the unclamp rule").not.toBeNull();
    expect(rule![1]).toMatch(/max-height:\s*none/);
    expect(rule![1]).toMatch(/(?:^|;)mask-image:\s*none/);
    expect(css).not.toMatch(/\.a4NotStartedList:has\(:focus-visible\) \.ak-q2/);
  });

  it("Not started yet: a screen reader gets the whole question as the line's text and the buttons' description", async () => {
    await mount(<V4NotStarted
      items={[{ id: "q1", question: LONG, saved_at: "2026-11-01T10:00:00Z" } as never]}
      locale="en"
      catalog={{}}
      onPickUp={() => undefined}
      onDelete={() => undefined}
    />);
    const line = host!.querySelector<HTMLElement>(".a4NotStartedQuestion")!;
    expect(line.textContent).toBe(LONG);
    expect(line.getAttribute("aria-hidden")).toBeNull();
    for (const button of host!.querySelectorAll("button")) expect(button.getAttribute("aria-describedby")).toBe(line.id);
  });
});
