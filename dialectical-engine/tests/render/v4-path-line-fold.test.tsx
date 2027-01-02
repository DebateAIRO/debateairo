// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { V4MapTree, V4PathCard } from "../../apps/ui/components/v4/V4MapTree.js";
import { lineFitsFrom } from "../../apps/ui/components/v4/V4PathLineFold.js";
import type { TrustCounts, V4Branch, V4Map, V4Path } from "../../apps/ui/lib/v4/types.js";
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };

/*
 * V 2026-12-07 (canvas option A with its animation): a path card's line stops after four lines and fades out; "Read it all" opens
 * the rest. The button cannot sit inside the card's own button, so it is laid over the room the line keeps under it. A line that
 * fits has no fade, no room and no button. The whole line stays in the page for a screen reader.
 * V 2026-12-14 (design B, "On the fold"): the button is the card's fold line, a rule with the words and an arrow in its middle; both
 * labels share one spot so the words slide in place, and the one not shown is left out of the button's name.
 */

const catalog = v4English as Readonly<Record<string, string>>;
const none: TrustCounts = { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 };
const LONG = "There is no credible date at which you can say when we reach a better future or when it becomes too late, so you should not rely on a calendar. "
  + "It is more useful to follow signals you can check now and to look for rules both sides can accept, even when trust is thin.";

const path = (id: string, line: string, extra: Partial<V4Path> = {}): V4Path => ({
  id, fate: "HELD_UP", line, title: { text: `Path ${id}`, theirs: false }, points: [], counts: none, unchecked: 0, open: [], ...extra
});

function buildMap(paths: readonly V4Path[]): V4Map {
  return {
    runId: "run-1", answerId: "answer-1", answerVersion: 1, question: "When does it get too late?", headline: "No date", summary: "Signals.",
    confidence: "", why: [], sections: [], paths: [...paths], points: [], open: [], counts: none, unchecked: 0, wouldChange: null,
    objections: [], storyState: "READY", fallbackText: null, wouldChangeAlt: null, reservation: false
  };
}

function tree(map: V4Map): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(
    <V4MapTree map={map} digs={[]} selected="root" changed={new Set()} picked={new Set()} onSelect={() => {}} onTogglePick={() => {}} catalog={catalog} />
  );
  return container;
}

describe("a path card's long line folds to four lines", () => {
  it("a long line: folded, faded, its room under it, and a Read it all button beside the card's button that controls it", () => {
    const root = tree(buildMap([path("a", LONG)]));
    const line = root.querySelector<HTMLElement>(".m4PathCardLine")!;
    expect(line.classList.contains("m4PathLine")).toBe(true);
    expect(line.classList.contains("m4PathLineFaded")).toBe(true);
    expect(line.textContent).toBe(LONG);
    expect(line.nextElementSibling?.matches(".m4LineRoom[aria-hidden='true']")).toBe(true);
    const toggle = root.querySelector<HTMLButtonElement>("button.m4LineToggle")!;
    const shown = toggle.querySelector<HTMLElement>(".m4LineTab .m4LineWords > .m4LineAll")!;
    const hidden = toggle.querySelector<HTMLElement>(".m4LineTab .m4LineWords > .m4LineLess")!;
    expect(shown.textContent).toBe(catalog["v4.paths.lineAll"]);
    expect(shown.getAttribute("aria-hidden")).toBeNull();
    expect(hidden.textContent).toBe(catalog["v4.paths.lineLess"]);
    expect(hidden.getAttribute("aria-hidden")).toBe("true");
    expect(toggle.querySelector(".m4LineTab > svg")).not.toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe(line.id);
    // Never inside the card's own button: beside it, in the card's box, as a row under its path on the map's keys.
    expect(toggle.closest(".m4MapPath")).toBeNull();
    expect(toggle.parentElement?.querySelector(":scope > button.m4MapPath")).not.toBeNull();
    expect(toggle.dataset.row).toBe("line:a");
    expect(toggle.dataset.parent).toBe("path:a");
  });

  it("a chosen path's card folds its line the same way, the button beside the card's own button", () => {
    const branch: V4Branch = {
      order: 1, title: "Path c", question: "Is it c?", author: "AI", tag: null, viewpoints: [], state: "ARGUED", answerSoFar: null, summary: null,
      whatChanged: [], view: null, trust: null, progress: null
    };
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(
      <V4PathCard path={path("c", LONG, { branch })} selected={false} changed={false} phase="ANSWER" running={false} compact={false}
        onSelect={() => {}} catalog={catalog} locale="en" />
    );
    const card = container.querySelector<HTMLElement>("[data-path-card='c']")!;
    const line = card.querySelector<HTMLElement>(".mp-cbMain .m4PathCardLine.m4PathLineFaded")!;
    expect(line.textContent).toBe(LONG);
    const toggle = card.querySelector<HTMLButtonElement>(":scope > button.m4LineToggle")!;
    expect(toggle.getAttribute("aria-controls")).toBe(line.id);
    expect(toggle.closest(".mp-cbMain")).toBeNull();
  });

  it("a short line keeps its four-line box but has no fade, no room and no button", () => {
    const root = tree(buildMap([path("b", "A short line that fits.")]));
    const line = root.querySelector<HTMLElement>(".m4PathCardLine")!;
    expect(line.classList.contains("m4PathLineFaded")).toBe(false);
    expect(root.querySelector(".m4LineRoom")).toBeNull();
    expect(root.querySelector(".m4LineToggle")).toBeNull();
  });

  it("the page the server draws has the row and the button of a line four lines of the map's column cannot hold, before it is measured", () => {
    // 150 letters: past what fits, and it used to wait for the measure (up to 180), so the card grew by the row once live.
    expect(tree(buildMap([path("d", "a mill by the sea ".repeat(9).slice(0, 150))])).querySelector(".m4LineRoom")).not.toBeNull();
    expect(tree(buildMap([path("d", "a mill by the sea ".repeat(9).slice(0, 110))])).querySelector(".m4LineRoom")).toBeNull();
    // A laptop's column is narrower: 120 letters do not fit there, and may on a wider map.
    const medium = buildMap([path("d", "a mill by the sea ".repeat(9).slice(0, 120))]);
    const drawn = (fold: boolean) => renderToStaticMarkup(
      <V4MapTree map={medium} digs={[]} selected="root" changed={new Set()} picked={new Set()} onSelect={() => {}} onTogglePick={() => {}} catalog={catalog} fold={fold} />
    );
    expect(drawn(true)).toContain("m4LineToggle");
    expect(drawn(false)).not.toContain("m4LineToggle");
    // A Japanese letter takes the room of two.
    expect(tree(buildMap([path("d", "\u98a8".repeat(80))])).querySelector(".m4LineToggle")).not.toBeNull();
  });

  it("the stylesheet folds to four lines, animates the height and the fade, and keeps still for reduced motion", () => {
    const css = readFileSync(resolve(__dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8");
    expect(css).toMatch(/\.m4PathLine\{[^}]*max-height:4lh[^}]*transition:max-height[^}]*--m4fade/);
    // Browsers without the lh unit drop the lh value: an em value of the same height comes first, so the line still folds there.
    expect(css).toMatch(/\.m4PathLine\{[^}]*max-height:5\.8em;max-height:4lh;/);
    // The em value is counted in .sm's line-height: if it changes, it must change with it.
    const app = readFileSync(resolve(__dirname, "../../apps/ui/app/design/app.css"), "utf8");
    expect(app).toMatch(/\n\.sm\{font-size:\.875rem;line-height:1\.45\}/);
    // B: a long line's mask fades its last line and a half to 22%, the depth a registered length so it animates.
    expect(css).toMatch(/@property --m4fade\{syntax:"<length>"/);
    expect(css).toMatch(/\.m4PathLine\[data-line-open\]\{[^}]*mask-image:linear-gradient\(to bottom,#000 calc\(100% - var\(--m4fade\)\),rgba\(0,0,0,\.22\)\)/);
    expect(css).toMatch(/\.m4PathLineFaded\{--m4fade:2\.2em\}/);
    expect(css).toMatch(/\.m4LineRoom\{display:block;height:20px\}/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\{\.m4PathLine[^}]*transition:none/);
  });

  it("the fold line is laid over the card, never laid out as one of its rows", () => {
    const css = readFileSync(resolve(__dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8");
    const app = readFileSync(resolve(__dirname, "../../apps/ui/app/design/app.css"), "utf8");
    // app.css makes every button in a card position:relative with a selector worth one class, one pseudo-class and one type
    // (0,2,1). The fold line's own rule must be worth more, or the button sits in the card's flow: as wide as the card, out of it
    // on the right, and an empty band left at its foot (the bug V saw on 2026-12-14).
    expect(app).toMatch(/\n\.card :is\(button,a,label\):not\(\.cardLink\)\{position:relative;z-index:1\}/);
    expect(css).toMatch(/\n:is\(\.card\.mp-cb,\.m4PathCardHost\) > \.m4LineToggle\{position:absolute;[^}]*height:44px/);
    // Its two ends line up with the text: the card's 18 px padding inside the card, plus its 1 px border from a host outside it.
    expect(css).toMatch(/\n\.card\.mp-cb > \.m4LineToggle\{inset-inline:18px\}/);
    expect(css).toMatch(/\n\.m4PathCardHost > \.m4LineToggle\{inset-inline:19px\}/);
    expect(css).not.toMatch(/\n\.m4LineToggle\{[^}]*position:/);
    // A page the server draws has the button on its row from the first paint (the row names an anchor, each card its own), not at the
    // card's foot until the browser has measured the row: it stood 164 px too low there and jumped up. 12 px: half of 44 less 20.
    expect(css).toMatch(/@supports \(anchor-scope:--m4room\)\{\s*:is\(\.card\.mp-cb,\.m4PathCardHost\)\{anchor-scope:--m4room\}\s*\.m4LineRoom\{anchor-name:--m4room\}/);
    expect(css).toMatch(/> \.m4LineToggle\{bottom:max\(0px,calc\(anchor\(--m4room bottom,12px\) - 12px\)\)\}/);
  });

  it("the keyboard's ring goes round the words, never round the whole strip", () => {
    const css = readFileSync(resolve(__dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8");
    // The button is one of the map's roving rows, so the rows' ring (0,3,0) would draw round all 44 px of it, across the text
    // above. The strip's own rule is worth more (0,4,0) and draws nothing; the ring moves to the words, in the rows' own style.
    expect(css).toMatch(/\n\.m4MapCanvas \[data-rove\]:focus-visible,\.m4OutTree \[data-rove\]:focus-visible\{outline:3px solid var\(--ink\)/);
    expect(css).toMatch(/\n:is\(\.card\.mp-cb,\.m4PathCardHost\) > \.m4LineToggle:focus-visible\{outline:none\}\n:is\(\.card\.mp-cb,\.m4PathCardHost\) > \.m4LineToggle:focus-visible\{box-shadow:none\}/);
    expect(css).toMatch(/\n\.m4LineToggle:focus-visible \.m4LineTab\{outline:2px solid var\(--pro\)/);
    expect(css).toMatch(/\n:is\(\.m4MapCanvas,\.m4OutTree\) \.m4LineToggle:focus-visible \.m4LineTab\{outline:3px solid var\(--ink\);outline-offset:2px;box-shadow:0 0 0 2px var\(--surface\)\}/);
  });

  it("both labels exist in every language", () => {
    const dir = resolve(__dirname, "../../apps/ui/messages");
    for (const locale of readdirSync(dir)) {
      const messages = JSON.parse(readFileSync(resolve(dir, locale, "v4.json"), "utf8")) as Record<string, string>;
      expect(messages["v4.paths.lineAll"]?.length, `${locale} lineAll`).toBeGreaterThan(0);
      expect(messages["v4.paths.lineLess"]?.length, `${locale} lineLess`).toBeGreaterThan(0);
    }
  });
});

describe("a laptop's tree before its lines are measured", () => {
  // The column holds about 195 letters below 1200 px (two cards side by side), 90 from there, and more with every step to 1366 px.
  it("names the window's width from which a line fits, and the stylesheet leaves its row and button out there", () => {
    expect([80, 95, 110, 120, 135, 180, 250].map(lineFitsFrom)).toEqual([null, "1240", "1280", "1320", "1366", "1440", "never"]);
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8");
    for (const from of ["1240", "1280", "1320", "1366"]) {
      expect(css).toContain(`@media (min-width:${from}px) and (max-width:1439.98px){:is(.m4LineRoom,.card > .m4LineToggle,.m4PathCardHost > .m4LineToggle)[data-line-fits="${from}"]{display:none}`);
    }
    expect(css).toContain('@media (min-width:1100px) and (max-width:1199.98px){:is(.m4LineRoom,.card > .m4LineToggle,.m4PathCardHost > .m4LineToggle)[data-line-fits]:not([data-line-fits="never"]){display:none}');
  });

  it("marks the line, its row and its button alike, and only in a laptop's tree", () => {
    const drawn = (fold: boolean) => {
      const box = document.createElement("div");
      box.innerHTML = renderToStaticMarkup(
        <V4MapTree map={buildMap([path("a", "word ".repeat(24).trim())])} digs={[]} selected="root" changed={new Set()} picked={new Set()} onSelect={() => {}} onTogglePick={() => {}} catalog={catalog} fold={fold} />
      );
      return [...box.querySelectorAll<HTMLElement>("[data-line-fits]")].map((part) => `${part.className.split(" ").at(-1)} ${part.dataset.lineFits}`);
    };
    expect(drawn(true)).toEqual(["m4PathLineFaded 1320", "m4LineRoom 1320", "m4LineToggle 1320"]);
    expect(drawn(false)).toEqual([]);
  });
});
