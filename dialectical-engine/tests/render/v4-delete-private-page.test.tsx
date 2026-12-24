// @vitest-environment jsdom

import { codesCardDone, codesCardDue, hostCodesCard, oweCodesCard } from "../../apps/ui/lib/codesCardLater.js";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { RunProjectionSchema } from "../../packages/contract/src/index.js";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import { CATALOG, digPart, harness, mountMap, page, resetHarness, seededAnswer, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => {
  const stand = (await import("./v4-debate-harness.js")).loadMock(await original());
  return { ...stand, loadV4: async (id: string) => { await scene.readHeld; return stand.loadV4(id); } };
});
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * "Delete this debate" on the owner's debate page (`/debates/<id>`): drawn under the Private mark on the owner's own private debate on every
 * screen it can be on (waiting, running, paused, failed, finished), never on a public one, someone else's or a dig. Once deleted, the page
 * draws none of the debate again and replaces itself with the person's list, which says it was deleted; while the site still finishes, it
 * says how far it is, also when the address is opened again.
 */

const REF = "f1000000-0000-4000-8000-000000000001";
const GRANT = "g".repeat(43);

const scene = vi.hoisted(() => ({
  stage: "PRIVATE" as string,
  visibility: {} as Record<string, unknown> | Error,
  deletes: [] as [string, string][],
  remove: null as null | (() => Promise<unknown>),
  /** What the read of a kept Delete says: a state, or null for none kept. */
  deletion: null as string | null,
  deletionReads: 0,
  /** Set: a read of the debate waits for it before it answers. */
  readHeld: null as Promise<void> | null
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
      readRunVisibility: () => scene.visibility instanceof Error ? Promise.reject(scene.visibility) : Promise.resolve(scene.visibility),
      readAccountEmail: () => Promise.reject(new Error("no account read")),
      deletePrivateDebate: (runId: string, grant: string) => {
        scene.deletes.push([runId, grant]);
        return scene.remove === null ? Promise.resolve({ status: "CLEANED" }) : scene.remove();
      },
      readDebateDeletion: () => {
        scene.deletionReads += 1;
        return scene.deletion === null ? Promise.reject(new ContractHttpError("NOT_FOUND", 404, "x", "NOT_FOUND"))
          : Promise.resolve({ state: scene.deletion, asked_at: "2026-12-24T09:00:00.000Z" });
      }
    }
  };
});
vi.mock("@/lib/v4/publicState", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/v4/publicState.js")>();
  return {
    ...real,
    usePublicStage: (runId: string | null) => {
      if (runId === null || scene.stage === "PRIVATE") return null;
      return scene.stage === "PUBLIC" ? { kind: "PUBLIC" as const, publicRef: REF } : { kind: scene.stage };
    }
  };
});
// The security check stands in as one press that confirms with a grant for exactly what it was asked (its own tests run the real one).
vi.mock("@/components/auth/SecurityConfirmation", () => ({
  SecurityConfirmation: (props: { authorization: { action: string; target_run_id: string }; onConfirmed: (result: unknown) => void }) => (
    <div data-stand-in-security="" data-action={props.authorization.action}>
      <button type="button" onClick={() => props.onConfirmed({ status: "step_up_complete", csrf_token: "c".repeat(43),
        step_up_grant: { ...props.authorization, token: GRANT, expires_at: new Date(Date.now() + 300_000).toISOString() } })}>Confirm it is you</button>
    </div>
  )
}));

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  scene.stage = "PRIVATE";
  scene.visibility = { state: "PRIVATE", public_ref: null, may_publish: true };
  scene.deletes = [];
  scene.remove = null;
  scene.deletion = null;
  scene.deletionReads = 0;
  scene.readHeld = null;
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

const opener = (): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>("[data-debate-under-answer] [data-delete-private-open]");
const named = (name: string): HTMLButtonElement =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => (button.textContent ?? "").trim() === name)!;
async function press(element: HTMLElement): Promise<void> {
  await act(async () => element.click());
  await settle();
}

const unfinished = (extra: Record<string, unknown>) => RunProjectionSchema.parse({ run_ref: "r", question_line: "A question still being asked?",
  state: "RUNNING", terminal_reason: null, hold_until: null, ...extra });
const anywhere = (): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>("[data-delete-private-open]");
/** From the quiet line to the confirmed press. */
async function deleteIt(): Promise<void> {
  await press(anywhere()!);
  await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
  await press(named(publicEnglish["public.publication.permanentlyDelete"]));
  await press(named("Confirm it is you"));
}

describe("where the page draws Delete", () => {
  it("the owner's finished private debate: under the Private mark, in the owner's lines under the answer", async () => {
    await mountMap(1600);
    expect(opener()?.textContent).toBe(CATALOG["v4.deletePrivate.open"]);
    const owner = page().querySelector("[data-debate-under-answer] [data-debate-owner]")!;
    const lines = [...owner.children];
    expect(lines.findIndex((line) => line.hasAttribute("data-make-public"))).toBeLessThan(lines.findIndex((line) => line.hasAttribute("data-delete-private")));
  });

  it("also where Make public is not offered (a private debate that ran on Free and was kept private)", async () => {
    scene.stage = "KEPT_PRIVATE";
    scene.visibility = { state: "PRIVATE", public_ref: null, public_stage: "KEPT_PRIVATE" };
    await mountMap(1600);
    expect(opener()).not.toBeNull();
  });

  // What the server reads for these: private and no more (no `may_publish`, no stage), the shapes the old offer rule turned away.
  const privateNow: [string, () => void][] = [
    ["a Free debate finished and waiting for its end check", () => { harness.answer = seededAnswer(crypto.randomUUID(), {}, "FREE"); }],
    ["a Free debate with failed work", () => { harness.answer = seededAnswer(crypto.randomUUID(), {}, "FREE"); }],
    ["a paid debate with failed or queued work and no web part in its answer", () => {
      harness.answer = { ...seededAnswer(crypto.randomUUID()), web: undefined } as never;
    }],
    ["a debate whose Make public waits for its checks", () => { scene.visibility = { state: "PRIVATE", public_ref: null, publish_wait: { state: "WAITING" } }; }]
  ];
  for (const [name, set] of privateNow) {
    it(`on ${name}: shown`, async () => {
      scene.visibility = { state: "PRIVATE", public_ref: null };
      set();
      await mountMap(1600);
      expect(opener()).not.toBeNull();
    });
  }

  it.each([
    ["runs", {}, true],
    ["waits for a free place", { state: "QUEUED" }, false],
    ["is paused at the month's wall", { month_pause: { until: "2027-01-01T00:00:00.000Z", can_continue: false } }, false]
  ] as const)("on a debate that %s, before any path is there: shown under its question, and the warning is right", async (_name, extra, works) => {
    scene.visibility = { state: "PRIVATE", public_ref: null };
    const parsed = RunProjectionSchema.safeParse({ run_ref: "r", question_line: "A question still being asked?", state: "RUNNING", terminal_reason: null, hold_until: null, ...extra });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    harness.run = parsed.data as never;
    await mountMap(1600);
    expect(anywhere()?.textContent).toBe(CATALOG["v4.deletePrivate.open"]);
    await press(anywhere()!);
    expect(document.querySelector("[data-delete-private-still-worked]") !== null).toBe(works);
    // Over the page, not in the screen's own layer, which stands under the header.
    expect(document.querySelector("[data-delete-private-scrim]")!.parentElement).toBe(document.body);
  });

  it("a running dig whose links could not be read is known by its question: none", async () => {
    scene.visibility = { state: "PRIVATE", public_ref: null };
    harness.run = unfinished({ question_line: digQuestion({ kind: "picks", path: { id: "n-free", line: "Free buses" },
      picks: [{ kind: "OWN_VIEW", key: "own:n-free:1", group: "n-free", text: "Cars pollute city air" }] } as never, "Should buses be free?", CATALOG, "en") });
    await mountMap(1600);
    expect(anywhere()).toBeNull();
  });

  const nots: [string, () => void][] = [
    ["a public debate", () => { scene.stage = "PUBLIC"; scene.visibility = { state: "PUBLISHED", public_ref: REF }; }],
    ["someone else's debate (the owner-only read refuses)", () => { scene.visibility = new ContractHttpError("NOT_FOUND", 404, "x", "NOT_FOUND"); }],
    ["a dig", () => { harness.answer = seededAnswer(crypto.randomUUID(), { dig: digPart(crypto.randomUUID(), 1) }); }],
    ["a dig made on someone else's page (a contribution)", () => {
      harness.answer = seededAnswer(crypto.randomUUID(), { contribution: { public_ref: REF, state: "CHECKING" } } as never);
    }],
    ["a running dig, by the read's own word", () => {
      scene.visibility = { state: "PRIVATE", public_ref: null, dig: true };
      harness.run = unfinished({});
    }]
  ];
  for (const [name, set] of nots) {
    it(`never on ${name}`, async () => {
      set();
      await mountMap(1600);
      expect(page().querySelector("[data-delete-private-open]")).toBeNull();
    });
  }
});

// A failed debate, whether it may still go on or not, may be deleted from its stopped page, with the same dialog.
describe("a failed debate", () => {
  const failed = (extra: Record<string, unknown>) => RunProjectionSchema.parse({ run_ref: "r", question_line: "A question that stopped?", state: "FAILED",
    terminal_reason: "RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED", hold_until: null, ...extra });

  it.each([["ended by the team", { ended: true }], ["that keeps failing", { keeps_failing: true }], ["that may go on", { continuable: true }], ["and no more", {}]])(
    "%s: offers Delete on its page, and says nothing of work under way", async (_name, extra) => {
      harness.run = failed(extra);
      await mountMap(1600);
      expect(anywhere()?.textContent).toBe(CATALOG["v4.deletePrivate.open"]);
      await press(anywhere()!);
      expect(document.querySelector("[data-delete-private-still-worked]")).toBeNull();
    });

  it("taken back while it waited: offers Delete beside the ways on, sends it for this debate, and a dig taken back offers none", async () => {
    const back = { terminal_reason: "RUN_SETUP_FAILED:CANCELLED_BY_PERSON" };
    harness.run = failed(back);
    const runId = await mountMap(1600);
    const offered = page().querySelector("[data-taken-back] [data-delete-private-open]");
    expect(offered?.textContent).toBe(CATALOG["v4.deletePrivate.open"]);
    await press(anywhere()!);
    expect(document.querySelector("[data-delete-private-still-worked]")).toBeNull();
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    await press(named(publicEnglish["public.publication.permanentlyDelete"]));
    await press(named("Confirm it is you"));
    expect(scene.deletes).toEqual([[runId, GRANT]]);
    expect(page().querySelector("[data-deleted-here=\"DONE\"]")).not.toBeNull();
    expect(page().querySelector("[data-taken-back]")).toBeNull();
    await unmountMap();
    const digId = crypto.randomUUID();
    harness.records = { parent: { parent_run_id: crypto.randomUUID(), child_run_id: digId, places: ["path:n-mix"], mode: "quick",
      created_at: "2026-10-29T10:05:00.000Z" }, children: [] };
    harness.run = failed(back);
    await mountMap(1600, digId);
    expect(page().querySelector("[data-taken-back]")).not.toBeNull();
    expect(anywhere()).toBeNull();
  });

  it("a dig the team ended is never deleted from its own page: it belongs to its debate", async () => {
    const runId = crypto.randomUUID();
    harness.records = { parent: { parent_run_id: crypto.randomUUID(), child_run_id: runId, places: ["path:n-mix"], mode: "quick",
      created_at: "2026-10-29T10:05:00.000Z" }, children: [] };
    harness.run = failed({ ended: true });
    await mountMap(1600, runId);
    expect(anywhere()).toBeNull();
  });

  it("deleted: the stopped page is not drawn again, and the page replaces itself with the list", async () => {
    harness.run = failed({ ended: true });
    const leavePage = vi.fn();
    const runId = await mountMap(1600, crypto.randomUUID(), null, "background", null, leavePage);
    await press(anywhere()!);
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    await press(named(publicEnglish["public.publication.permanentlyDelete"]));
    await press(named("Confirm it is you"));
    await settle(5000);
    expect(scene.deletes[0]).toEqual([runId, GRANT]);
    expect(page().querySelector("[data-deleted-here=\"DONE\"]")?.textContent).toBe(CATALOG["v4.deletePrivate.deleted"]);
    expect(page().querySelector(".m4DebFailed")).toBeNull();
    expect(leavePage).toHaveBeenCalledWith("/debates?maps=all&deleted=1");
  });
});

describe("after a delete", () => {
  it("a recovery-codes card owed from a sign-in made during it is answered first; the page says the debate is deleted meanwhile", async () => {
    const stopHosting = hostCodesCard();
    try {
      scene.remove = () => { oweCodesCard(); return Promise.resolve({ status: "CLEANED" }); };
      const leavePage = vi.fn();
      await mountMap(1600, crypto.randomUUID(), null, "background", null, leavePage);
      await press(opener()!);
      await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
      await press(named(publicEnglish["public.publication.permanentlyDelete"]));
      await press(named("Confirm it is you"));
      await settle(5000);
      expect(page().querySelector("[data-deleted-here=\"DONE\"]")).not.toBeNull();
      expect(codesCardDue()).toBe(true);
      expect(leavePage).not.toHaveBeenCalled();
      await act(async () => { codesCardDone(); });
      expect(leavePage).toHaveBeenCalledExactlyOnceWith("/debates?maps=all&deleted=1");
    } finally {
      stopHosting();
    }
  });

  it("gone within the press: none of the debate is drawn again, and the page replaces itself with the list", async () => {
    const leavePage = vi.fn();
    const runId = await mountMap(1600, crypto.randomUUID(), null, "background", null, leavePage);
    const question = page().querySelector("[data-debate-title]")!.textContent!;
    await press(opener()!);
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    await press(named(publicEnglish["public.publication.permanentlyDelete"]));
    expect(document.querySelector("[data-stand-in-security]")?.getAttribute("data-action")).toBe("DELETE_PRIVATE_DEBATE");
    await press(named("Confirm it is you"));
    await settle(5000);
    expect(scene.deletes[0]).toEqual([runId, GRANT]);
    expect(page().querySelector('[data-deleted-here="DONE"]')?.textContent).toBe(CATALOG["v4.deletePrivate.deleted"]);
    expect(page().textContent).not.toContain(question);
    expect(page().querySelector("[data-debate-head]")).toBeNull();
    expect(leavePage).toHaveBeenCalledWith("/debates?maps=all&deleted=1");
  });

  it.each([["a finished debate", null], ["a running one", {}]])(
    "%s the site is still finishing: how far it is, by itself, then the list; sent once", async (_name, run) => {
      if (run !== null) harness.run = unfinished(run);
      scene.remove = () => Promise.resolve({ status: "PENDING" });
      scene.deletion = "MARKING";
      const leavePage = vi.fn();
      await mountMap(1600, crypto.randomUUID(), null, "background", null, leavePage);
      await deleteIt();
      const line = () => page().querySelector("[data-deletion-line]")?.textContent;
      expect(line()).toBe("Deleting your debate…");
      expect(page().querySelector("[data-debate-head], .m4DebFirstCard")).toBeNull();
      expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
      expect(document.activeElement?.tagName).toBe("H1");
      // The header offers nothing of the debate any more.
      expect(page().querySelector(".m4DebReportLink")).toBeNull();
      scene.deletion = "MARKED";
      await settle(3000);
      expect(line()).toBe("Your debate is being deleted. Nobody can read it any more, and we finish the rest by ourselves.");
      expect(page().querySelector("[data-deletion-state] h1")?.textContent).toBe("Your debate is being deleted");
      expect(leavePage).not.toHaveBeenCalled();
      scene.deletion = "DONE";
      await settle(3000);
      expect(leavePage).toHaveBeenCalledWith("/debates?maps=all&deleted=1");
      expect(scene.deletes).toHaveLength(1);
    });

  it("it went public before its turn: said, with the way back to the debate and no more reads", async () => {
    scene.remove = () => Promise.resolve({ status: "PENDING" });
    scene.deletion = "MARKING";
    const leavePage = vi.fn();
    const runId = await mountMap(1600, crypto.randomUUID(), null, "background", null, leavePage);
    await deleteIt();
    scene.deletion = "WENT_PUBLIC";
    await settle(3000);
    expect(page().querySelector("[data-deletion-line]")?.textContent).toBe(CATALOG["v4.deletePrivate.wentPublic"]);
    expect(page().querySelector("[data-deletion-state] h1")?.textContent).toBe("Delete this private debate");
    expect(page().querySelector(`a[href="/debates/${runId}"]`)?.textContent).toBe(CATALOG["v4.dock.open"]);
    const reads = scene.deletionReads;
    await settle(120_000);
    expect(scene.deletionReads).toBe(reads);
    expect(leavePage).not.toHaveBeenCalled();
  });

  it("the site is asked often for a minute, then rarely", async () => {
    scene.remove = () => Promise.resolve({ status: "PENDING" });
    scene.deletion = "MARKED";
    await mountMap(1600);
    await deleteIt();
    await settle(61_000);
    const first = scene.deletionReads;
    expect(first).toBeGreaterThan(20);
    await settle(120_000);
    expect(scene.deletionReads - first).toBeLessThanOrEqual(5);
  });
});

describe("a deleted debate's address opened again (a reload, another tab)", () => {
  const gone = () => { harness.loadError = new ContractHttpError("NOT_FOUND", 404, "x", "RUN_NOT_FOUND"); };
  it("still being finished: how far it is, never \"not found\"", async () => {
    gone();
    scene.deletion = "MARKED";
    await mountMap(1600);
    expect(page().querySelector("[data-deletion-line]")?.textContent).toBe(CATALOG["v4.deletePrivate.marked"]);
    expect(page().textContent).not.toContain(CATALOG["v4.debate.notFoundTitle"]);
  });

  it("gone already: said, and the page stays", async () => {
    gone();
    scene.deletion = "DONE";
    const leavePage = vi.fn();
    await mountMap(1600, crypto.randomUUID(), null, "background", null, leavePage);
    await settle(5000);
    expect(page().querySelector("[data-deletion-line]")?.textContent).toBe(CATALOG["v4.deletePrivate.deleted"]);
    expect(leavePage).not.toHaveBeenCalled();
  });

  it("never asked to be deleted: not found, as before", async () => {
    gone();
    await mountMap(1600);
    expect(page().textContent).toContain(CATALOG["v4.debate.notFoundTitle"]);
    expect(page().querySelector("[data-deletion-state]")).toBeNull();
  });
});

describe("while the Delete's dialog is open", () => {
  it("a read already on its way when the dialog opened, answered while it is open: the dialog stays", async () => {
    harness.run = unfinished({});
    await mountMap(1600);
    let answer!: () => void;
    scene.readHeld = new Promise<void>((resolve) => { answer = resolve; });
    await settle(60_000);
    await press(anywhere()!);
    harness.run = null;
    scene.readHeld = null;
    answer();
    await settle();
    expect(document.querySelector("[data-delete-private-dialog]")).not.toBeNull();
    await press(named(publicEnglish["public.publication.cancel"]));
    await settle(60_000);
    expect(page().querySelector("[data-debate-head]")).not.toBeNull();
  });

  it("the debate finishing does not take the dialog away; the page moves on once it closes", async () => {
    harness.run = unfinished({});
    await mountMap(1600);
    await press(anywhere()!);
    expect(document.querySelector("[data-delete-private-dialog]")).not.toBeNull();
    harness.run = null;
    await settle(60_000);
    expect(document.querySelector("[data-delete-private-dialog]")).not.toBeNull();
    await press(named(publicEnglish["public.publication.cancel"]));
    await settle(60_000);
    expect(page().querySelector("[data-debate-head]")).not.toBeNull();
    expect(opener()).not.toBeNull();
  });
});
