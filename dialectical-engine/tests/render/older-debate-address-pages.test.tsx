// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { RunProjectionSchema } from "../../packages/contract/src/index.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import { endsOn } from "../support/old-debate-address.js";
import { CATALOG, harness, mountMap, page, resetHarness, seededAnswer, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * What a person reads who opens a debate by its older address, for every kind of debate the older page showed: the website sends the address
 * on (next.config.mjs), and the page there draws the debate, or says why it does not. The signed-out visitor is in
 * signed-out-entry-points.test.tsx (`/debates/<id>`) and in tests/unit/older-debate-address.test.ts (the way back through sign-in).
 */
const RUN = "11111111-1111-4111-8111-111111111111";
const REF = "f1000000-0000-4000-8000-000000000001";

const scene = vi.hoisted(() => ({
  stage: null as null | { kind: string; publicRef?: string },
  visibility: {} as Record<string, unknown>,
  review: {} as unknown,
  deletion: null as string | null,
  /** The end-of-debate check removed a debate of this person's, and they were not told yet. */
  removed: false,
  noticesTaken: 0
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
      readPublishRequest: async () => ({ state: "NONE" }),
      readRunVisibility: async () => scene.visibility,
      readPublicationReview: async () => scene.review,
      takeRemovalNotice: async () => { scene.noticesTaken += 1; return { notice: scene.removed }; },
      readDebateDeletion: async () => {
        if (scene.deletion === null) throw new ContractHttpError("NOT_FOUND", 404, "x", "NOT_FOUND");
        return { state: scene.deletion, asked_at: "2026-12-24T09:00:00.000Z" };
      }
    }
  };
});
vi.mock("@/lib/v4/publicState", async (original) => ({
  ...await original<typeof import("../../apps/ui/lib/v4/publicState.js")>(),
  usePublicStage: (runId: string | null) => (runId === null ? null : scene.stage)
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("RELEASE_KEY", "");
  vi.stubEnv("DEBATEAI_SOURCE_REVISION", "e".repeat(40));
  resetHarness();
  scene.stage = null;
  scene.visibility = { state: "PRIVATE", public_ref: null, may_publish: true };
  scene.review = { flagged: false, state: "NONE", categories: [], asks_used: 0, may_ask: false, refusal: null };
  scene.deletion = null;
  scene.removed = false;
  scene.noticesTaken = 0;
});
afterEach(async () => {
  await unmountMap();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Opens the debate by its older address: the page is drawn for the id in the address the website sends it to. */
async function openByOldAddress(): Promise<string> {
  const there = await endsOn(`/debate/${RUN}`);
  const id = /^\/debates\/([^/?]+)$/u.exec(there)?.[1];
  if (id === undefined) throw new Error(`NOT_A_DEBATE_PAGE: ${there}`);
  await mountMap(1600, id);
  expect(window.location.pathname).toBe(`/debates/${RUN}`);
  return (page().textContent ?? "").replace(/\s+/gu, " ");
}
const gone = () => { harness.loadError = new ContractHttpError("NOT_FOUND", 404, "x", "RUN_NOT_FOUND"); };
const unserved = (extra: Record<string, unknown>) => RunProjectionSchema.parse({ run_ref: "r", question_line: "Should the tram run at night?",
  state: "RUNNING", terminal_reason: null, hold_until: null, ...extra });
const question = (): string => seededAnswer(RUN).question_line!;

describe("a debate opened by its older address", () => {
  it("the owner's private debate: the whole debate, its Make public and its Delete", async () => {
    expect(await openByOldAddress()).toContain(question());
    expect(page().querySelector("[data-make-public-open]")).not.toBeNull();
    expect(page().querySelector("[data-delete-private-open]")).not.toBeNull();
  });

  it("a public one: marked public, with its public page", async () => {
    scene.stage = { kind: "PUBLIC", publicRef: REF };
    scene.visibility = { state: "PUBLISHED", public_ref: REF };
    expect(await openByOldAddress()).toContain(question());
    expect(page().querySelector("[data-public-stage='PUBLIC']")).not.toBeNull();
    expect(page().querySelector("[data-make-public-open], [data-delete-private-open]")).toBeNull();
  });

  it("a Free one the end-of-debate check marked: the mark and Ask for approval", async () => {
    scene.visibility = { state: "PRIVATE", public_ref: null };
    scene.review = { flagged: true, state: "NONE", categories: ["HATE_SPEECH"], asks_used: 0, may_ask: true, refusal: null };
    const said = await openByOldAddress();
    expect(said).toContain(publicEnglish["public.publicationReview.flaggedLine"]);
    expect(said).toContain(publicEnglish["public.publicationReview.askButton"]);
  });

  it("one without a story, as the oldest ones are: its short answer and its points", async () => {
    harness.story = null;
    expect(await openByOldAddress()).toContain(question());
    expect(page().querySelector("[data-debate-under-answer]")).not.toBeNull();
  });

  it("one still running", async () => {
    harness.run = unserved({});
    expect(await openByOldAddress()).toContain("Should the tram run at night?");
  });

  it("one that stopped: its question, and never the words for one that is not there", async () => {
    harness.run = unserved({ state: "FAILED", terminal_reason: "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM" });
    const said = await openByOldAddress();
    expect(said).toContain("Should the tram run at night?");
    expect(said).not.toContain(CATALOG["v4.debate.notFoundTitle"]);
  });

  it.each(["somebody else's debate", "an id that never was a debate's"])("%s: not found, with nothing of a debate", async () => {
    gone();
    const said = await openByOldAddress();
    expect(said).toContain(CATALOG["v4.debate.notFoundTitle"]);
    expect(page().querySelector("[data-debate-under-answer], [data-debate-head]")).toBeNull();
  });

  it("one the end-of-debate check removed: its owner reads that, once, with where to find help, as on the older page", async () => {
    gone();
    scene.removed = true;
    await openByOldAddress();
    expect(document.querySelector("#removal-notice-title")).not.toBeNull();
    expect(scene.noticesTaken).toBe(1);
  });

  it("one that is simply not there, or that the person deleted, says nothing of a removal", async () => {
    gone();
    await openByOldAddress();
    expect(document.querySelector("#removal-notice-title")).toBeNull();
    await unmountMap();
    scene.removed = true;
    scene.noticesTaken = 0;
    scene.deletion = "DONE";
    await openByOldAddress();
    expect(document.querySelector("#removal-notice-title")).toBeNull();
    expect(scene.noticesTaken).toBe(0);
  });

  it("one being deleted: how far it is", async () => {
    gone();
    scene.deletion = "MARKED";
    const said = await openByOldAddress();
    expect(said).toContain(CATALOG["v4.deletePrivate.marked"]);
    expect(said).not.toContain(CATALOG["v4.debate.notFoundTitle"]);
  });

  it("one deleted: said so", async () => {
    gone();
    scene.deletion = "DONE";
    expect(await openByOldAddress()).toContain(CATALOG["v4.deletePrivate.deleted"]);
  });
});
