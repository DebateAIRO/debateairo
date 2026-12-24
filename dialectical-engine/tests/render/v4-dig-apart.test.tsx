// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer } from "../../packages/contract/src/index.js";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import type { DigTarget, V4Path } from "../../apps/ui/lib/v4/types.js";
import { CATALOG, PATHS, advance, branch, buttonsNamed, digPart, harness, mountMap, openPath, page, panel, resetHarness, seededAnswer, settle, unmountMap }
  from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
// The page's own read of the list (the harness's, empty unless a test gives the rows the page has read).
vi.mock("@/lib/v4/digIndex", async (original) => ({ ...(await original<Record<string, unknown>>()), readQuestionIndex: async () => scene.pageIndex }));
// The dig's head, counted each time it is drawn (the real one draws).
vi.mock("@/components/v4/V4DigApart", async (original) => {
  const real = await original<typeof import("../../apps/ui/components/v4/V4DigApart.js")>();
  return { ...real, V4DigApart: (props: Parameters<typeof real.V4DigApart>[0]) => { scene.headDraws += 1; return real.V4DigApart(props); } };
});
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * A dig never stands alone: what a dig's own address (`/debates/<dig>`) shows, decided from what the page already reads.
 *   - a dig made on a public debate that is on that page when the address is opened: the public page at its path, replacing the address;
 *   - any other dig made on a public debate: a dig's own head in place of a debate's, which names the public debate and links to it and
 *     says what became of the dig; Delete only where the check refused it, else a line that says what the person can do; under it what
 *     the dig found (its map, its paths' points), with no answer block, report, Make public, public buttons or dig from it;
 *   - a dig whose own debate is gone: the same, saying so, with Delete when it has no digs of its own;
 *   - a dig of the person's own debate that is still there: the page as before.
 * The answer list and the visibility read are stood in with the server's shapes (made-up ids and texts).
 */

const REF = "f1000000-0000-4000-8000-000000000001";
const PUBLIC_QUESTION = "Should cities make public transport free?";
const path = { id: "n-free", line: "Free fares: did not hold. Buses fill with people who used to walk." } as unknown as V4Path;
const PUBLIC_DIG_LINE = digQuestion({ kind: "picks", path, picks: [{ kind: "OWN_VIEW", key: "own:n-free:1", group: "n-free", text: "Cars pollute city air" }] } as DigTarget,
  PUBLIC_QUESTION, CATALOG, "en");
const OWN_QUESTION = "Should my town close the centre to cars?";
const OWN_DIG_LINE = `Look deeper into this part of the answer: Shops lose trade.\n\nThis follows from an earlier question: “${OWN_QUESTION}”`;
const PERSONAL = { certainty: "REFUSED", grounds: ["PERSONAL_DATA"] };

const scene = vi.hoisted(() => ({
  /** What the debate page's own list read gives (lib/v4/digIndex.ts readQuestionIndex). */
  pageIndex: [] as unknown[],
  /** How many times the dig's own head was drawn. */
  headDraws: 0,
  visibility: {} as Record<string, unknown>,
  visibilityReads: 0,
  /** The answer list's row for the dig (null: the list does not have it). */
  row: null as Record<string, unknown> | null,
  indexReads: 0,
  /** While set, the answer list's reads wait for it. */
  indexGate: null as Promise<void> | null,
  indexFails: false,
  longList: false,
  deletes: [] as [string, string][],
  deleteStatus: "CLEANED" as "CLEANED" | "PENDING",
  /** How far a kept Delete is, as the read of it says. */
  deletion: "MARKING"
}));

vi.mock("@/lib/api", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/api.js")>();
  return {
    ...real,
    validateSession: async () => undefined,
    contractClient: {
      ...real.contractClient,
      readOwnPublicDebate: async () => ({ run_id: null }),
      readPublicDebate: async () => { throw new Error("no public copy in this test"); },
      readRunVisibility: async () => { scene.visibilityReads += 1; return scene.visibility; },
      readAccountEmail: () => Promise.reject(new Error("no account read")),
      readAnswerIndex: async (limit: number, offset: number) => {
        scene.indexReads += 1;
        if (scene.indexGate !== null) await scene.indexGate;
        if (scene.indexFails) throw new Error("the list cannot be read");
        // A list longer than the page reads: the same row on every page, and a total past the last page it reads.
        if (scene.longList) return { items: [scene.row], open_runs: [], limit, offset, total: 41 * 128 };
        const items = scene.row === null || offset > 0 ? [] : [scene.row];
        return { items, open_runs: [], limit, offset, total: scene.row === null ? 0 : 1 };
      },
      deletePrivateDebate: async (runId: string, grant: string) => {
        scene.deletes.push([runId, grant]);
        return { status: scene.deleteStatus };
      },
      readDebateDeletion: async () => ({ state: scene.deletion, asked_at: "2026-12-24T09:00:00.000Z" })
    }
  };
});
// The security check stands in as one press that confirms with a grant for exactly what it was asked (its own tests run the real one).
vi.mock("@/components/auth/SecurityConfirmation", () => ({
  SecurityConfirmation: (props: { authorization: { action: string; target_run_id: string }; onConfirmed: (result: unknown) => void }) => (
    <div data-stand-in-security="" data-action={props.authorization.action}>
      <button type="button" onClick={() => props.onConfirmed({ status: "step_up_complete", csrf_token: "c".repeat(43),
        step_up_grant: { ...props.authorization, token: "g".repeat(43), expires_at: new Date(Date.now() + 300_000).toISOString() } })}>Confirm it is you</button>
    </div>
  )
}));

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  scene.pageIndex = [];
  scene.headDraws = 0;
  scene.visibility = { state: "PRIVATE", public_ref: null, dig: true };
  scene.visibilityReads = 0;
  scene.row = null;
  scene.indexReads = 0;
  scene.indexGate = null;
  scene.indexFails = false;
  scene.longList = false;
  scene.deletes = [];
  scene.deleteStatus = "CLEANED";
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

type State = NonNullable<Answer["contribution"]>["state"];
const publicDig = (runId: string, state: State, extra: Record<string, unknown> = {}): Answer =>
  seededAnswer(runId, { question_line: PUBLIC_DIG_LINE, contribution: { public_ref: REF, state, rewrite: null, ...extra } } as never);
const apartPage = (): HTMLElement | null => page().querySelector<HTMLElement>("[data-dig-apart]");
const deleteLine = (): Element | null => page().querySelector("[data-delete-private], [data-delete-private-hold]");
const rowFor = (runId: string, extra: Record<string, unknown>) => ({
  answer_id: `a-${runId}`, run_ref: runId, answer_version: 1, question_line: PUBLIC_DIG_LINE, verdict_state: null, abstention: null,
  serve_state: "COMPOSED", staleness_state: "FRESH", builds_on_previous: false, created_at_sequence: 7, dug_on_public: true, ...extra
});

/** Nothing on the page offers what a debate of its own has: its head, answer block, report, Make public, public buttons, digging. */
function noDebateParts(): void {
  for (const part of ["[data-debate-head]", "[data-debate-under-answer]", "[data-make-public]", "[data-debate-report]", "[data-public-acts]", "[data-public-acts-held]",
    "[data-debate-title]", ".m4DebDeepest", "a[href$='/report']"]) {
    expect(page().querySelector(part), part).toBeNull();
  }
  expect(page().textContent).not.toContain(CATALOG["v4.nest.deepest"]);
  digAnswerShown();
}

/** The dig's own short answer is there, named as what the dig found, never as a debate's answer; the paths come after it. */
function digAnswerShown(): void {
  const card = page().querySelector<HTMLElement>(".m4AnswerCard")!;
  expect(card).not.toBeNull();
  expect(card.getAttribute("aria-label")).toBe("What this dig found");
  expect(card.querySelector(".m4Eyebrow")!.textContent).toBe("AIWhat this dig found");
  expect(card.querySelector(".m4AnswerFoldLabel")!.textContent).toBe("What this dig found");
  expect(card.querySelector(".m4AnswerHeadline, .m4AnswerText")).not.toBeNull();
  expect(page().textContent).not.toContain(CATALOG["v4.panel.answerRoot"]);
  // Under the dig's head, and before its paths.
  expect(page().querySelector("[data-dig-apart]")!.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(card.compareDocumentPosition(page().querySelector(".mp-map")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

/** What the dig found is on the page as before (its map and the panel of its paths, with their points), and no dig is offered from it. */
async function digContentShown(): Promise<void> {
  expect(page().querySelector(".mp-map")).not.toBeNull();
  expect(branch(PATHS.renew).textContent!.length).toBeGreaterThan(0);
  await openPath(PATHS.renew);
  expect(panel().querySelector("h2, h3")).not.toBeNull();
  expect(panel().textContent!.length).toBeGreaterThan(100);
  expect(buttonsNamed(CATALOG["v4.panel.dig"]!, panel())).toHaveLength(0);
  expect(buttonsNamed(CATALOG["v4.suggest.ownView"]!, panel())).toHaveLength(0);
  expect(panel().textContent).not.toContain(CATALOG["v4.nest.deepest"]);
}

describe("a dig the check refused: its own short page", () => {
  it("names the public debate and links to it, says why it stayed private, and offers Delete in a dig's words", async () => {
    const runId = crypto.randomUUID();
    harness.answer = publicDig(runId, "KEPT_PRIVATE", { refusal: PERSONAL });
    await mountMap(1600, runId);
    await settle();
    expect(apartPage()?.dataset.digApart).toBe("PUBLIC");
    expect(page().querySelector("h1")!.textContent).toBe("Your dig");
    const madeOn = page().querySelector("[data-dig-apart-made-on]")!;
    expect(madeOn.textContent).toBe(`You made this dig on the public debate: ${PUBLIC_QUESTION}`);
    expect(madeOn.querySelector("a")!.getAttribute("href")).toBe(`/public/debate/${REF}`);
    expect(page().querySelector(".m4ContributionNote")!.textContent)
      .toBe(CATALOG["v4.contribution.KEPT_PRIVATE_WHY"]!.replace("{why}", CATALOG["v4.refusal.why.PERSONAL_DATA"]!));
    noDebateParts();
    const opener = page().querySelector<HTMLButtonElement>("[data-delete-dig] [data-delete-private-open]");
    expect(opener?.textContent).toBe("Delete this dig");
    expect(page().querySelector("[data-dig-apart-no-delete]")).toBeNull();
    expect(page().querySelector("a[href='/debates?maps=all']")!.textContent).toBe("Back to My questions");
    await digContentShown();
  });

  it("its rewrite of the path, where there is one, is shown under the head with the state", async () => {
    const runId = crypto.randomUUID();
    harness.answer = publicDig(runId, "KEPT_PRIVATE", { rewrite: { line: "A rewritten line.", summary: "What the rewrite says.", fate: "PARTLY_HELD", what_changed: ["One thing changed."] } });
    await mountMap(1600, runId);
    await settle();
    const rewrite = apartPage()!.querySelector("[data-contribution-rewrite=READY]")!;
    expect(rewrite.textContent).toContain("A rewritten line.");
    expect(rewrite.textContent).toContain("One thing changed.");
    // Said once: the head's note is the page's only one.
    expect(page().querySelectorAll(".m4ContributionNote")).toHaveLength(1);
  });

  it("a refused dig with digs made from it: no Delete (they would be left with no debate), and the line with the address", async () => {
    const runId = crypto.randomUUID();
    harness.answer = publicDig(runId, "KEPT_PRIVATE");
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: crypto.randomUUID(), places: [], mode: "quick", created_at: "2026-12-01T10:00:00.000Z" }] };
    await mountMap(1600, runId);
    await settle();
    expect(apartPage()?.dataset.digApart).toBe("PUBLIC");
    expect(deleteLine()).toBeNull();
    expect(page().querySelector("[data-dig-apart-no-delete]")!.textContent).toBe(CATALOG["v4.digApart.hasDigs"]);
  });

  it("a dig made from it meanwhile stops the Delete: the records are read again as the dialog opens", async () => {
    const runId = crypto.randomUUID();
    harness.answer = publicDig(runId, "KEPT_PRIVATE");
    await mountMap(1600, runId);
    await settle();
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: crypto.randomUUID(), places: [], mode: "quick", created_at: "2026-12-01T10:00:00.000Z" }] };
    await act(async () => page().querySelector<HTMLButtonElement>("[data-delete-dig] [data-delete-private-open]")!.click());
    await settle();
    expect(document.querySelector("[data-delete-private-refused]")?.getAttribute("data-delete-private-refused")).toBe("NOT_OFFERED");
    expect(document.querySelector("[data-delete-private-ack]")).toBeNull();
    expect(scene.deletes).toEqual([]);
  });

  it("no Delete when the read says it is no dig, or when the answer read again no longer says the check refused it", async () => {
    const first = crypto.randomUUID();
    harness.answer = publicDig(first, "KEPT_PRIVATE");
    scene.visibility = { state: "PRIVATE", public_ref: null };
    await mountMap(1600, first);
    await settle();
    expect(apartPage()).not.toBeNull();
    expect(page().querySelector("[data-delete-private]")).toBeNull();
    await unmountMap();

    const second = crypto.randomUUID();
    harness.answer = publicDig(second, "KEPT_PRIVATE");
    scene.visibility = { state: "PRIVATE", public_ref: null, dig: true };
    harness.fresh = publicDig(second, "NOT_FINISHED");
    await mountMap(1600, second);
    await settle();
    expect(apartPage()).not.toBeNull();
    expect(page().querySelector("[data-delete-private]")).toBeNull();
  });
});

describe("after Delete on a dig's short page", () => {
  const named = (name: string): HTMLButtonElement =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => (button.textContent ?? "").trim() === name)!;
  async function press(element: HTMLElement): Promise<void> {
    await act(async () => element.click());
    await settle();
  }
  it.each([["CLEANED"], ["PENDING"]] as const)(
    "%s: the dig is deleted through the debate's route, sent once, and the page replaces itself with the list, which says the dig went", async (status) => {
      scene.deleteStatus = status;
      const runId = crypto.randomUUID();
      harness.answer = publicDig(runId, "KEPT_PRIVATE");
      const leavePage = vi.fn();
      await mountMap(1600, runId, null, "background", null, leavePage);
      await settle();
      await press(page().querySelector<HTMLButtonElement>("[data-delete-dig] [data-delete-private-open]")!);
      await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
      await press(named("Delete dig"));
      expect(document.querySelector("[data-stand-in-security]")?.getAttribute("data-action")).toBe("DELETE_PRIVATE_DEBATE");
      await press(named("Confirm it is you"));
      await settle(5000);
      expect(scene.deletes).toEqual([[runId, "g".repeat(43)]]);
      expect(apartPage()).toBeNull();
      if (status === "PENDING") {
        // The site is still finishing: said in a dig's words, by itself, until it is gone.
        expect(page().querySelector("[data-deletion-line]")?.textContent).toBe("Deleting…");
        expect(page().querySelector("[data-deletion-state] h1")?.textContent).toBe("Your dig is being deleted");
        expect(leavePage).not.toHaveBeenCalled();
        scene.deletion = "MARKED";
        await settle(3000);
        expect(page().querySelector("[data-deletion-line]")?.textContent)
          .toBe("Your dig is being deleted. Nobody can read it any more, and we finish the rest by ourselves.");
        scene.deletion = "DONE";
        await settle(3000);
      }
      expect(page().querySelector('[data-deleted-here="DIG_DONE"]')?.textContent).toBe("Your dig was deleted.");
      expect(leavePage).toHaveBeenCalledWith("/debates?maps=all&deleted=dig");
    });
});

describe("any other dig made on a public debate and not on its page: its own short page, never Delete", () => {
  const AFTER_CHECK = "If the check keeps this dig private, you can delete it here once the check has answered.";
  const BY_REQUEST = "To have this dig deleted, write to support@dezbatere.ro.";
  // A review may keep an allowed dig private, and an allowed dig's text stays stored when it is held or taken off the page: whom to ask, no promise.
  const ASK = "For questions about deleting this dig, write to support@dezbatere.ro.";
  for (const [state, line] of [["CHECKING", AFTER_CHECK], ["DELAYED", AFTER_CHECK], ["NOT_FINISHED", BY_REQUEST],
    ["KEPT_PRIVATE_BY_REVIEW", ASK], ["OFF_THE_PAGE_FOR_REVIEW", ASK], ["REMOVED_AFTER_REVIEW", ASK]] as const) {
    it(`${state}: what it found, and what the person can do instead of Delete`, async () => {
      const runId = crypto.randomUUID();
      harness.answer = publicDig(runId, state);
      await mountMap(1600, runId);
      await settle();
      expect(apartPage()?.dataset.digApart).toBe("PUBLIC");
      expect(page().querySelector(".m4ContributionNote")!.getAttribute("data-state")).toBe(state);
      expect(page().querySelector("[data-dig-apart-made-on] a")!.getAttribute("href")).toBe(`/public/debate/${REF}`);
      noDebateParts();
      expect(deleteLine()).toBeNull();
      expect(apartPage()!.querySelector("[data-dig-apart-no-delete]")!.textContent).toBe(line);
      expect(scene.visibilityReads).toBe(0);
      await digContentShown();
    });
  }

  it("a dig still being checked is read again on its short page, and once the check refused it, Delete is offered", async () => {
    const runId = crypto.randomUUID();
    harness.answer = publicDig(runId, "CHECKING");
    await mountMap(1600, runId);
    expect(deleteLine()).toBeNull();
    harness.fresh = publicDig(runId, "KEPT_PRIVATE");
    await advance(15_000);
    await settle();
    expect(page().querySelector(".m4ContributionNote")!.getAttribute("data-state")).toBe("KEPT_PRIVATE");
    expect(page().querySelector("[data-delete-dig] [data-delete-private-open]")).not.toBeNull();
    expect(page().querySelector("[data-dig-apart-no-delete]")).toBeNull();
  });
});

describe("a dig on a public page", () => {
  it("opened at its address: the public page at its path, in place of this address", async () => {
    const runId = crypto.randomUUID();
    harness.answer = publicDig(runId, "ON_THE_PAGE");
    scene.row = rowFor(runId, { dig_pick: "Cars pollute city air", dig_public_ref: REF, dig_public_place: "n-free" });
    const leavePage = vi.fn();
    await mountMap(1600, runId, null, "background", null, leavePage);
    await settle();
    expect(leavePage).toHaveBeenCalledWith(`/public/debate/${REF}?at=path%3An-free`);
    expect(leavePage).toHaveBeenCalledTimes(1);
  });

  it("a page the list does not name (gone, or not this dig's now): no move, its own short page links to the public debate", async () => {
    const runId = crypto.randomUUID();
    harness.answer = publicDig(runId, "ON_THE_PAGE");
    scene.row = rowFor(runId, { dig_pick: "Cars pollute city air" });
    let answerList: () => void = () => undefined;
    scene.indexGate = new Promise((resolve) => { answerList = resolve; });
    const leavePage = vi.fn();
    await mountMap(1600, runId, null, "background", null, leavePage);
    await settle();
    // While the list is asked where the dig shows, the page is loading: neither the dig's head nor a line to write to us flashes by.
    expect(scene.indexReads).toBe(1);
    expect(apartPage()).toBeNull();
    expect(page().querySelector("[data-dig-apart-no-delete], [data-debate-head]")).toBeNull();
    await act(async () => { answerList(); });
    await settle();
    expect(leavePage).not.toHaveBeenCalled();
    expect(apartPage()?.dataset.digApart).toBe("PUBLIC");
    expect(page().querySelector(".m4ContributionNote a")!.getAttribute("href")).toBe(`/public/debate/${REF}`);
    noDebateParts();
    expect(deleteLine()).toBeNull();
    // Allowed: the team can take it off the page, and its text stays without the name; the line promises no more.
    expect(apartPage()!.querySelector("[data-dig-apart-no-delete]")!.textContent)
      .toBe("To ask for this dig to be taken off the public page, write to support@dezbatere.ro.");
  });

  it("its first drawn frame is the loading look: the dig's head is never drawn before the list says where the page is", async () => {
    const runId = crypto.randomUUID();
    harness.answer = publicDig(runId, "ON_THE_PAGE");
    scene.row = rowFor(runId, { dig_public_ref: REF, dig_public_place: "n-free" });
    let answerList: () => void = () => undefined;
    scene.indexGate = new Promise((resolve) => { answerList = resolve; });
    const leavePage = vi.fn();
    // The finished dig handed over by the page's server, so its very first render already has the answer.
    const served = { kind: "SERVED" as const, runId, answer: harness.answer, story: harness.story, level: "background" as const };
    await mountMap(1600, runId, null, "background", served as never, leavePage);
    expect(scene.headDraws).toBe(0);
    expect(apartPage()).toBeNull();
    await act(async () => { answerList(); });
    await settle();
    expect(leavePage).toHaveBeenCalledWith(`/public/debate/${REF}?at=path%3An-free`);
    expect(scene.headDraws).toBe(0);
  });

  it("a list that never answers: after a bounded wait, the dig's own page, with no \"gone\" and no Delete", async () => {
    const runId = crypto.randomUUID();
    harness.answer = publicDig(runId, "ON_THE_PAGE");
    scene.indexGate = new Promise(() => undefined);
    const leavePage = vi.fn();
    await mountMap(1600, runId, null, "background", null, leavePage);
    await settle();
    expect(apartPage()).toBeNull();
    await advance(5_000);
    await settle();
    expect(apartPage()?.dataset.digApart).toBe("PUBLIC");
    expect(leavePage).not.toHaveBeenCalled();
    expect(page().textContent).not.toContain(CATALOG["v4.digApart.gone"]);
    expect(deleteLine()).toBeNull();
  });

  it("a dig whose check passes while the person is on its page is not taken away from them", async () => {
    const runId = crypto.randomUUID();
    harness.answer = publicDig(runId, "CHECKING");
    scene.row = rowFor(runId, { dig_public_ref: REF, dig_public_place: "n-free" });
    const leavePage = vi.fn();
    await mountMap(1600, runId, null, "background", null, leavePage);
    harness.fresh = publicDig(runId, "ON_THE_PAGE");
    await advance(15_000);
    await settle();
    expect(page().querySelector(".m4ContributionNote")!.getAttribute("data-state")).toBe("ON_THE_PAGE");
    expect(leavePage).not.toHaveBeenCalled();
    expect(scene.indexReads).toBe(0);
  });
});

describe("a dig whose own debate is gone", () => {
  const goneDig = (runId: string): Answer => seededAnswer(runId, { question_line: OWN_DIG_LINE });
  /** The dig's own row in the person's list: no public dig, dug from no run the list names. */
  const goneRow = (runId: string, extra: Record<string, unknown> = {}) => ({
    answer_id: `a-${runId}`, run_ref: runId, answer_version: 1, question_line: OWN_DIG_LINE, verdict_state: null, abstention: null,
    serve_state: "COMPOSED", staleness_state: "FRESH", builds_on_previous: false, created_at_sequence: 7, dug_on_public: false, ...extra
  });

  it("only when every read agrees: its page says so, shows what it found, and offers no Delete, only whom to write to", async () => {
    const runId = crypto.randomUUID();
    harness.answer = goneDig(runId);
    scene.row = goneRow(runId);
    await mountMap(1600, runId);
    await settle();
    expect(apartPage()?.dataset.digApart).toBe("GONE");
    expect(page().querySelector("[data-dig-apart-gone]")!.textContent).toBe("We can't find the debate this dig was made from. It was most likely deleted.");
    expect(page().querySelector("[data-dig-apart-words]")!.textContent).toBe("Look deeper into this part of the answer: Shops lose trade.");
    noDebateParts();
    expect(deleteLine()).toBeNull();
    expect(page().querySelector("[data-dig-apart-no-delete]")!.textContent).toBe("To have this dig deleted, write to support@dezbatere.ro.");
    // It can be read.
    await digContentShown();
  });

  it("the whole list is read after the page is drawn, and only once the server says it is a dig", async () => {
    const runId = crypto.randomUUID();
    harness.answer = goneDig(runId);
    scene.row = goneRow(runId);
    let answerList: () => void = () => undefined;
    scene.indexGate = new Promise((resolve) => { answerList = resolve; });
    await mountMap(1600, runId);
    await settle();
    // The dig is drawn while the list is read; the visibility read came first.
    expect(scene.visibilityReads).toBe(1);
    expect(scene.indexReads).toBe(1);
    expect(page().querySelector(".mp-map")).not.toBeNull();
    expect(apartPage()).toBeNull();
    await act(async () => { answerList(); });
    await settle();
    expect(apartPage()?.dataset.digApart).toBe("GONE");
  });

  it("an older dig whose debate the page found by its text reads neither the visibility nor the whole list", async () => {
    const runId = crypto.randomUUID();
    harness.answer = goneDig(runId);
    scene.row = goneRow(runId);
    scene.pageIndex = [
      { runId, questionLine: OWN_DIG_LINE, createdAtSequence: 20, firstSequence: 20 },
      { runId: crypto.randomUUID(), questionLine: OWN_QUESTION, createdAtSequence: 10, firstSequence: 10 }
    ];
    await mountMap(1600, runId);
    await advance(10_000);
    await settle();
    expect(scene.visibilityReads).toBe(0);
    expect(scene.indexReads).toBe(0);
    expect(apartPage()).toBeNull();
    // Its back link names the debate it found.
    expect(page().textContent).toContain(OWN_QUESTION);
  });

  it("leaving the page part-way stops the whole-list read: no further page is asked for, and nothing is concluded", async () => {
    const runId = crypto.randomUUID();
    harness.answer = goneDig(runId);
    scene.row = goneRow(runId);
    scene.longList = true;
    let answerList: () => void = () => undefined;
    scene.indexGate = new Promise((resolve) => { answerList = resolve; });
    await mountMap(1600, runId);
    await settle();
    expect(scene.indexReads).toBe(1);
    await unmountMap();
    answerList();
    await settle();
    await advance(10_000);
    expect(scene.indexReads).toBe(1);
  });

  it("a dig with digs of its own: no Delete, and the line with the same address", async () => {
    const runId = crypto.randomUUID();
    harness.answer = goneDig(runId);
    scene.row = goneRow(runId);
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: crypto.randomUUID(), places: [], mode: "quick", created_at: "2026-12-01T10:00:00.000Z" }] };
    await mountMap(1600, runId);
    await settle();
    expect(apartPage()?.dataset.digApart).toBe("GONE");
    expect(deleteLine()).toBeNull();
    expect(page().querySelector("[data-dig-apart-no-delete]")!.textContent)
      .toBe("Other digs were made from this dig, so it cannot be deleted here. To have it deleted with them, write to support@dezbatere.ro.");
    digAnswerShown();
  });

  const asBefore: [string, (runId: string) => void][] = [
    ["the server does not say it is a dig", (runId) => { scene.row = goneRow(runId); scene.visibility = { state: "PRIVATE", public_ref: null }; }],
    ["its records name its debate", (runId) => {
      scene.row = goneRow(runId);
      harness.records = { parent: { parent_run_id: crypto.randomUUID(), child_run_id: "x", places: [], mode: "quick", created_at: "2026-12-01T10:00:00.000Z" }, children: [] };
    }],
    // The answer leaves out a contribution it failed to read: the list's row is then the one word, and a public dig's row says so.
    ["its row says it was made on a public debate", (runId) => { scene.row = goneRow(runId, { dug_on_public: true, dig_pick: "Shops lose trade" }); }],
    ["its row does not say whether it was made on a public debate", (runId) => { scene.row = { ...goneRow(runId), dug_on_public: undefined }; }],
    ["its row names the run it was dug from", (runId) => { scene.row = goneRow(runId, { dug_from: crypto.randomUUID() }); }],
    ["the list has no row for it", () => { scene.row = null; }],
    ["the list cannot be read", (runId) => { scene.row = goneRow(runId); scene.indexFails = true; }],
    ["the list is longer than the page reads (cut short)", (runId) => { scene.row = goneRow(runId); scene.longList = true; }]
  ];
  for (const [name, set] of asBefore) {
    it(`the page as before, no "gone" and no Delete, when ${name}`, async () => {
      const runId = crypto.randomUUID();
      harness.answer = goneDig(runId);
      set(runId);
      await mountMap(1600, runId);
      await settle();
      expect(apartPage()).toBeNull();
      expect(page().querySelector("[data-debate-head]")).not.toBeNull();
      expect(page().textContent).not.toContain(CATALOG["v4.digApart.gone"]);
      expect(deleteLine()).toBeNull();
      // The whole list is read only for a dig every cheaper sign calls a candidate: never with records, never for a run that is no dig.
      if (name === "its records name its debate") expect(scene.visibilityReads + scene.indexReads).toBe(0);
      if (name === "the server does not say it is a dig") expect(scene.indexReads).toBe(0);
    });
  }

  it("the page as before when the dig's records cannot be read", async () => {
    const runId = crypto.randomUUID();
    harness.answer = goneDig(runId);
    scene.row = goneRow(runId);
    Object.defineProperty(harness, "records", { configurable: true, get: () => { throw new Error("the records cannot be read"); }, set: () => undefined });
    try {
      await mountMap(1600, runId);
      await advance(10_000);
      await settle();
      expect(apartPage()).toBeNull();
      expect(page().textContent).not.toContain(CATALOG["v4.digApart.gone"]);
      expect(deleteLine()).toBeNull();
      expect(scene.indexReads).toBe(0);
    } finally {
      Object.defineProperty(harness, "records", { configurable: true, enumerable: true, writable: true, value: { parent: null, children: [] } });
    }
  });

  it("an answer that carries the dig's contribution is a public dig's page, never \"gone\", whatever the list says", async () => {
    const runId = crypto.randomUUID();
    harness.answer = { ...publicDig(runId, "ON_THE_PAGE"), question_line: OWN_DIG_LINE } as Answer;
    scene.row = goneRow(runId);
    await mountMap(1600, runId);
    await settle();
    expect(apartPage()?.dataset.digApart).toBe("PUBLIC");
    expect(page().textContent).not.toContain(CATALOG["v4.digApart.gone"]);
    expect(deleteLine()).toBeNull();
  });
});

describe("a dig of the person's own debate", () => {
  it("keeps its map, from which a deeper dig is made: no short page, no visibility read for it, no move", async () => {
    const runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId, { question_line: OWN_DIG_LINE, dig: digPart(crypto.randomUUID(), 1) });
    const leavePage = vi.fn();
    await mountMap(1600, runId, null, "background", null, leavePage);
    await settle();
    expect(apartPage()).toBeNull();
    // The parts the short page leaves out are there on a debate's page, so their absence above means something.
    for (const part of ["[data-debate-head]", ".m4DebGrid", ".mp-map", "[data-debate-title]"]) expect(page().querySelector(part), part).not.toBeNull();
    expect(leavePage).not.toHaveBeenCalled();
    expect(scene.visibilityReads).toBe(0);
    expect(scene.indexReads).toBe(0);
    // Its paths still offer a dig, so their absence on a page of its own means something.
    await openPath(PATHS.renew);
    expect(buttonsNamed(CATALOG["v4.panel.dig"]!, panel()).length + buttonsNamed(CATALOG["v4.suggest.ownView"]!, panel()).length).toBeGreaterThan(0);
  });

  it("a debate that is no dig reads nothing more and is drawn as before", async () => {
    const runId = crypto.randomUUID();
    await mountMap(1600, runId);
    await act(async () => { await settle(); });
    expect(apartPage()).toBeNull();
    expect(scene.indexReads).toBe(0);
    // Its answer block is the debate's, as before.
    const card = page().querySelector<HTMLElement>(".m4AnswerCard")!;
    expect(card.getAttribute("aria-label")).toBe(CATALOG["v4.answerCard.region"]);
    expect(card.hasAttribute("data-answer-label")).toBe(false);
    expect(card.querySelector(".m4Eyebrow")!.textContent).toBe(`AI${CATALOG["v4.panel.answerRoot"]!}`);
    expect(card.querySelector(".m4AnswerFoldLabel")!.textContent).toBe(CATALOG["v4.answerCard.folded"]);
    expect(page().textContent).not.toContain("What this dig found");
  });
});
