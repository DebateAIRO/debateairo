// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskRequestSchema, purposeLinesAskForResult, type PurposeLines } from "@debateai/contract";
import type { ContractClient } from "../../packages/contract/src/client.js";

/*
 * Intent first, integration step 2 (the pages join): one behaviour neither branch could test alone. The ask page (pages branch)
 * marks the outcome answer `result` in Start's purpose lines; the API (result branch) decides from those lines, with
 * `purposeLinesAskForResult`, whether the debate builds a result and is priced for one. Here the lines are the page's own: the
 * page is rendered, an answer is ticked and Start pressed; the purpose lines it hands to its submit go through the site's own
 * wire builder (`createDebate`) to the body it posts, and that body is read the way the API reads it (`AskRequestSchema`).
 * Only the session, the plan, the consent and the server are stood in; every text is made up.
 */
const submitted = vi.hoisted(() => ({ calls: [] as unknown[][], roomFor: [] as (boolean | undefined)[] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: "IN") => React.ReactNode }) => children("IN") }));
vi.mock("@/components/billing/RoomNotice", () => ({ RoomNotice: () => null, alreadyWaitingShown: () => false }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/lib/api", () => ({ heldSessionCookie: () => null, holdsNoSession: () => false, contractClient: { readAnswerIndex: async () => ({ items: [], open_runs: [] }), clarifyAsk: async () => V5 } }));
// Start waits out its Undo window before the send; here the window is 0.
vi.mock("@/lib/v4/startUndo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/v4/startUndo.js")>()), START_UNDO_MS: 0
}));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: (input: { wantsThing?: boolean }) => (submitted.roomFor.push(input.wantsThing), { planTier: "premium", planIsFree: false, planState: "KNOWN",
    submit: async (...args: unknown[]) => { submitted.calls.push(args); return { kind: "STOPPED" }; }, ensureConsent: async () => true,
    flagsCrisis: () => false, offerCrisisHelp: () => false, room: null, submitting: false, dialogs: null })
}));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { createDebate } from "../../apps/ui/lib/askApi.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const QUESTION = "How do I bake a panettone for the town contest?";
const OUTCOME_TEXT = "What should the answer give you?";
const RECIPE = "A complete recipe I can bake";
const RECIPE_BRIEF = "Every ingredient in grams, the schedule and the oven.";
/** The answer that gives the person no particular thing: its brief is null. */
const NO_RESULT = "Which published recipe to start from";
const OUTCOME = {
  text: OUTCOME_TEXT,
  answers: [RECIPE, NO_RESULT, "How to improve my recipe"],
  sentences: ["What I want to get is: a complete recipe I can bake.", "I want to know which published recipe to start from.",
    "I want to improve the recipe I already use."],
  briefs: [RECIPE_BRIEF, null, "Each change to my recipe, with its amount."],
  assumed: 0
};
const V5 = { source: "AI", outcome: OUTCOME, questions: [{ text: "Which contest?", answers: ["The town fair", "The national one"] }],
  purpose: { text: "What do you want the answer for?", answers: ["To win", "To learn"] } };
const CONFIG = {
  risk_tier: "standard", plan_tier: "premium", tier_source: "ASKER", tier_provenance_ref: "wire", composition_budget_tier: "low",
  as_of: "2026-12-21T10:00:00.000Z", depth: 1, decision_scope: "result mark wire"
} as never;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  submitted.calls = [];
  submitted.roomFor = [];
  window.history.replaceState(null, "", "/debates");
});

async function flush(): Promise<void> {
  for (let round = 0; round < 4; round += 1) await act(async () => { for (let tick = 0; tick < 10; tick += 1) await Promise.resolve(); });
}

function buttonNamed(name: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === name);
  if (found === undefined) throw new Error(`no button "${name}"`);
  return found;
}

async function press(name: string): Promise<void> {
  await act(async () => buttonNamed(name).click());
  await flush();
}

/** Renders the ask page, goes to step 2, ticks `answer` and presses Start; returns the purpose lines the page hands to its submit. */
async function linesAfterTicking(answer: string): Promise<PurposeLines> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(
    <V4AskClient catalog={CATALOG} homeCatalog={{}} newDebateCatalog={messages("newDebate")} billingCatalog={{}} locale="en" crisisCountryHint={null}
      initialQuestion={QUESTION} initialLevel="plain" />
  ));
  await press(CATALOG["v4.ask.continue"]!);
  await press(answer);
  await press(CATALOG["v4.start.start"]!);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await flush();
  expect(submitted.calls).toHaveLength(1);
  return submitted.calls[0]![4] as PurposeLines;
}

/** The body the site posts for those lines (its own wire builder), read the way the API reads an ask. */
async function bodyTheApiReads(lines: PurposeLines): Promise<ReturnType<typeof AskRequestSchema.parse>> {
  const submitAsk = vi.fn(async (_ask: Record<string, unknown>) => ({ run_ref: "run:wire" }));
  const client = { submitAsk, submitAskOrLanguageChoice: vi.fn() } as unknown as ContractClient;
  await createDebate(QUESTION, CONFIG, "test-token", client, undefined, undefined, lines);
  expect(submitAsk).toHaveBeenCalledTimes(1);
  // Through JSON, as on the wire.
  return AskRequestSchema.parse(JSON.parse(JSON.stringify(submitAsk.mock.calls[0]![0])));
}

describe("the page's result mark is the one the API reads", () => {
  it("an answer that asks for a thing: the posted body carries it marked `result`, and purposeLinesAskForResult is true for it", async () => {
    const lines = await linesAfterTicking(RECIPE);
    const body = await bodyTheApiReads(lines);
    expect(body.purpose_lines).toEqual({ answers: [{ question: OUTCOME_TEXT, answer: RECIPE, result: true, brief: RECIPE_BRIEF }] });
    expect(purposeLinesAskForResult(body.purpose_lines)).toBe(true);
  });

  // The end game, stage 1 (Task 6): the share shown before Start is read for the lines Start would send.
  it("the room is read for a thing exactly while Start's lines would ask for one", async () => {
    await linesAfterTicking(RECIPE);
    // Step 1 knows no answer yet.
    expect(submitted.roomFor[0]).toBe(false);
    expect(submitted.roomFor.at(-1)).toBe(true);
    await act(async () => root?.unmount());
    host?.remove();
    submitted.calls = [];
    submitted.roomFor = [];
    await linesAfterTicking(NO_RESULT);
    expect(submitted.roomFor.at(-1)).toBe(false);
  });

  it("the answer that gives no particular thing: no mark in the posted body, and purposeLinesAskForResult is false", async () => {
    const lines = await linesAfterTicking(NO_RESULT);
    const body = await bodyTheApiReads(lines);
    expect(body.purpose_lines).toEqual({ answers: [{ question: OUTCOME_TEXT, answer: NO_RESULT }] });
    expect(purposeLinesAskForResult(body.purpose_lines)).toBe(false);
  });
});
