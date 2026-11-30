// @vitest-environment jsdom
/*
 * A path's or a dig's AI calls (owner, 30 Nov): one folded line, "AI calls: 40", that opens to one mark per call grouped by
 * what the calls were for, a retry as a faded mark. Counts only. The marks are hidden from screen readers and each group
 * says the same in words.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CallCount, RunCalls } from "@debateai/contract";
import { V4CallsFold, V4CallsPicture } from "../../apps/ui/components/v4/V4Calls.js";
import { callsTotal, digCallCounts, mergedCallCounts, pathCallCounts } from "../../apps/ui/lib/v4/runCalls.js";
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };

const catalog = v4English as Record<string, string>;
const PATH_FOUR: readonly CallCount[] = [
  { kind: "WEB", calls: 6, retries: 0 }, { kind: "ARGUING", calls: 5, retries: 2 }, { kind: "SCORING", calls: 15, retries: 1 },
  { kind: "CHECKING", calls: 5, retries: 0 }, { kind: "SUMMING", calls: 5, retries: 1 }
];
const CALLS: RunCalls = {
  run_ref: "7fcd7ff8-ef1c-4969-afc6-5a7bcf272bf2",
  paths: [{ path_id: "b1", counts: [{ kind: "ARGUING", calls: 5, retries: 0 }] }, { path_id: "b4", counts: [...PATH_FOUR] }],
  whole: [{ kind: "SUMMING", calls: 2, retries: 0 }, { kind: "STORY", calls: 3, retries: 0 }]
};

function picture(counts: readonly CallCount[], scope: "path" | "dig" = "path"): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<V4CallsPicture counts={counts} scope={scope} catalog={catalog} />);
  return host;
}

describe("the calls picture", () => {
  it("draws one group per kind, in order, with one mark per call and a faded mark per retry", () => {
    const host = picture(PATH_FOUR);
    const groups = [...host.querySelectorAll("li.m4Calls-kind")];
    expect(groups.map((group) => group.getAttribute("data-kind"))).toEqual(["WEB", "ARGUING", "SCORING", "CHECKING", "SUMMING"]);
    const arguing = groups[1]!;
    expect(arguing.querySelectorAll(".m4Calls-m").length).toBe(7);
    expect(arguing.querySelectorAll(".m4Calls-m.again").length).toBe(2);
    expect(arguing.querySelector(".m4Calls-n")?.textContent).toBe("7");
    expect(host.querySelector(".m4Calls-cap")?.textContent).toBe("Each mark is one call an AI made for this path.");
    expect(host.querySelector(".m4Calls-again")?.textContent).toContain("A faded mark is a call made again");
  });

  it("says each group in words for a screen reader, and hides the marks", () => {
    const host = picture(PATH_FOUR);
    expect(host.querySelector("ul")?.getAttribute("aria-label")).toBe("AI calls by what they were for");
    expect([...host.querySelectorAll("li .sr")].map((one) => one.textContent)).toEqual([
      "Reading the web: 6", "Arguing: 7 Made again: 2.", "Scoring: 16 Made again: 1.", "Checking: 5", "Summing up: 6 Made again: 1."
    ]);
    for (const marks of host.querySelectorAll(".m4Calls-marks")) expect(marks.getAttribute("aria-hidden")).toBe("true");
  });

  it("names the dig in a dig's caption, and leaves out the faded-mark line when nothing was made again", () => {
    const host = picture([{ kind: "WEB", calls: 2, retries: 0 }, { kind: "OTHER", calls: 1, retries: 0 }], "dig");
    expect(host.querySelector(".m4Calls-cap")?.textContent).toBe("Each mark is one call an AI made for this dig.");
    expect(host.querySelector(".m4Calls-again")).toBeNull();
    expect(host.querySelector("li[data-kind=OTHER] .m4Calls-name")?.textContent).toBe("Other work");
  });

  it("is one closed line with the total, and nothing at all without calls", () => {
    const html = renderToStaticMarkup(<V4CallsFold counts={PATH_FOUR} scope="path" catalog={catalog} look="panel" />);
    expect(html).toContain("AI calls: 40");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toMatch(/\$|USD|cent|credit/iu);
    expect(renderToStaticMarkup(<V4CallsFold counts={null} scope="path" catalog={catalog} look="public" />)).toBe("");
    expect(renderToStaticMarkup(<V4CallsFold counts={[]} scope="path" catalog={catalog} look="public" />)).toBe("");
  });
});

describe("the counts the picture reads", () => {
  it("finds a path's counts, adds a dig's up by kind, and totals them", () => {
    expect(pathCallCounts(CALLS, "b4")).toEqual(PATH_FOUR);
    expect(pathCallCounts(CALLS, "b2")).toBeNull();
    expect(pathCallCounts(null, "b1")).toBeNull();
    expect(digCallCounts(CALLS)).toEqual([
      { kind: "WEB", calls: 6, retries: 0 }, { kind: "ARGUING", calls: 10, retries: 2 }, { kind: "SCORING", calls: 15, retries: 1 },
      { kind: "CHECKING", calls: 5, retries: 0 }, { kind: "SUMMING", calls: 7, retries: 1 }, { kind: "STORY", calls: 3, retries: 0 }
    ]);
    expect(callsTotal(PATH_FOUR)).toBe(40);
    expect(mergedCallCounts([[{ kind: "STORY", calls: 1, retries: 0 }], [{ kind: "WEB", calls: 1, retries: 1 }]]).map((one) => one.kind))
      .toEqual(["WEB", "STORY"]);
  });
});
