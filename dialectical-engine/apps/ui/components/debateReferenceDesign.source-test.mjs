import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const read = (path) => readFileSync(join(process.cwd(), path), "utf8");
const library = read("components/DebatesBuffer.tsx");
const vote = read("components/LibraryVote.tsx");
// The redesign (28 Nov 2026): app/globals.css is gone; the library is drawn with the design kit (app/design/app.css:
// .tabs, .card, .cardLink) and its own sheet (app/design/screens/20-lists-report.css).
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const kit = strip(read("app/design/app.css"));
const lists = strip(read("app/design/screens/20-lists-report.css"));

test("Turn 3 library shares one row anatomy and carries real public model metadata", () => {
  // Both lists' rows say how many AI models argued, from the row's own record (a public row may carry none), and name none. A
  // public row that carries its page's totals line says it there instead (the line names how many AIs took part).
  assert.match(library, /const models = debate\.models \?\? \[\];/);
  assert.equal(library.match(/models\.length > 0 \? \{ key: "count", text: tPlural\(catalog, "home\.models", models\.length, locale\) \} : null/g), null);
  assert.equal(library.match(/models\.length > 0 && !totaled \? \{ key: "count", text: tPlural\(catalog, "home\.models", models\.length, locale\) \} : null/g)?.length, 2);
  assert.match(library, /<V4Totals totals=\{debate\.totals\} catalog=\{cardWords\} locale=\{locale\} className="lb-totals" \/>/);
  assert.match(library, /<V4Totals totals=\{shelf\.totals\} catalog=\{cardWords\} locale=\{locale\} className="lb-totals" \/>/);
  assert.doesNotMatch(library, /modelNames|modelMeta|key: "names"/);
  // The redesign's tabs (kit .tabs): the current one is told apart by its fill, its text colour, its shadow and its weight.
  assert.match(kit, /\.tab\.on\{background:var\(--surface\);color:var\(--ink\);font-weight:600;box-shadow:/);
  assert.match(kit, /\.tab\{[^}]*font-weight:500;/);
  // A row is ONE box, the design's card (fill, hairline, radius, padding); its link is the question's, stretched over the
  // card (.cardLink::after), and draws nothing of its own. No inline style on either.
  assert.match(library, /<li key=\{debate\.id\} className="card lb-card" data-library-row=""/);
  assert.match(library, /<article className="card side lb-pub" data-library-row="">\{words\}<\/article>/);
  assert.match(library, /<Link className="cardLink" href=\{`\/v4\/debate\//);
  assert.match(library, /<Link className="cardLink" href=\{`\/public\/debate\//);
  assert.doesNotMatch(library, /className="(?:card|cardLink)[^"]*"[^>]*style=/);
  assert.match(kit, /\.card\{[^}]*padding:20px 22px;border:1px solid var\(--line\);border-radius:var\(--in,20px\);background-color:var\(--surface\);/);
  assert.match(kit, /\.cardLink\{color:inherit;text-decoration:none\}/);
  assert.match(kit, /\.cardLink::after\{content:"";position:absolute;inset:0;border-radius:inherit\}/);
});

test("a public row's vote box wraps the unchanged row and is never drawn in this file", () => {
  // Upvotes (design 2026-11-26, section 4): a button may not sit inside an anchor, so the box is the client island
  // LibraryVote, which wraps the server-rendered words. This file stays a server module: no directive, no hook, no button.
  assert.doesNotMatch(library, /^\s*["']use client["']/m);
  assert.doesNotMatch(library, /<button\b|\buse[A-Z][A-Za-z]*\(/);
  assert.match(library, /<LibraryVote\b[\s\S]*?>\s*\{words\}\s*<\/LibraryVote>/);
  // The row's question carries the id the box points at; it is set only for a row inside a box.
  assert.match(library, /const claimId = boxed \? `lib-claim-\$\{debate\.public_ref\}` : undefined;/);
  assert.match(library, /<h2 className="q" dir="auto" id=\{claimId\}>/);
  assert.match(library, /describedBy=\{claimId\}/);
  // The box is the card's first part, beside the words, never inside the question's link.
  assert.match(vote, /<article className="card side lb-pub" data-library-row="">\s*<button type="button" className="vote"[\s\S]*?<\/button>\s*\{children\}\s*<\/article>/);
  // The card moves as one under the pointer: the link inside it has no motion of its own, and the box is raised over
  // the stretched link so it can be pressed.
  for (const css of [kit, lists]) assert.doesNotMatch(css, /\.cardLink:hover\{[^}]*transform/);
  assert.match(kit, /\.card :is\(button,a,label\):not\(\.cardLink\)\{position:relative;z-index:1\}/);
});
