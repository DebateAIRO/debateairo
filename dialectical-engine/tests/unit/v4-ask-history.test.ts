// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ASK_HISTORY_KEY, ASK_STEP_PARAM, askHistoryOf, stepOneAddress, stepTwoAddress, withAskHistory,
  namesAskWords, withoutAskHistory
} from "../../apps/ui/lib/v4/askHistory.js";
import { keepWordsInTab, resetTabKept } from "../../apps/ui/lib/v4/tabKept.js";

vi.mock("@/lib/contractClient", () => ({ contractClient: { readSession: async () => ({ asker_id: "maria" }) } }));
vi.mock("../../apps/ui/lib/contractClient.js", () => ({ contractClient: { readSession: async () => ({ asker_id: "maria" }) } }));

/*
 * V4 start step, Task 76c (read-f2, choose-f2, choose-f21; owner answer Q3 A): the ask page keeps its place, and after Start
 * the debate's id, in this tab's history entry, one key beside the router's own; the address only says it is step 2. The entry
 * names the words by a key and never holds them: they are in the tab's one item (v4-tab-kept.test.ts). Every text is made up.
 */
describe("the ask page's history entry (answer Q3)", () => {
  beforeEach(() => { resetTabKept(); window.sessionStorage.clear(); });
  /** The key of these words in this tab. */
  const lineOf = (words: string): string => keepWordsInTab(words);

  it("withAskHistory keeps every key already there (the router's) and sets only its own", () => {
    const routerState = { __NA: true, tree: [1] };
    const next = withAskHistory(routerState, { step: "read", words: "Q" });
    expect(next).toEqual({ __NA: true, tree: [1], v4ask: { step: "read", line: lineOf("Q") } });
    expect(JSON.stringify(withAskHistory(null, { step: "ask", words: "Mine alone" }))).not.toContain("Mine alone");
    expect(ASK_HISTORY_KEY).toBe("v4ask");
    // The state handed in is left as it was.
    expect(routerState).toEqual({ __NA: true, tree: [1] });
    // No state yet (a fresh tab), or a state that is no object: only the page's own key.
    expect(withAskHistory(null, { step: "ask", words: "Q" })).toEqual({ v4ask: { step: "ask", line: lineOf("Q") } });
    expect(withAskHistory("x", { step: "started", runId: "run-1" })).toEqual({ v4ask: { step: "started", runId: "run-1" } });
    // A second write replaces the page's key only.
    expect(withAskHistory(next, { step: "started", runId: "run-1" })).toEqual({ __NA: true, tree: [1], v4ask: { step: "started", runId: "run-1" } });
  });

  it("askHistoryOf reads the three shapes back, and nothing more than they hold", () => {
    expect(askHistoryOf(withAskHistory({ __NA: true }, { step: "ask", words: "Q" }))).toEqual({ step: "ask", words: "Q" });
    expect(askHistoryOf(withAskHistory({ __NA: true }, { step: "read", words: "Q" }))).toEqual({ step: "read", words: "Q" });
    expect(askHistoryOf(withAskHistory({ __NA: true }, { step: "started", runId: "run-1" }))).toEqual({ step: "started", runId: "run-1" });
    expect(askHistoryOf({ v4ask: { step: "read", line: lineOf("Q"), extra: 1 } })).toEqual({ step: "read", words: "Q" });
  });

  it("askHistoryOf refuses a foreign shape", () => {
    for (const state of [
      undefined, null, "v4ask", 7, [], {}, { __NA: true, tree: [1] }, { v4ask: null }, { v4ask: "read" }, { v4ask: ["read", "Q"] },
      { v4ask: { step: "read" } }, { v4ask: { step: "read", line: 5 } }, { v4ask: { step: "ask", line: "gone" } },
      // The words themselves in an entry, as before they had an item of their own, are never read.
      { v4ask: { step: "ask", words: "Q" } }, { v4ask: { step: "other", line: lineOf("Q") } }, { v4ask: { step: "started" } }, { v4ask: { step: "started", runId: 7 } },
      { v4ask: { step: "started", runId: "" } }, { v4ask: { step: "started", words: "Q" } }
    ]) {
      expect(askHistoryOf(state), JSON.stringify(state)).toBeNull();
    }
  });

  it("Task 76f (owner answer S1 A): a read entry keeps a string savedId; a number or an object there is dropped, the step and the words kept", () => {
    const saved = withAskHistory({ __NA: true, tree: [1] }, { step: "read", words: "Q", savedId: "4d7c1c4e-0000-4000-8000-000000000001" });
    expect(saved).toEqual({ __NA: true, tree: [1], v4ask: { step: "read", line: lineOf("Q"), savedId: "4d7c1c4e-0000-4000-8000-000000000001" } });
    expect(askHistoryOf(saved)).toEqual({ step: "read", words: "Q", savedId: "4d7c1c4e-0000-4000-8000-000000000001" });
    expect(askHistoryOf({ v4ask: { step: "read", line: lineOf("Q"), savedId: 7 } })).toEqual({ step: "read", words: "Q" });
    expect(askHistoryOf({ v4ask: { step: "read", line: lineOf("Q"), savedId: { id: "x" } } })).toEqual({ step: "read", words: "Q" });
    // Its words gone from this tab, the id is still of use: the account says whose question it is.
    expect(askHistoryOf({ v4ask: { step: "read", line: "gone", savedId: "4d7c1c4e-0000-4000-8000-000000000001" } }))
      .toEqual({ step: "read", words: "", savedId: "4d7c1c4e-0000-4000-8000-000000000001" });
    // Only step 2's entry names the saved question; step 1's never does.
    expect(askHistoryOf({ v4ask: { step: "ask", line: lineOf("Q"), savedId: "4d7c1c4e-0000-4000-8000-000000000001" } })).toEqual({ step: "ask", words: "Q" });
  });

  it("an entry of this page is told also when its words are gone, and is taken out of the state alone", () => {
    expect(namesAskWords({ __NA: true, v4ask: { step: "ask", line: "gone" } })).toBe(true);
    for (const state of [null, { __NA: true }, { v4ask: { step: "started", runId: "run-1" } }]) expect(namesAskWords(state)).toBe(false);
    expect(withoutAskHistory({ __NA: true, tree: [1], v4ask: { step: "ask", line: "gone" } })).toEqual({ __NA: true, tree: [1] });
  });

  it("the address says step 2 and keeps ?level=, never the words; step 1's address drops only the step", () => {
    expect(ASK_STEP_PARAM).toBe("step");
    expect(stepTwoAddress("")).toBe("?step=2");
    expect(stepTwoAddress("?topic=Should+Romania+build&again=run-0")).toBe("?step=2");
    expect(stepTwoAddress("?level=expert&topic=Should+Romania+build")).toBe("?step=2&level=expert");
    expect(stepOneAddress("/debates", "?step=2")).toBe("/debates");
    expect(stepOneAddress("/debates", "?step=2&level=plain")).toBe("/debates?level=plain");
    expect(stepOneAddress("/debates", "")).toBe("/debates");
  });

  it("no storage call in askHistory.ts or V4AskClient.tsx: only this tab's history entry (the v4-storage guard's rule)", () => {
    for (const file of ["lib/v4/askHistory.ts", "components/v4/V4AskClient.tsx"]) {
      const source = readFileSync(resolve(import.meta.dirname, "../../apps/ui", file), "utf8");
      expect(source, file).not.toMatch(/\.setItem\(|localStorage|sessionStorage|indexedDB|document\.cookie/);
    }
  });
});
