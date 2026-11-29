import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const read = (path) => readFileSync(join(process.cwd(), path), "utf8");
const canvas = read("components/DebateCanvas.tsx");
const thread = read("components/DebateThread.tsx");
const split = read("components/DebateSplit.tsx");
const map = read("components/DebateMap.tsx");
const meta = read("components/ReferenceNodeMeta.tsx");
// The redesign's own sheet for the classic debate (build/app/screens/15-classic.js, copied exactly).
const css = read("app/design/screens/15-classic.css");

test("the Tree and the Thread draw the redesign's point card and trays (15-classic)", () => {
  // The Tree: the question, its positions, the points under each, in the design's static tray.
  assert.match(canvas, /className=\{cx\("tray cl-view", live && "cl-live", wide && "cl-wide"\)\}/);
  assert.match(canvas, /aria-label=\{t\(catalog, "chrome\.tree"\)\}/);
  assert.match(canvas, /\{live \? <Beam \/> : null\}/);
  assert.match(canvas, /<div className="cl-tree" ref=\{canvasRef\}>/);
  // The Thread: one column under the question.
  assert.match(thread, /<div className="cl-th">/);
  // One point card for both (15-classic `box`): side, who made it, the claim as the card's own button, the second
  // opinion, Challenge and Details. No score badge and no Regenerate.
  assert.match(meta, /className=\{cx\("card tight cl-pt"/);
  assert.match(meta, /<button type="button" className="cardLink"/);
  assert.match(meta, /className="cl-a go"/);
  assert.match(meta, /className="cl-cur"/);
  assert.doesNotMatch(meta, /debateViews\.regenerate/);
  assert.doesNotMatch(canvas + thread, /ScoreBadges|scoreBadge/);
  // The design's own rules are in the sheet, untouched.
  assert.match(css, /\.cl-tree > \.cl-pt\{flex:none;width:236px\}/);
  assert.match(css, /\.cl-tree > ul > li > \.cl-pt\{flex:none;width:384px\}/);
  assert.match(css, /\.cl-th\{width:100%;max-width:960px;margin-inline:auto\}/);
  assert.match(css, /\.card\.cl-held\{z-index:30\}/);
});

test("Turn 1 Split and Map retain their coded view-specific anatomy", () => {
  // The redesign (28 Nov 2026, build/app/screens/15-classic.js `split` and `map`): Split is the path's chips, the point
  // in focus as the chosen card, then the two sides; the Map is boxes, one row a level, beside the point in focus.
  assert.match(split, /data-reference-split-focus/);
  assert.match(split, /<nav className="cl-path" aria-label=\{t\(catalog, "debateViews\.pathFromRoot"\)\}>/);
  assert.match(split, /className=\{cx\("card on cl-focus", focusHeld && "cl-held"\)\}/);
  assert.match(split, /<div className="grid2 cl-sides">/);
  assert.match(split, /className=\{cx\("card tight cl-pt", \(held \|\| openNodeId === node\.id \|\| scrutiny\) && "on", held && "cl-held"\)\}/);
  assert.match(map, /<div className="cl-mapGrid">/);
  assert.match(map, /className=\{cx\("card tight cl-cell", isRoot && "root", sideClass\(node\)/);
  assert.match(map, /<span><i className="cl-sw" \/>\{t\(catalog, "debateViews\.mapReasoning"\)\}<\/span>/);
  assert.match(map, /data-reference-map-readout/);
  // An argument's prose sits above the card's press, so a sentence in it can still be selected and challenged.
  assert.match(css, /:is\(\.cl-focus,\.cl-side\) \[data-challenge-prose\]\{position:relative;z-index:1;/);
  // The design's own rules are in the sheet, untouched.
  assert.match(css, /\.cl-mapGrid\{display:grid;grid-template-columns:minmax\(0,1fr\) 348px;gap:8px;align-items:start\}/);
  assert.match(css, /\.card\.cl-focus\{gap:16px;padding:32px 36px\}/);
});
