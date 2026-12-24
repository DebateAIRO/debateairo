// @vitest-environment jsdom

import { codesCardDone, codesCardDue, hostCodesCard, oweCodesCard } from "../../apps/ui/lib/codesCardLater.js";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { RunProjectionSchema } from "../../packages/contract/src/index.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import { CATALOG, digPart, harness, mountMap, page, resetHarness, seededAnswer, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * "Delete this debate" on the owner's debate page (`/debates/<id>`): drawn in the head under the Private mark on the owner's own
 * finished private debate, never on a public one, someone else's, a dig or a running debate; once deleted, the page draws none of
 * the debate again and replaces itself with the person's list, which says it was deleted.
 */

const REF = "f1000000-0000-4000-8000-000000000001";
const GRANT = "g".repeat(43);

const scene = vi.hoisted(() => ({
  stage: "PRIVATE" as string,
  visibility: {} as Record<string, unknown> | Error,
  deletes: [] as [string, string][],
  remove: null as null | (() => Promise<unknown>)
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
    }]
  ];
  for (const [name, set] of privateNow) {
    it(`on ${name}: shown`, async () => {
      scene.visibility = { state: "PRIVATE", public_ref: null };
      set();
      await mountMap(1600);
      expect(opener()).not.toBeNull();
    });
  }

  const nots: [string, () => void][] = [
    ["a debate whose Make public waits for its checks", () => { scene.visibility = { state: "PRIVATE", public_ref: null, publish_wait: { state: "WAITING" } }; }],
    ["a public debate", () => { scene.stage = "PUBLIC"; scene.visibility = { state: "PUBLISHED", public_ref: REF }; }],
    ["someone else's debate (the owner-only read refuses)", () => { scene.visibility = new ContractHttpError("NOT_FOUND", 404, "x", "NOT_FOUND"); }],
    ["a dig", () => { harness.answer = seededAnswer(crypto.randomUUID(), { dig: digPart(crypto.randomUUID(), 1) }); }],
    ["a dig made on someone else's page (a contribution)", () => {
      harness.answer = seededAnswer(crypto.randomUUID(), { contribution: { public_ref: REF, state: "CHECKING" } } as never);
    }],
    ["a running debate", () => {
      harness.run = RunProjectionSchema.parse({ run_ref: "r", question_line: "A question still being asked?", state: "RUNNING", terminal_reason: null, hold_until: null });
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

// Migration 0261: a failed debate the team ended can never go on, so its person may delete it from its stopped page, with the same dialog.
describe("a failed debate the team ended", () => {
  const failed = (extra: Record<string, unknown>) => RunProjectionSchema.parse({ run_ref: "r", question_line: "A question that stopped?", state: "FAILED",
    terminal_reason: "RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED", hold_until: null, ...extra });
  const anywhere = (): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>("[data-delete-private-open]");

  it("offers Delete on its page; a failed debate that may still go on, or keeps failing, never", async () => {
    harness.run = failed({ ended: true });
    await mountMap(1600);
    expect(anywhere()?.textContent).toBe(CATALOG["v4.deletePrivate.open"]);
    await unmountMap();
    for (const extra of [{ keeps_failing: true }, { continuable: true }, {}]) {
      resetHarness();
      harness.run = failed(extra);
      await mountMap(1600);
      expect(anywhere(), JSON.stringify(extra)).toBeNull();
      await unmountMap();
    }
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

  it.each([["CLEANED", "DONE", "/debates?maps=all&deleted=1", "v4.deletePrivate.deleted"],
    ["PENDING", "PENDING", "/debates?maps=all&deleted=pending", "v4.deletePrivate.pending"]] as const)(
    "%s: none of the debate is drawn again, and the page replaces itself with the list", async (status, news, href, sentence) => {
      scene.remove = () => Promise.resolve({ status });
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
      expect(page().querySelector(`[data-deleted-here="${news}"]`)?.textContent).toBe(CATALOG[sentence]);
      expect(page().textContent).not.toContain(question);
      expect(page().querySelector("[data-debate-head]")).toBeNull();
      expect(leavePage).toHaveBeenCalledWith(href);
    });
});
