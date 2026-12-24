// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { digHome, digsUnder, pathCardWords, V4MapTree } from "../../apps/ui/components/v4/V4MapTree.js";
import { V4Outline } from "../../apps/ui/components/v4/V4Outline.js";
import type { DigView, TrustCounts, V4Map, V4OpenQuestion, V4Path } from "../../apps/ui/lib/v4/types.js";
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };

/*
 * Two things a map card must never do. An open card's pick box is laid over the card's last line, beside "Open": the line keeps the box's
 * room (the box's own words, unseen), and may wrap, so in a narrow column or a language with a long label the box never covers "Open" or the
 * card's words. And a path card never says the same sentence twice: a path the public page added is named by its line, with the page's
 * summary under it. The owner's dig on the card that path came from hangs under the path, not under the main question.
 */

const catalog = v4English as Readonly<Record<string, string>>;
const none: TrustCounts = { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 };
const open = (id: string, pathId: string | null): V4OpenQuestion => ({ id, kind: "OBJECTION", text: `Open question ${id}`, star: false, pathId });
const path = (id: string, extra: Partial<V4Path> = {}): V4Path => ({ id, fate: "HELD_UP", line: `Line for ${id}`, points: [], counts: none, unchecked: 0, open: [], ...extra });
const ADDED_LINE = "Winter ridership decides it, and the network has to plan for the coldest weeks first.";

function buildMap(paths: readonly V4Path[], rootOpen: readonly V4OpenQuestion[] = [open("o:0", null)]): V4Map {
  return {
    runId: "run-1", answerId: "answer-1", answerVersion: 1, question: "Should we do the thing?", headline: "Probably yes", summary: "It depends.",
    confidence: "", why: [], sections: [], paths: [...paths], points: [], open: [...rootOpen], counts: none, unchecked: 0, wouldChange: null,
    objections: [], storyState: "READY", fallbackText: null, wouldChangeAlt: null, reservation: false
  };
}

function dom(html: string): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = html;
  return container;
}

const noop = () => {};
const tree = (map: V4Map, digs: readonly DigView[] = [], readOnly = false) => dom(renderToStaticMarkup(
  <V4MapTree map={map} digs={digs} selected="root" changed={new Set()} picked={new Set()} onSelect={noop} onTogglePick={noop} catalog={catalog}
    {...(readOnly ? { readOnly: true } : {})} />
));
const outline = (map: V4Map) => dom(renderToStaticMarkup(
  <V4Outline map={map} digs={[]} selected="root" changed={new Set()} picked={new Set()} onSelect={noop} onTogglePick={noop} catalog={catalog} />
));

describe("an open card's pick box keeps its room on the card's last line", () => {
  it("on the tree and the outline: the last line holds \"Open\" and the box's unseen room, and may wrap", () => {
    const map = buildMap([path("a", { open: [open("p:1", "a")] })]);
    for (const root of [tree(map), outline(map)]) {
      const cards = [...root.querySelectorAll<HTMLElement>(".mp-open.mp-cb")].filter((card) => card.querySelector(".mp-cbPick") !== null);
      expect(cards.length).toBeGreaterThan(0);
      for (const card of cards) {
        const foot = card.querySelector<HTMLElement>(".mp-openFoot")!;
        expect(foot.textContent).toContain(catalog["v4.ground.open"]);
        // The room holds the box's own words, so it is as wide and as tall as the box, however long the label is.
        const room = foot.querySelector<HTMLElement>(".mp-cbRoom.mp-pRoom")!;
        expect(room.getAttribute("aria-hidden")).toBe("true");
        expect(room.textContent).toBe(card.querySelector(".mp-cbPick .sm[aria-hidden]")!.textContent);
        // The line wraps (a "nowrap" row would push the room out of the card and under the box).
        expect(foot.classList.contains("nowrap")).toBe(false);
      }
    }
  });

  it("the read-only map has no pick box, so no room either", () => {
    const root = tree(buildMap([path("a", { open: [open("p:1", "a")] })]), [], true);
    expect(root.querySelector(".mp-cbPick")).toBeNull();
    expect(root.querySelector(".mp-pRoom")).toBeNull();
  });

  it("the stylesheet keeps the box inside the card's padding and wraps the room's words the way the box's wrap", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8");
    expect(css).toContain(".card.mp-cb > label.mp-cbPick{max-width:calc(100% - 36px)}");
    const room = /\.mp-pRoom\{([^}]*)\}/u.exec(css)![1]!;
    expect(room).toContain("max-width:100%");
    expect(room).toContain("line-height:1.45");
  });
});

describe("a path card says each sentence once", () => {
  it("a path the public page added: its line as the title, the page's summary under it", () => {
    const added = path("added:w", { line: ADDED_LINE, added: { place: "w", on: "2026-12-02", by: null, summary: "In short: winter decides." } });
    const title = pathCardWords(added, catalog).title.text;
    expect(pathCardWords(added, catalog)).toEqual({ title: { text: title, ai: true, more: 0 }, body: "In short: winter decides." });
    expect(ADDED_LINE.startsWith(title.replace(/…$/u, "").trimEnd())).toBe(true);
    const card = tree(buildMap([path("a"), added])).querySelector<HTMLElement>('[data-row="path:added:w"]')!;
    expect(card.querySelector(".m4MapPathTitle")!.textContent).toBe(title);
    expect(card.querySelector(".m4PathCardLine")!.textContent).toBe("In short: winter decides.");
    // A summary that only says the line again is not said twice.
    expect(pathCardWords({ ...added, added: { ...added.added!, summary: ADDED_LINE } }, catalog).body).toBeNull();
  });

  it("a long line of an added path is cut to a title's length when its summary stands under it, and whole when nothing does", () => {
    const long = "What would happen depends on the kind of defeat: an orderly withdrawal, a crisis of the regime or a breakdown of authority.";
    const added = path("added:w", { line: long, added: { place: "w", on: "2026-12-02", by: null, summary: "In short: it depends." } });
    const words = pathCardWords(added, catalog);
    expect(words.title.text.length).toBeLessThan(long.length);
    expect(long.startsWith(words.title.text.replace(/…$/u, "").trimEnd())).toBe(true);
    expect(words.body).toBe("In short: it depends.");
    expect(pathCardWords({ ...added, added: { ...added.added!, summary: "" } }, catalog)).toEqual({ title: { text: long, ai: true, more: 0 }, body: null });
  });

  it("any other path keeps its label as the title and its whole line under it only when the line says more", () => {
    expect(pathCardWords(path("a", { line: "Short line" }), catalog)).toMatchObject({ title: { text: "Short line" }, body: null });
    const long = "Renewables: a long line about this path that goes on and on, well past what a card title can hold in one look";
    const words = pathCardWords(path("b", { line: long }), catalog);
    expect(words.body).toBe(long);
    expect(words.title.text).not.toBe(long);
  });
});

describe("the dig on a card the public page turned into a path", () => {
  const dig: DigView = {
    link: { parentRunId: "run-1", childRunId: "d-1", openQuestionIds: ["w"], questions: ["What would change the answer"], mode: "quick", startedAt: "2026-12-01T10:00:00Z" },
    state: "DONE", headline: "It added a path.", counts: none
  };

  it("a dig on an open point hangs under the path it got, by its second place; until that path is there, under the main question", () => {
    const place = `op:${"0a".repeat(16)}`;
    const added = path(`added:${place}`, { line: ADDED_LINE, added: { place, on: "2026-12-24", by: null, summary: "In short." } });
    const pointDig: DigView = { ...dig, link: { ...dig.link, openQuestionIds: ["eg:first:1", place], questions: ["The dough — Butter: 180 g / The baking — Butter: 200 g"] } };
    expect(digHome(buildMap([path("a"), added]), pointDig).path?.line).toBe(ADDED_LINE);
    expect(digHome(buildMap([path("a")]), pointDig).path).toBeNull();
  });

  it("hangs under the added path, not under the main question", () => {
    const added = path("added:w", { line: ADDED_LINE, added: { place: "w", on: "2026-12-02", by: null, summary: "In short." } });
    const map = buildMap([path("a"), added]);
    expect(digHome(map, dig).path?.id).toBe("added:w");
    expect(digsUnder(map, [dig], null)).toEqual([]);
    expect(digsUnder(map, [dig], "added:w")).toEqual([dig]);
    const root = tree(map, [dig]);
    expect(root.querySelector(".m4MapRootLeaves [data-row^='dig:d-1']")).toBeNull();
    expect(root.querySelector('[data-row="dig:d-1@path:added:w"]')).not.toBeNull();
  });

  it("with no added path for its card, it still hangs under the main question, as before", () => {
    const map = buildMap([path("a")]);
    expect(digHome(map, dig).path).toBeNull();
    expect(digsUnder(map, [dig], null)).toEqual([dig]);
  });
});
