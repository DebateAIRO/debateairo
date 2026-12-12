// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { PublicDebateSchema } from "../../packages/contract/src/index.js";
import { publicPathViews } from "../../apps/ui/lib/v4/publicPage.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { mount, unmount } from "./task11-harness.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { V4PublicPathNote } from "../../apps/ui/components/v4/V4PublicLane.js";

/*
 * A dig on a public page whose owner sent some of its texts in their own words after the check refused it, and the check then allowed
 * them (`PublicContribution.edited`, by AUTHOR): each such text the path's note draws carries "Edited by its author" right under it. A
 * text the check's own proposed version gave (by CHECK) carries nothing, and a page with no marks shows none. The stand-in's first public
 * page, with made-up marks.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const C = v4 as Record<string, string>;
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

const page = PublicDebateSchema.parse(seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF));
const contribution = page.contributions![0]!;
const withMarks = (edited: unknown) => PublicDebateSchema.parse({ ...page, contributions: [{ ...contribution, edited }] });

async function note(debate: typeof page): Promise<HTMLElement> {
  const view = publicPathViews(debate).find((one) => one.ref === contribution.position_ref)!;
  const { host, root } = await mount(<V4PublicPathNote path={view} catalog={C} locale="en" actions={false} />);
  cleanups.push(() => unmount(root, host));
  return host;
}

/** The text drawn right before each "Edited by its author" mark. */
const marked = (host: HTMLElement): string[] => [...host.querySelectorAll<HTMLElement>("[data-edited-by-author]")].map((mark) => {
  expect(mark.textContent).toBe("Edited by its author");
  return mark.previousElementSibling!.textContent!;
});

describe("Edited by its author, on the public page", () => {
  it("marks the summary, the sentence of what changed, the dig path's line and its argument its author edited", async () => {
    const host = await note(withMarks([
      { pointer: "summary", by: "AUTHOR" }, { pointer: "what_changed/0", by: "AUTHOR" }, { pointer: "dig_paths/0/line", by: "AUTHOR" },
      { pointer: "dig_paths/0/points/0", by: "AUTHOR" }
    ]));
    expect(marked(host)).toEqual([
      contribution.summary, contribution.what_changed[0], contribution.dig_paths![0]!.line, contribution.dig_paths![0]!.points[0]
    ]);
  });

  it("marks nothing the check's proposed version gave, and nothing on a page without marks", async () => {
    expect(marked(await note(withMarks([{ pointer: "summary", by: "CHECK" }, { pointer: "dig_paths/0/points/0", by: "CHECK" }])))).toEqual([]);
    expect(marked(await note(page))).toEqual([]);
  });
});

describe("0260: a dig's own rewrite served not checked, on the public page", () => {
  const notChecked = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>("[data-rewrite-not-checked]")];

  it("the path's note says a second AI could not check it, right under the summary, in our own words; a later checked text says nothing", async () => {
    const host = await note(PublicDebateSchema.parse({ ...page, contributions: [{ ...contribution, not_checked: true }] }));
    const lines = notChecked(host);
    expect(lines.map((line) => line.textContent)).toEqual(["A second AI could not check this answer."]);
    expect(lines[0]!.previousElementSibling!.textContent).toBe(contribution.summary);
    expect(lines[0]!.getAttribute("data-ai-generated")).toBeNull();
    const later = { ...contribution, update_ref: "f2000000-0000-4000-8000-0000000000c9", summary: "A later, checked summary.", own_rewrite: false, dig_paths: [] };
    expect(notChecked(await note(PublicDebateSchema.parse({ ...page, contributions: [{ ...contribution, not_checked: true }, later] })))).toEqual([]);
    expect(notChecked(await note(page))).toEqual([]);
  });
});
