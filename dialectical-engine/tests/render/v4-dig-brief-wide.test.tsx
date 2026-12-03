// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { DigBriefResponse } from "../../packages/contract/src/index.js";
import { V4DigBrief, type DigBriefWide } from "../../apps/ui/components/v4/V4DigBrief.js";
import type { DigBriefChoice } from "../../apps/ui/lib/v4/types.js";

/*
 * How wide in the dig brief: one path (the candidates argued against each other) is chosen first, with its usual share; one path for each
 * candidate is offered beside it with its own share where the server signed the candidates and the host prices a dig by its paths, and Start
 * sends the signed candidates as the dig's paths. Off, with the sentence why, when the plan's widest is narrower or the quota left does not
 * hold it. Without signed candidates, or without the host's pricing, the box says one path, as before. Made-up words.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const CATALOG = JSON.parse(readFileSync(resolve(__dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const CANDIDATES = ["A second pier", "More night ferries", "Dearer peak tickets"];
const BRIEF = { goal_question: "Which fix would halve the winter morning queue, and what follows from each?", candidates: CANDIDATES,
  done_when: "One fix is shown to halve it.", already_found: [], questions: [], needs_facts: false, note_for_debaters: "Weigh the three fixes.",
  note_per_candidate: "Argue how likely your path's fix is to halve the queue, and what would follow from it." };
const SIGNED = CANDIDATES.map((question, at) => ({ title: question, question, ref: `payload${String(at)}.signature${String(at)}` }));

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function render(answer: DigBriefResponse, wide: DigBriefWide | undefined): Promise<{ started: (DigBriefChoice | undefined)[] }> {
  const started: (DigBriefChoice | undefined)[] = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<V4DigBrief request={{ parent_run_id: "77777777-7777-4777-8777-777777777777", place: "w" }} fallback="The queue." searchesWeb
      shareLine="Usually about 3% of today." {...(wide === undefined ? {} : { wide })} onStart={(choice) => started.push(choice)} onCancel={() => undefined}
      catalog={CATALOG} read={async () => answer} />);
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return { started };
}
const wideOf = (over: Partial<DigBriefWide> = {}): DigBriefWide => ({ shareLine: (paths) => `Usually about ${String(paths * 3)}% of today.`, widest: 7,
  over: () => false, free: false, picks: false, locale: "en", ...over });
const q = <T extends Element>(selector: string): T | null => host!.querySelector<T>(selector);
const click = async (selector: string): Promise<void> => { await act(async () => { q<HTMLElement>(selector)!.click(); }); };

describe("How wide: one path, or one path for each candidate", () => {
  it("one path is chosen first with its share; the wider option shows its own share, and Start sends the signed candidates as paths", async () => {
    const { started } = await render({ source: "AI", brief: BRIEF, candidate_paths: SIGNED }, wideOf());
    expect(q<HTMLInputElement>("[data-dig-brief-wide-one]")!.checked).toBe(true);
    expect(q("[data-dig-brief-wide]")!.textContent).toContain("Usually about 3% of today.");
    expect(q("[data-dig-brief-wide]")!.textContent).toContain("One path for each candidate (3), each argued on its own.");
    expect(q("[data-dig-brief-wide]")!.textContent).toContain("Usually about 9% of today.");
    await click("[data-dig-brief-start]");
    expect(started[0]).not.toHaveProperty("paths");
    // One path goes with the note that weighs the candidates together; one path for each candidate with the note that tells each path to
    // argue how likely its candidate is and what would follow from it.
    expect(started[0]?.note).toBe(BRIEF.note_for_debaters);
    await click("[data-dig-brief-wide-each]");
    await click("[data-dig-brief-start]");
    expect(started[1]?.question).toBe(BRIEF.goal_question);
    expect(started[1]?.note).toBe(BRIEF.note_per_candidate);
    expect(started[1]?.paths).toEqual({ source: "DIG_PICKS", width: 3, chosen_by: "PERSON", paths: SIGNED.map((path, at) =>
      ({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref })) });
  });

  it("off, with the sentence why, when the plan's widest is narrower or the quota left does not hold it; Start then sends one path", async () => {
    const free = await render({ source: "AI", brief: BRIEF, candidate_paths: SIGNED }, wideOf({ widest: 2, free: true }));
    expect(q<HTMLInputElement>("[data-dig-brief-wide-each]")!.disabled).toBe(true);
    expect(q("[data-dig-brief-wide-why]")!.textContent).toBe("Free looks into up to 2 paths.");
    await click("[data-dig-brief-wide-each]");
    await click("[data-dig-brief-start]");
    expect(free.started[0]).not.toHaveProperty("paths");
    act(() => root?.unmount());
    host?.remove();
    await render({ source: "AI", brief: BRIEF, candidate_paths: SIGNED }, wideOf({ over: (paths) => paths > 1 }));
    expect(q<HTMLInputElement>("[data-dig-brief-wide-each]")!.disabled).toBe(true);
    expect(q("[data-dig-brief-wide-why]")!.textContent).toBe(CATALOG["v4.digBrief.perCandidateOver"]);
  });

  it("with the person's own view or a chosen suggestion in the box: off, with the sentence that such a dig argues one path", async () => {
    const { started } = await render({ source: "AI", brief: BRIEF, candidate_paths: SIGNED }, wideOf({ picks: true }));
    expect(q<HTMLInputElement>("[data-dig-brief-wide-each]")!.disabled).toBe(true);
    expect(q("[data-dig-brief-wide-why]")!.textContent).toBe(CATALOG["v4.digBrief.perCandidateWithViews"]);
    await click("[data-dig-brief-wide-each]");
    await click("[data-dig-brief-start]");
    expect(started[0]).not.toHaveProperty("paths");
  });

  it("the choice belongs to its point: the same box on another point starts at one path again", async () => {
    const started: (DigBriefChoice | undefined)[] = [];
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const at = (place: string) => <V4DigBrief request={{ parent_run_id: "77777777-7777-4777-8777-777777777777", place }} fallback="The queue." searchesWeb
      shareLine={null} wide={wideOf()} onStart={(choice) => started.push(choice)} onCancel={() => undefined} catalog={CATALOG}
      read={async () => ({ source: "AI", brief: BRIEF, candidate_paths: SIGNED })} />;
    await act(async () => { root!.render(at("w")); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await click("[data-dig-brief-wide-each]");
    expect(q<HTMLInputElement>("[data-dig-brief-wide-each]")!.checked).toBe(true);
    await act(async () => { root!.render(at("o:0")); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(q<HTMLInputElement>("[data-dig-brief-wide-one]")!.checked).toBe(true);
    await click("[data-dig-brief-start]");
    expect(started.at(-1)).not.toHaveProperty("paths");
  });

  it("a brief without the note for one path per candidate offers one path only, even with signed candidates", async () => {
    const { note_per_candidate: _note, ...older } = BRIEF;
    const { started } = await render({ source: "AI", brief: older, candidate_paths: SIGNED }, wideOf());
    expect(q("[data-dig-brief-wide-each]")).toBeNull();
    await click("[data-dig-brief-start]");
    expect(started[0]).not.toHaveProperty("paths");
    expect(started[0]?.note).toBe(BRIEF.note_for_debaters);
  });

  it("without signed candidates, or without the host's pricing, the box says one path, as before", async () => {
    await render({ source: "AI", brief: BRIEF }, wideOf());
    expect(q("[data-dig-brief-wide-each]")).toBeNull();
    expect(q("[data-dig-brief-wide]")!.textContent).toBe(CATALOG["v4.digBrief.onePath"]);
    act(() => root?.unmount());
    host?.remove();
    await render({ source: "AI", brief: BRIEF, candidate_paths: SIGNED }, undefined);
    expect(q("[data-dig-brief-wide-each]")).toBeNull();
  });
});
