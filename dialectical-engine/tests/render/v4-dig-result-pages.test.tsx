// @vitest-environment jsdom

import { createRef } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { V4AnswerCard } from "../../apps/ui/components/v4/V4AnswerCard.js";
import { V4MapTree } from "../../apps/ui/components/v4/V4MapTree.js";
import { V4Outline } from "../../apps/ui/components/v4/V4Outline.js";
import { V4Panel } from "../../apps/ui/components/v4/V4Panel.js";
import { V4PublicPanel } from "../../apps/ui/components/v4/V4PublicPanel.js";
import * as fixture from "../../apps/ui/lib/v3/storyFixture.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import type { DigView, V4Map, V4Selection } from "../../apps/ui/lib/v4/types.js";
import {
  AnswerSchema, PublicDebateSchema, type Answer, type AnswerStory, type OpenNowItem, type PathRewrite, type PublicDebate
} from "../../packages/contract/src/index.js";
import { createSeed, STORY_CHANGE_TEXT } from "../../tools/v4-mock-api/seed.js";
import { DIG_RUNS, mainAnswerAt, PATH_REWRITES, rootOpenNow } from "../../tools/v4-mock-api/rewrite-seed.js";
import { PUBLIC_REF_BIKES, PUBLIC_REF_FOUR_DAY, PUBLIC_REF_HOMEWORK, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { CARD_DIG, cardDigParentPart } from "../../tools/v4-mock-api/card-dig-seed.js";
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };

/*
 * What a dig gives back, drawn on both pages: the result word on the path's card (the desktop tree and the phone outline), in place of the
 * older outcome tags and of a fate word; in the panel the word with its note, what the dig settled, what is still open with what would settle
 * it, and "This dig did not change the answer" when nothing moved, with the dig's own "what changed" kept; the narrower point as an open card
 * under its path, with no pick box, whose panel offers the path's dig; in the answer card what changed after the latest dig, under each
 * earlier version what changed after its dig, and what would change it now with a way to each item. A debate whose reads carry none of these
 * draws none of them. Every text is made up.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const catalog = v4English as Readonly<Record<string, string>>;
const publicCatalog = publicEnglish as Readonly<Record<string, string>>;
const noop = (): void => undefined;
const dom = (markup: string): HTMLElement => {
  const host = document.createElement("div");
  host.innerHTML = markup;
  return host;
};

const seed = createSeed(fixture);
const story = seed.story("aaaa1111-1111-4111-8111-111111111111", "READY", "2026-10-27T15:41:00.000Z") as AnswerStory;
const base = AnswerSchema.parse({
  ...(seed.answer({ answerId: "aaaa1111-1111-4111-8111-111111111111", runRef: DIG_RUNS.root, question: "Nuclear or renewables?",
    askedAt: "2026-10-27T15:12:00.000Z", servedAt: "2026-10-27T15:40:00.000Z", web: "PAID" }) as Answer),
  path_rewrites: PATH_REWRITES[DIG_RUNS.root]!
});
const answer = AnswerSchema.parse({ ...base, open_now: rootOpenNow(base.residual_objections, STORY_CHANGE_TEXT) });
/** The same debate as served before results were kept: no result on any rewrite, nothing open now. */
const oldAnswer = AnswerSchema.parse({ ...base, path_rewrites: { ...base.path_rewrites!, paths: base.path_rewrites!.paths.map((one) => ({ ...one,
  history: one.history.map((rewrite) => without(rewrite, ["result", "basis", "settled", "still_open"])) })) } });
const map = buildV4Map({ runId: DIG_RUNS.root, answer, story });
const oldMap = buildV4Map({ runId: DIG_RUNS.root, answer: oldAnswer, story });

const rewriteOf = (pathRef: string): PathRewrite => base.path_rewrites!.paths.find((one) => one.position_ref === pathRef)!.history.at(-1)!;
const dig = (childRunId: string, places: readonly string[], rewrite: PathRewrite | null): DigView => ({
  link: { parentRunId: DIG_RUNS.root, childRunId, openQuestionIds: places, questions: [], mode: "quick", startedAt: null },
  state: "DONE", headline: null, counts: null, rewrite
});
const digs = [dig(DIG_RUNS.ownView, ["path:n-mix"], rewriteOf("n-mix")), dig(DIG_RUNS.levelOne, ["p:n-renew-storage"], rewriteOf("n-renew")),
  dig(DIG_RUNS.noChange, ["path:n-smr"], rewriteOf("n-smr"))];
const oldDigs = digs.map((one) => ({ ...one, rewrite: one.rewrite === null || one.rewrite === undefined ? null : without(one.rewrite, ["result", "basis", "settled", "still_open"]) }));

const pieces = (shown: V4Map, selected: V4Selection, shownDigs: readonly DigView[] = digs) => ({
  map: shown, digs: shownDigs, selected, changed: new Set<string>(), picked: new Set<string>(), onSelect: noop, onTogglePick: noop, catalog, locale: "en"
});
const panel = (shown: V4Map, selected: V4Selection, shownDigs: readonly DigView[] = digs): HTMLElement => dom(renderToStaticMarkup(
  <V4Panel map={shown} digs={shownDigs} selected={selected} readingLevel="plain" picked={new Set()} onTogglePick={noop} onSelect={noop} digMode="quick"
    onDigMode={noop} onDig={noop} digBusy={false} headingRef={createRef<HTMLHeadingElement>()} catalog={catalog} locale="en" />
));
/** The map as a read that names no place for a narrower point draws it. */
const withoutPlaces = (shown: V4Map): V4Map => ({ ...shown, paths: shown.paths.map((one) => ({ ...one, open: one.open.map((question) =>
  (question.stillOpen === undefined ? question : { ...question, stillOpen: { wouldSettle: question.stillOpen.wouldSettle } })) })) });
const wordOf = (host: HTMLElement, row: string): string | null => host.querySelector(`[data-row="${row}"] [data-dig-result]`)?.textContent ?? null;
const NEW_MARKS = "[data-dig-result], [data-dig-gave-back], [data-still-open], [data-answer-moved], [data-open-now], [data-public-path-result]";

describe("the result word on a path's card", () => {
  it("on the desktop tree: Settled by reasoning, Narrowed, Nothing moved, on the paths and the digs, and no older outcome tag beside them", () => {
    const tree = dom(renderToStaticMarkup(<V4MapTree {...pieces(map, "path:n-renew")} />));
    expect(wordOf(tree, "path:n-mix")).toBe("Settled by reasoning");
    expect(wordOf(tree, "path:n-renew")).toBe("Narrowed");
    expect(wordOf(tree, "path:n-smr")).toBe("Nothing moved");
    expect(wordOf(tree, "path:n-nuclear")).toBeNull();
    expect(tree.querySelector(`[data-row="dig:${DIG_RUNS.levelOne}@path:n-renew"] [data-dig-result]`)!.textContent).toBe("Narrowed");
    for (const row of ["path:n-mix", "path:n-renew", "path:n-smr"]) expect(tree.querySelector(`[data-row="${row}"] .m4ResultTag, [data-row="${row}"] .m4MapSeal`)).toBeNull();
    // "Nothing moved" says it; the card's line does not say "Nothing new was found" too.
    expect(tree.querySelector('[data-row="path:n-smr"]')!.textContent).not.toContain(catalog["v4.result.card.NOTHING_NEW"]);
  });

  it("on the phone's outline, the same words", () => {
    const outline = dom(renderToStaticMarkup(<V4Outline {...pieces(map, "root")} />));
    expect(["path:n-mix", "path:n-renew", "path:n-smr"].map((row) => wordOf(outline, row))).toEqual(["Settled by reasoning", "Narrowed", "Nothing moved"]);
  });
});

describe("the narrower point a dig left open", () => {
  it("is an open card under its path, marked as coming from a dig, with no pick box, on the tree and the outline", () => {
    for (const host of [dom(renderToStaticMarkup(<V4MapTree {...pieces(map, "path:n-renew")} />)), dom(renderToStaticMarkup(<V4Outline {...pieces(map, "root")} />))]) {
      const card = host.querySelector<HTMLElement>("[data-still-open]")!;
      expect(card.querySelector('[data-row="open:s:n-renew@path:n-renew"]')).not.toBeNull();
      expect(card.textContent).toContain(catalog["v4.digResult.openKind"]);
      expect(card.textContent).toContain("Whether storage lasting whole weeks");
      expect(card.querySelector("input")).toBeNull();
    }
  });

  it("opens a panel with what would settle it, then its own dig (no sentence about the whole path): no pick box for it in the path's list either", () => {
    const shown = panel(map, "open:s:n-renew");
    expect(shown.querySelector("h2")!.textContent).toBe("Whether storage lasting whole weeks will become cheap within the next ten years.");
    expect(shown.textContent).toContain(catalog["v4.digResult.whyOpen"]);
    expect(shown.querySelector("[data-still-open-settle]")!.textContent)
      .toBe(`${catalog["v4.digResult.wouldSettle"]} Published prices of storage plants that already run a grid for a week or more.`);
    expect(shown.querySelector("[data-still-open-digs-path]")).toBeNull();
    expect(shown.querySelector(".mp-pFoot, [data-dig-brief], button")).not.toBeNull();
    // A read that names no place for the point: the dig is the whole path's, and the panel says so.
    const unplaced = panel(withoutPlaces(map), "open:s:n-renew");
    expect(unplaced.querySelector("[data-still-open-digs-path]")!.textContent).toBe("A dig here digs the whole path it belongs to, “Only renewables and storage”.");
    const pathPanel = panel(map, "path:n-renew");
    const row = [...pathPanel.querySelectorAll(".m4PanelOpenRow")].find((one) => one.textContent!.includes("Whether storage lasting whole weeks"))!;
    expect(row.querySelector("input")).toBeNull();
    expect(row.textContent).toContain(catalog["v4.digResult.openKind"]);
  });
});

describe("the path's and the dig's panel", () => {
  it("settled by reasoning: the word, the note, what this dig settled; what the dig changed stays", () => {
    const shown = panel(map, "path:n-mix");
    const gave = shown.querySelector("[data-dig-gave-back]")!;
    expect(gave.getAttribute("data-dig-gave-back")).toBe("SETTLED");
    expect(gave.querySelector("[data-dig-result-word]")!.textContent).toBe("Settled by reasoning");
    expect(gave.querySelector("[data-dig-result-reasoning]")!.textContent).toBe("Not checked on the web: this rests on the AIs' reasoning alone.");
    expect(gave.querySelector("[data-dig-result-settled] h3")!.textContent).toBe("What this dig settled");
    expect(gave.querySelector("[data-dig-result-settled] [data-ai-generated]")!.textContent).toMatch(/^Keeping some existing plants/u);
    expect(gave.querySelector("[data-dig-result-still-open]")).toBeNull();
    expect(shown.textContent).toContain(catalog["v4.rewrite.whatChanged"]);
    // The older result box is not shown beside it.
    expect(shown.querySelector(".m4RewriteResult")).toBeNull();
  });

  it("narrowed: what it settled and what is still open with what would settle it; no reasoning note when it rests on sources", () => {
    const gave = panel(map, "path:n-renew").querySelector("[data-dig-gave-back]")!;
    expect(gave.querySelector("[data-dig-result-word]")!.textContent).toBe("Narrowed");
    expect(gave.querySelector("[data-dig-result-reasoning]")).toBeNull();
    expect(gave.querySelector("[data-dig-result-still-open] h3")!.textContent).toBe("Still open");
    expect(gave.querySelector("[data-dig-result-still-open]")!.textContent).toContain("What would settle it: Published prices of storage plants");
  });

  it("nothing moved: one plain sentence, and the dig's own \"what changed\" still says why", () => {
    const shown = panel(map, "path:n-smr");
    expect(shown.querySelector("[data-dig-result-unmoved]")!.textContent).toBe("This dig did not change the answer.");
    expect(shown.textContent).toContain("The dig found no published cost for a small reactor already running");
    expect(shown.textContent).not.toContain(catalog["v4.rewrite.state.NO_CHANGE"]);
  });

  it("a dig's own panel opens with what it gave back", () => {
    const shown = panel(map, `dig:${DIG_RUNS.ownView}`);
    expect(shown.querySelector("[data-dig-gave-back] [data-dig-result-word]")!.textContent).toBe("Settled by reasoning");
  });
});

describe("the public page's panel", () => {
  const read = (ref: string): PublicDebate => PublicDebateSchema.parse(seedPublicDebates().find((one) => one.public_ref === ref));
  const publicPanel = (debate: PublicDebate, selected: V4Selection): HTMLElement => {
    const { map: shown, views, subs, subById } = publicMapOf(debate);
    return dom(renderToStaticMarkup(
      <V4PublicPanel debate={debate} map={shown} views={views} subs={subs} subById={subById} selected={selected} onSelect={noop} words catalog={catalog}
        publicCatalog={publicCatalog} storyLocale="en" locale="en" actions={false} headingRef={createRef<HTMLHeadingElement>()} />
    ));
  };

  it("says the word after the dig in place of the fate word, then what it settled and what is still open", () => {
    const shown = publicPanel(read(PUBLIC_REF_FOUR_DAY), "path:b1");
    expect(shown.querySelector("[data-public-path-result]")!.textContent).toBe("After the dig: Narrowed");
    expect(shown.querySelector("[data-public-path-fate]")).toBeNull();
    expect(shown.querySelector("[data-dig-gave-back] [data-dig-result-word]")).toBeNull();
    expect(shown.querySelector("[data-dig-result-settled]")!.textContent).toContain("Customer-facing teams kept their output");
    expect(shown.querySelector("[data-dig-result-still-open] [lang='en']")!.textContent).toBe("Whether the shared fifth day still works in teams of fewer than five people.");
    // A path a dig added: "Settled", resting on sources, so no note.
    const added = publicPanel(read(PUBLIC_REF_HOMEWORK), "path:added:w");
    expect(added.querySelector("[data-public-path-result]")!.textContent).toBe("After the dig: Settled");
    expect(added.querySelector("[data-dig-result-reasoning]")).toBeNull();
  });

  it("opens the narrower point with what would settle it; on a path a dig added, the ways to what that dig found", () => {
    const shown = publicPanel(read(PUBLIC_REF_FOUR_DAY), "open:s:b1");
    expect(shown.getAttribute("data-public-panel") ?? shown.firstElementChild!.getAttribute("data-public-panel")).toBe("open");
    expect(shown.querySelector(".m4Eyebrow")!.textContent).toBe(catalog["v4.digResult.openKind"]);
    expect(shown.querySelector("[data-still-open-settle]")!.textContent).toContain("Trial results from small teams that cover each other's days.");
  });

  it("a page read without results keeps its fate word and draws nothing new", () => {
    const debate = read(PUBLIC_REF_FOUR_DAY);
    const { open_now: _now, ...rest } = debate;
    const old = PublicDebateSchema.parse({ ...rest, contributions: rest.contributions!.map((one) => without(one, ["result", "basis", "settled", "still_open"])) });
    const shown = publicPanel(old, "path:b1");
    expect(shown.querySelector("[data-public-path-fate]")!.textContent).toContain(publicCatalog["public.story.fate.heldUp"]);
    expect(shown.querySelector(NEW_MARKS)).toBeNull();
  });
});

describe("the answer card", () => {
  const later = Date.parse("2030-01-01T00:00:00.000Z");
  const card = (props: Partial<Parameters<typeof V4AnswerCard>[0]>): HTMLElement => dom(renderToStaticMarkup(
    <V4AnswerCard map={map} mainAnswer={mainAnswerAt(later, 0)} answeredAt={null} folded={false} onUnfold={noop} catalog={catalog} locale="en" {...props} />
  ));

  it("says what changed after the latest dig under the answer, and under each earlier version what changed after its dig", () => {
    const shown = card({});
    expect(shown.querySelector('[data-answer-moved="current"]')!.textContent)
      .toBe("What changed after the latest dig: The firm power for winter can now come from existing plants kept as a back-up, so new nuclear is no longer the only choice.");
    expect(shown.querySelector('[data-answer-moved="current"] [data-ai-generated]')).not.toBeNull();
    expect(shown.querySelector('[data-answer-moved="earlier"]')!.textContent)
      .toBe("What changed after that dig: The answer now keeps some firm power for windless weeks, because batteries were found to cover hours, not days.");
    // A public page's changed answer says it too.
    const update = card({ mainAnswer: null, update: { at: "2026-11-04T16:00:00.000Z", segments: ["New."], moved: "Moved for a reason." } });
    expect(update.querySelector('[data-answer-moved="current"]')!.textContent).toBe("What changed after the latest dig: Moved for a reason.");
  });

  it("lists what would change it now, at most five, the narrower point naming its path, with \"and N more\"", () => {
    const items: OpenNowItem[] = [...map.openNow!, ...["one", "two", "three"].map((text, at) => ({ kind: "CARD" as const, place: `o:${String(at + 5)}`, text: `Card ${text}.` }))];
    const shown = card({ openNow: items });
    const listed = [...shown.querySelectorAll("[data-open-now]")];
    expect(listed).toHaveLength(5);
    expect(listed[0]!.textContent).toBe("Whether storage lasting whole weeks will become cheap within the next ten years. under “Only renewables and storage”");
    expect(shown.querySelector("[data-open-now-more]")!.textContent).toBe("and 2 more on the map");
  });

  it("opens each item on the map, an item with no place is plain words, and \"and N more\" opens the map", async () => {
    const opened = vi.fn();
    const openMap = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const items: OpenNowItem[] = [...map.openNow!, { kind: "CARD", place: "o:9", text: "Card nine." }, { kind: "CARD", place: "o:10", text: "Card ten." }];
    const placeOf = (item: OpenNowItem) => ({ open: item.kind === "CARD" && item.place === "o:0" ? null : () => opened(item),
      pathName: item.kind === "STILL_OPEN" ? "Its path" : null });
    await act(async () => root.render(
      <V4AnswerCard map={map} mainAnswer={null} answeredAt={null} folded={false} onUnfold={noop} catalog={catalog} locale="en" openNow={items}
        openNowPlace={placeOf} onOpenMap={openMap} />
    ));
    const still = host.querySelector<HTMLElement>("[data-open-now='STILL_OPEN']")!;
    // The path's name stands beside the link, not inside it.
    expect(still.querySelector("button")!.textContent).toBe(items[0]!.text);
    expect(still.textContent).toBe(`${items[0]!.text} under “Its path”`);
    await act(async () => { still.querySelector("button")!.click(); });
    expect(opened).toHaveBeenCalledWith(items[0]);
    // No place on the map: no button, only the words.
    const plain = [...host.querySelectorAll<HTMLElement>("[data-open-now='CARD']")].find((one) => one.textContent === base.residual_objections[0])!;
    expect(plain.querySelector("button")).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-open-now-more] button")!.click(); });
    expect(openMap).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    host.remove();
  });
});

describe("what the review asked to hold", () => {
  it("an empty open_now says nothing open is left, never the first answer's line", () => {
    const shown = dom(renderToStaticMarkup(
      <V4AnswerCard map={map} mainAnswer={null} answeredAt={null} folded={false} onUnfold={noop} catalog={catalog} locale="en" openNow={[]} />
    ));
    expect(shown.querySelector("[data-answer-would-change]")!.getAttribute("data-answer-would-change")).toBe("now");
    expect(shown.querySelector("[data-open-now-none]")!.textContent).toBe("Nothing open is left that would change the answer.");
    expect(shown.textContent).not.toContain(catalog["v4.answerCard.wouldChangeFirst"]);
  });

  it("an empty open_now on a debate with no line of its own yet says nothing, never that nothing open is left", () => {
    const shown = dom(renderToStaticMarkup(
      <V4AnswerCard map={{ ...map, wouldChange: null }} mainAnswer={null} answeredAt={null} folded={false} onUnfold={noop} catalog={catalog} locale="en" openNow={[]} />
    ));
    expect(shown.querySelector("[data-answer-would-change]")).toBeNull();
    expect(shown.querySelector("[data-open-now-none]")).toBeNull();
  });

  it("a public path that fell and whose dig settled it says Didn't hold and the result word, with the result box in its panel", () => {
    const bikes = PublicDebateSchema.parse(seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF_BIKES));
    const { map: shown, views, subs, subById } = publicMapOf(bikes);
    const tree = dom(renderToStaticMarkup(<V4MapTree {...{ ...pieces(shown, "path:p-paint", []), readOnly: true }} />));
    const card = tree.querySelector('[data-row="path:p-paint"]')!;
    expect(card.querySelector("[data-dig-result]")!.textContent).toBe("Settled");
    expect(card.textContent).toContain(catalog["v4.trust.DIDNT_HOLD"]);
    const panelHost = dom(renderToStaticMarkup(
      <V4PublicPanel debate={bikes} map={shown} views={views} subs={subs} subById={subById} selected="path:p-paint" onSelect={noop} words catalog={catalog}
        publicCatalog={publicCatalog} storyLocale="en" locale="en" actions={false} headingRef={createRef<HTMLHeadingElement>()} />
    ));
    expect(panelHost.querySelector("[data-public-how-sure]")!.getAttribute("data-public-how-sure")).toBe("DIDNT_HOLD");
    expect(panelHost.querySelector("[data-public-path-result]")).toBeNull();
    expect(panelHost.querySelector("[data-dig-gave-back] [data-dig-result-word]")!.textContent).toBe("Settled");
  });

  it("a newer change without a result leaves the path the older tags; the older dig's word stays in the path's history", () => {
    const climb = { ...without(rewriteOf("n-renew"), ["result", "basis", "settled", "still_open"]), rewrite_id: "rw-climb", dig_run_id: "d9000000-0000-4000-8000-000000000009",
      rewritten_at: "2026-11-01T09:00:00.000Z", dig_finished_at: "2026-11-01T08:59:00.000Z" } as PathRewrite;
    const answerWithClimb = AnswerSchema.parse({ ...answer, path_rewrites: { ...base.path_rewrites!, paths: base.path_rewrites!.paths.map((one) => (one.position_ref === "n-renew"
      ? { ...one, history: [...one.history, climb] } : one)) } });
    const climbed = buildV4Map({ runId: DIG_RUNS.root, answer: answerWithClimb, story });
    expect(climbed.paths.find((one) => one.id === "n-renew")!.result).toBeUndefined();
    const tree = dom(renderToStaticMarkup(<V4MapTree {...pieces(climbed, "path:n-renew")} />));
    expect(tree.querySelector('[data-row="path:n-renew"] [data-dig-result]')).toBeNull();
    // The dig's own card keeps its own word.
    expect(tree.querySelector(`[data-row="dig:${DIG_RUNS.levelOne}@path:n-renew"] [data-dig-result]`)!.textContent).toBe("Narrowed");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(
      <V4Panel map={climbed} digs={digs} selected="path:n-renew" readingLevel="plain" picked={new Set()} onTogglePick={noop} onSelect={noop} digMode="quick"
        onDigMode={noop} onDig={noop} digBusy={false} headingRef={createRef<HTMLHeadingElement>()} catalog={catalog} locale="en" />
    ));
    expect(host.querySelector("[data-dig-gave-back]")).toBeNull();
    act(() => { [...host.querySelectorAll<HTMLButtonElement>("button")].find((one) => one.textContent === catalog["v4.rewrite.showEarlier"])!.click(); });
    const history = host.querySelector("[data-earlier-dig-results]")!;
    expect(history.querySelector("[data-dig-result-word]")!.textContent).toBe("Narrowed");
    expect(history.textContent).toContain("What the dig on 29 October 2026 gave back:");
    act(() => root.unmount());
    host.remove();
  });

  it("a card dig's panel says what it changed in the answer, so \"Nothing moved\" says why", () => {
    const parent = AnswerSchema.parse({ ...base, path_rewrites: undefined, ...cardDigParentPart(base.residual_objections, STORY_CHANGE_TEXT) });
    const version = parent.main_answer!.current!;
    const unmoved = { ...version, moved: "The answer did not move: the dig found the same picture.", dig_result: { place: "o:1", result: "UNMOVED" as const, basis: "REASONING" as const } };
    const shown = buildV4Map({ runId: CARD_DIG.parentRunRef, answer: AnswerSchema.parse({ ...parent, main_answer: { current: unmoved, history: [unmoved] } }), story });
    const cardDig = dig(CARD_DIG.runRef, ["o:1"], null);
    const host = panel(shown, `dig:${CARD_DIG.runRef}`, [cardDig]);
    expect(host.querySelector("[data-dig-result-unmoved]")!.textContent).toBe("This dig did not change the answer.");
    expect(host.querySelector("[data-dig-result-moved]")!.textContent).toBe("What this dig changed in the answer: The answer did not move: the dig found the same picture.");
  });
});

describe("a debate whose reads carry no result", () => {
  it("draws none of the new marks on the tree, the outline, the panels and the answer card, and keeps the older outcome words", () => {
    const tree = dom(renderToStaticMarkup(<V4MapTree {...pieces(oldMap, "path:n-renew", oldDigs)} />));
    const outline = dom(renderToStaticMarkup(<V4Outline {...pieces(oldMap, "root", oldDigs)} />));
    const panels = (["path:n-mix", "path:n-renew", "path:n-smr", `dig:${DIG_RUNS.ownView}`] as const).map((selected) => panel(oldMap, selected, oldDigs));
    const answerCard = dom(renderToStaticMarkup(<V4AnswerCard map={oldMap} mainAnswer={null} answeredAt={null} folded={false} onUnfold={noop} catalog={catalog} locale="en" />));
    for (const host of [tree, outline, ...panels, answerCard]) expect(host.querySelector(NEW_MARKS)).toBeNull();
    // The older words stand: the rewrite that changed nothing says so, and the first answer's line has no "now".
    expect(panels[2]!.textContent).toContain(catalog["v4.rewrite.state.NO_CHANGE"]);
    expect(answerCard.querySelector("[data-answer-would-change]")!.getAttribute("data-answer-would-change")).toBe("first");
  });
});

/** A copy of an object without the named members. */
function without<T extends object>(one: T, keys: readonly string[]): T {
  return Object.fromEntries(Object.entries(one).filter(([key]) => !keys.includes(key))) as T;
}
