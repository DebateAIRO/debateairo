// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { V4MapTree, V4PathCard } from "../../apps/ui/components/v4/V4MapTree.js";
import type { TrustCounts, V4Branch, V4Map, V4Path } from "../../apps/ui/lib/v4/types.js";
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };

/*
 * V 2026-12-07 (canvas option A with its animation): a path card's line stops after four lines and fades out; "Read it all" opens
 * the rest. The button cannot sit inside the card's own button, so it is laid over the room the line keeps under it. A line that
 * fits has no fade, no room and no button. The whole line stays in the page for a screen reader.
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
    expect(toggle.textContent).toBe(catalog["v4.paths.lineAll"]);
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

  it("the stylesheet folds to four lines, animates the height, fades with a mask and keeps still for reduced motion", () => {
    const css = readFileSync(resolve(__dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8");
    expect(css).toMatch(/\.m4PathLine\{[^}]*max-height:4lh[^}]*transition:max-height/);
    // Browsers without the lh unit drop the lh value: an em value of the same height comes first, so the line still folds there.
    expect(css).toMatch(/\.m4PathLine\{[^}]*max-height:5\.8em;max-height:4lh;/);
    expect(css).toMatch(/\.m4PathLineFaded\{-webkit-mask-image:[^;]*3\.77em[^;]*;mask-image:[^;]*3\.77em[^;]*;-webkit-mask-image:[^;]*2\.6lh/);
    // The em values are counted in .sm's line-height: if it changes, they must change with it.
    const app = readFileSync(resolve(__dirname, "../../apps/ui/app/design/app.css"), "utf8");
    expect(app).toMatch(/\n\.sm\{font-size:\.875rem;line-height:1\.45\}/);
    expect(css).toMatch(/\.m4PathLineFaded\{[^}]*mask-image:linear-gradient/);
    expect(css).toMatch(/\.m4LineToggle\{[^}]*position:absolute[^}]*min-height:44px/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\{\.m4PathLine[^}]*transition:none/);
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
