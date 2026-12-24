// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { PublicationReviewStateSchema, PublicDebateSchema, RunProjectionSchema, type PublicationReviewState } from "../../packages/contract/src/index.js";
import homeEnglish from "../../apps/ui/messages/en/home.json" with { type: "json" };
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import publicRomanian from "../../apps/ui/messages/ro/public.json" with { type: "json" };
import v4Romanian from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import { V4TeamApproval } from "../../apps/ui/components/v4/V4TeamApproval.js";
import { advance, CATALOG, digPart, harness, mountMap, page, resetHarness, seededAnswer, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * A Free debate goes public by itself, so it has no "Make public". When the end-of-debate check marked it, its owner reads that on the
 * debate's own page, under the answer, and asks for the team's approval there, with the words and the steps of the older page's panel.
 */

const REF = "f1000000-0000-4000-8000-000000000001";
const GRANT = "g".repeat(43);
const FREE = Object.freeze({ state: "PRIVATE", public_ref: null });
const review = (change: Partial<PublicationReviewState> = {}): PublicationReviewState => PublicationReviewStateSchema.parse({
  flagged: true, state: "NONE", categories: ["HATE_SPEECH"], asks_used: 0, may_ask: true, refusal: null, ...change });
const REFUSED = review({ state: "REFUSED", asks_used: 1, may_ask: true, refusal: { reason: "It insults a group of people.", decided_at: "2026-12-20T10:00:00.000Z" } });

const scene = vi.hoisted(() => ({
  stage: null as null | { kind: string; publicRef?: string },
  session: "OWNER" as "OWNER" | "OTHER" | "OUT",
  visibility: {} as Record<string, unknown> | Error,
  /** One answer for each read of the review (an Error: it fails); the last one stays. */
  reviews: [] as unknown[],
  reviewReads: [] as string[],
  asks: [] as [string, string][],
  ask: null as null | (() => Promise<unknown>),
  confirmations: [] as unknown[]
}));

const client = vi.hoisted(() => ({
  readPublicationReview: async (runId: string) => {
    scene.reviewReads.push(runId);
    const next = scene.reviews.length > 1 ? scene.reviews.shift() : scene.reviews[0];
    if (next instanceof Error) throw next;
    return next;
  },
  requestPublicationReview: async (runId: string, grant: string) => {
    scene.asks.push([runId, grant]);
    return scene.ask === null ? { state: "UNDER_REVIEW" } : scene.ask();
  }
}));

vi.mock("@/lib/api", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/api.js")>();
  return {
    ...real,
    validateSession: async () => { if (scene.session === "OUT") throw new Error("signed out"); },
    contractClient: {
      ...real.contractClient,
      ...client,
      readOwnPublicDebate: async (ref: string) => ({ run_id: scene.session === "OWNER" && ref === REF ? "owner-run" : null }),
      readPublicDebate: async () => { throw new Error("no public copy in this test"); },
      readPublishRequest: async () => ({ state: "NONE" }),
      readRunVisibility: async () => { if (scene.visibility instanceof Error) throw scene.visibility; return scene.visibility; }
    }
  };
});
vi.mock("@/lib/v4/publicState", async (original) => ({
  ...await original<typeof import("../../apps/ui/lib/v4/publicState.js")>(),
  usePublicStage: (runId: string | null) => (runId === null ? null : scene.stage)
}));
// The security check stands in as one press that confirms exactly what it was asked for.
vi.mock("@/components/auth/SecurityConfirmation", () => ({
  SecurityConfirmation: (props: { authorization: { action: string; target_run_id: string }; onConfirmed: (result: unknown) => void }) => (
    <button type="button" onClick={() => {
      scene.confirmations.push(props.authorization);
      props.onConfirmed({ status: "step_up_complete", csrf_token: "c".repeat(43),
        step_up_grant: { ...props.authorization, token: GRANT, expires_at: new Date(Date.now() + 300_000).toISOString() } });
    }}>Confirm it is you</button>
  )
}));

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  scene.stage = null;
  scene.session = "OWNER";
  scene.visibility = FREE;
  scene.reviews = [review()];
  scene.reviewReads = [];
  scene.asks = [];
  scene.ask = null;
  scene.confirmations = [];
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

const P = publicEnglish as Record<string, string>;
const flat = (node: Node | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const panel = (within: ParentNode = page()): HTMLElement | null => within.querySelector<HTMLElement>("[data-team-approval]");
const button = (name: string, within: ParentNode = page()): HTMLButtonElement =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((one) => flat(one) === name)!;
async function press(element: HTMLElement): Promise<void> {
  await act(async () => element.click());
  await settle();
}
async function askThrough(): Promise<void> {
  await press(button(P["public.publicationReview.askButton"]!, panel()!));
  await press(panel()!.querySelector<HTMLInputElement>("input[type=checkbox]")!);
  await press(button(P["public.publicationReview.askSubmit"]!, panel()!));
  await press(button("Confirm it is you", panel()!));
}

describe("a marked Free debate, opened by its owner on its own page", () => {
  it("says under the answer that it needs approval, what the check found, and offers to ask", async () => {
    await mountMap(1600);
    const shown = page().querySelector<HTMLElement>("[data-debate-under-answer] [data-debate-owner] [data-team-approval='NONE']")!;
    expect(shown).not.toBeNull();
    expect(flat(shown)).toContain(CATALOG["v4.makePublic.private"]);
    for (const key of ["public.publication.approvalRequired", "public.publicationReview.flaggedLine", "public.publicationReview.category.HATE_SPEECH"]) {
      expect(flat(shown), key).toContain(P[key]);
    }
    expect(button(P["public.publicationReview.askButton"]!, shown)).toBeDefined();
    // Not the press a paid debate has.
    expect(page().querySelector("[data-make-public]")).toBeNull();
  });

  it("asks as the older page did: the warning, the tick, the security check, then one request for this debate", async () => {
    const runId = await mountMap(1600);
    await press(button(P["public.publicationReview.askButton"]!, panel()!));
    expect(flat(panel())).toContain(P["public.publicationReview.askWarning"]);
    const send = (): HTMLButtonElement => button(P["public.publicationReview.askSubmit"]!, panel()!);
    expect(send().disabled).toBe(true);
    await press(panel()!.querySelector<HTMLInputElement>("input[type=checkbox]")!);
    expect(send().disabled).toBe(false);
    await press(send());
    expect(scene.asks).toEqual([]);
    await press(button("Confirm it is you", panel()!));
    expect(scene.confirmations).toEqual([{ action: "PUBLISH", target_run_id: runId }]);
    expect(scene.asks).toEqual([[runId, GRANT]]);
    expect(panel()!.getAttribute("data-team-approval")).toBe("UNDER_REVIEW");
    expect(flat(panel())).toContain(P["public.publicationReview.asked"]);
    expect(button(P["public.publicationReview.askButton"]!, panel()!)).toBeUndefined();
  });

  it("while the team reads it, says so and offers no second ask", async () => {
    scene.reviews = [review({ state: "UNDER_REVIEW", asks_used: 1, may_ask: false })];
    await mountMap(1600);
    expect(flat(panel())).toContain(P["public.publicationReview.underReview"]);
    expect(button(P["public.publicationReview.askButton"]!, panel()!)).toBeUndefined();
  });

  it("refused: the reason and how to challenge it, and one more ask while there is one", async () => {
    scene.reviews = [REFUSED];
    await mountMap(1600);
    expect(flat(panel())).toContain(P["public.publicationReview.statement.heading"]);
    expect(flat(panel())).toContain("It insults a group of people.");
    expect(button(P["public.publicationReview.askButton"]!, panel()!)).toBeDefined();
  });

  it("a request the server had already says so, and no second one is offered beside it", async () => {
    scene.ask = async () => { throw new ContractHttpError("HTTP_ERROR" as never, 409, "PENDING", "PUBLICATION_REVIEW_PENDING", null as never); };
    await mountMap(1600);
    await askThrough();
    expect(flat(panel())).toContain(P["public.publicationReview.pendingError"]);
    expect(button(P["public.publicationReview.askButton"]!, panel()!)).toBeUndefined();
  });

  it("shows by itself when the debate could not be read as the page opened, with no reload", async () => {
    scene.visibility = new Error("down");
    await mountMap(1600);
    expect(panel()).toBeNull();
    await advance(10_000);
    expect(panel()).toBeNull();
    scene.visibility = FREE;
    await advance(20_000);
    expect(panel()!.getAttribute("data-team-approval")).toBe("NONE");
    expect(button(P["public.publicationReview.askButton"]!, panel()!)).toBeDefined();
  });

  it("a site that never answers is asked a few times, not for ever, and not from a tab nobody looks at", async () => {
    scene.reviews = [new Error("down")];
    await mountMap(1600);
    const looked = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await advance(600_000);
    expect(scene.reviewReads).toHaveLength(1);
    looked.mockRestore();
    await advance(3_600_000);
    expect(scene.reviewReads).toHaveLength(9);
  });

  it("a read that failed is made again, so a short outage does not hide the mark", async () => {
    scene.reviews = [new Error("down"), review()];
    await mountMap(1600);
    expect(panel()).toBeNull();
    await advance(10_000);
    expect(panel()).not.toBeNull();
    expect(scene.reviewReads).toHaveLength(2);
  });
});

describe("where it never stands", () => {
  const nots: [string, () => void][] = [
    ["a Free debate the check did not mark", () => { scene.reviews = [review({ flagged: false, categories: [], may_ask: false })]; }],
    ["a debate the team approved (it goes public by itself)", () => { scene.reviews = [review({ state: "APPROVED", asks_used: 1, may_ask: false })]; }],
    ["a public debate", () => { scene.stage = { kind: "PUBLIC", publicRef: REF }; scene.visibility = { state: "PUBLISHED", public_ref: REF }; }],
    ["a debate the visibility read calls a dig", () => { scene.visibility = { ...FREE, dig: true }; }],
    ["a dig", () => { harness.answer = seededAnswer(crypto.randomUUID(), { dig: digPart(crypto.randomUUID(), 1) }); }],
    ["a debate still running", () => {
      harness.run = RunProjectionSchema.parse({ run_ref: "r", question_line: "A question still being asked?", state: "RUNNING", terminal_reason: null, hold_until: null });
    }]
  ];
  for (const [name, set] of nots) {
    it(name, async () => {
      set();
      await mountMap(1600);
      expect(panel()).toBeNull();
      expect(flat(page())).not.toContain(P["public.publicationReview.flaggedLine"]);
    });
  }

  it("a marked debate with a press of its own: only that press, whose answer is this panel", async () => {
    scene.visibility = { ...FREE, may_publish: true };
    await mountMap(1600);
    expect(page().querySelector("[data-make-public-open]")).not.toBeNull();
    expect(panel()).toBeNull();
    expect(scene.reviewReads).toEqual([]);
  });

  for (const who of ["OWNER", "OTHER", "OUT"] as const) {
    it(`the public address (${who === "OWNER" ? "its owner" : who === "OTHER" ? "another signed-in person" : "a visitor"})`, async () => {
      scene.session = who;
      const { PublicDebatePageClient } = await import("../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js");
      const host = document.createElement("main");
      document.body.append(host);
      const root: Root = createRoot(host);
      const debate = PublicDebateSchema.parse({ public_ref: REF, author_pseudonym: "Quiet Heron", question: "A question?", published_at: "2026-11-20T08:00:00.000Z",
        answer: { terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate", summary_segments: [{ text: "A summary." }],
          badges: [], residual_objections: [], reversal_point: "A turn.", as_of: "2026-11-20T08:00:00.000Z" } });
      await act(async () => root.render(<PublicDebatePageClient debate={debate} locale="en" storyLocale="en" storyCatalog={publicEnglish}
        publicCatalog={publicEnglish} homeCatalog={homeEnglish} v4Catalog={CATALOG} />));
      await settle();
      expect(panel(host)).toBeNull();
      expect(scene.reviewReads).toEqual([]);
      await act(async () => root.unmount());
      host.remove();
    });
  }

  it("for somebody else: the server answers that there is no such debate, and nothing is said of it", async () => {
    scene.reviews = [new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND", "RUN_NOT_FOUND")];
    await mountMap(1600);
    await advance(60_000);
    expect(panel()).toBeNull();
  });
});

describe("what the team decides while the page is open", () => {
  async function drawn(): Promise<{ host: HTMLElement; at: (round: number) => Promise<void>; end: () => Promise<void> }> {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const at = async (round: number): Promise<void> => {
      await act(async () => root.render(<V4TeamApproval runId="11111111-1111-4111-8111-111111111111" client={client as never} catalog={v4Romanian as never}
        publicCatalog={publicRomanian as never} placeRef={{ current: null }} round={round} />));
      await settle();
    };
    return { host, at, end: async () => { await act(async () => root.unmount()); host.remove(); } };
  }

  it("a refusal takes the place of the wait, in the reader's language; an approval leaves nothing", async () => {
    const waits = review({ state: "UNDER_REVIEW", asks_used: 1, may_ask: false });
    scene.reviews = [waits];
    const { host, at, end } = await drawn();
    await at(0);
    const words = publicRomanian as Record<string, string>;
    expect(flat(host)).toContain(words["public.publicationReview.underReview"]);
    scene.reviews = [REFUSED];
    await at(1);
    expect(flat(host)).toContain(words["public.publicationReview.statement.heading"]);
    expect(flat(host)).not.toContain(words["public.publicationReview.underReview"]);
    scene.reviews = [review({ state: "APPROVED", asks_used: 2, may_ask: false })];
    await at(2);
    expect(host.innerHTML).toBe("");
    await end();
  });

  it("something else changed: a half-filled ask stays as it is", async () => {
    const { host, at, end } = await drawn();
    await at(0);
    await press(button((publicRomanian as Record<string, string>)["public.publicationReview.askButton"]!, host));
    await press(host.querySelector<HTMLInputElement>("input[type=checkbox]")!);
    await at(1);
    expect(scene.reviewReads).toHaveLength(2);
    expect(host.querySelector<HTMLInputElement>("input[type=checkbox]")!.checked).toBe(true);
    await end();
  });
});
