// tests/unit/written-on-a-list-is-checked.test.ts
// A path's text written item by item (`settles`) always has a check before it is public, and that check may refuse it. So what is written ON such a text,
// the level above it or the answer, may not say "the page showed all of this" until the page has taken it: with that sign and nothing new in the dig, it
// would go public with no check, holding what was refused. Each of these places decides it alone, and a merge that takes another version of one of these
// files loses it without a word: the code still compiles and the text still reads well. The behaviour itself is run in
// tests/integration/public-dig-end-game.test.ts; this file stands apart from it so that a merge which replaces that one still meets this one.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isFromShown, isInItems, withShownMark } from "@debateai/serve";

const source = (file: string): string => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").replace(/\/\*[^]*?\*\/|\/\/[^\n]*/gu, "");
const LISTED = withShownMark({ text: { line: "The dough rests." }, settles: { items: [], not_taken: [], nothing_settled: "Nothing." } });

describe("what is written on a path's list is checked before it is public", () => {
  it("a list is known by its form, whatever its sign says", () => {
    expect([isFromShown(LISTED), isInItems(LISTED), isInItems(withShownMark({ text: { line: "The dough rests." } }))]).toEqual([true, true, false]);
  });

  it("the runner notes a list it wrote on as not shown, the dig's own text and its own level above alike", () => {
    const noteRead = /const noteRead = async[^]*?\n {2}\};/u.exec(source("apps/runner/src/public-tree-sources.ts"))?.[0] ?? "";
    // Its own rewrite is passed over only when it is no list, and its own level above is taken at its sign only when it is no list.
    expect(noteRead).toMatch(/ownRewrite && !saysNothing\(content\) && !isInItems\(content\)/u);
    expect(noteRead).toMatch(/const ownLevel = [^;]*&& !isInItems\(content\);/u);
  });

  it("the runner never lets a list through as nothing new, and the page never copies one unchecked", () => {
    expect(source("apps/runner/src/public-contribution.ts")).toMatch(/if \(!isInItems\(own\.content\) && nothingNewCameIn\(/u);
    const sweep = source("apps/api/src/public-tree.ts");
    expect(sweep).toMatch(/const inItems = owed\.kind === "PATH" && isInItems\(opened\);/u);
    expect(sweep).toMatch(/const judged = ownRewrite && !\(\(saysNothing\(opened\) \|\| inItems\)/u);
    expect(sweep).toMatch(/const unchecked = !hasEndGame && !inItems &&/u);
  });
});
