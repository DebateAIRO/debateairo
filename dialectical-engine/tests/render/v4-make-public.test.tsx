// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { PublicDebateSchema, RunProjectionSchema, type PublicationRefusalStatement } from "../../packages/contract/src/index.js";
import homeEnglish from "../../apps/ui/messages/en/home.json" with { type: "json" };
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import { CATALOG, digPart, harness, mountMap, page, resetHarness, seededAnswer, settle, unmountMap } from "./v4-debate-harness.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * "Make public" on the owner's own debate page: who is offered it (the server's word), the warning before anything is sent, the security
 * check and the publish press with its grant, and what each answer of the press leads the page to say. Nothing is said about the debate
 * being private unless a read made after the answer says so; a debate that turns out public is shown public.
 */

const REF = "f1000000-0000-4000-8000-000000000001";
const GRANT = "g".repeat(43);
const OFFERED = Object.freeze({ state: "PRIVATE", public_ref: null, may_publish: true });
const PUBLISHED = Object.freeze({ state: "PUBLISHED", public_ref: REF });

const scene = vi.hoisted(() => ({
  stage: "PRIVATE" as string,
  session: "OWNER" as "OWNER" | "OTHER" | "OUT",
  publish: null as null | ((runId: string, grant: string) => Promise<unknown>),
  presses: [] as [string, string][],
  confirmations: [] as unknown[],
  review: null as unknown,
  /** What the visibility read answers (an Error: it fails); `reads` first, one per read, then this. */
  visibility: {} as Record<string, unknown> | Error,
  reads: [] as (Record<string, unknown> | Error)[],
  readCount: 0,
  /** Set: the next visibility read waits for this. */
  held: null as Promise<unknown> | null,
  account: null as Record<string, unknown> | Error | null,
  notice: true as boolean | Error,
  noticeTaken: 0
}));

vi.mock("@/lib/api", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/api.js")>();
  const answer = (value: Record<string, unknown> | Error) => value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  return {
    ...real,
    validateSession: async () => {
      if (scene.session === "OUT") throw new Error("signed out");
    },
    contractClient: {
      ...real.contractClient,
      readOwnPublicDebate: async (ref: string) => ({ run_id: scene.session === "OWNER" && ref === REF ? "owner-run" : null }),
      readPublicDebate: async () => { throw new Error("no public copy in this test"); },
      publishRun: (runId: string, grant: string) => {
        scene.presses.push([runId, grant]);
        return scene.publish === null ? Promise.resolve({ state: "PUBLISHED", public_ref: REF }) : scene.publish(runId, grant);
      },
      readPublicationReview: async () => scene.review,
      readRunVisibility: () => {
        scene.readCount += 1;
        if (scene.held !== null) {
          const held = scene.held;
          scene.held = null;
          return held;
        }
        return answer(scene.reads.length > 0 ? scene.reads.shift()! : scene.visibility);
      },
      readAccountEmail: () => scene.account === null ? Promise.reject(new Error("no account read")) : answer(scene.account),
      requestPublicationReview: async () => ({ state: "UNDER_REVIEW" }),
      takeRemovalNotice: async () => {
        scene.noticeTaken += 1;
        if (scene.notice instanceof Error) throw scene.notice;
        return { notice: scene.notice };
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
      if (scene.stage === "PENDING") return undefined;
      return scene.stage === "PUBLIC" ? { kind: "PUBLIC" as const, publicRef: REF } : { kind: scene.stage };
    }
  };
});
// The security check stands in as two presses: confirmed (with a grant for exactly what it was asked) and stopped. Its own errors are its
// own (tests/render/v4-make-public-confirm.test.tsx runs the real one).
vi.mock("@/components/auth/SecurityConfirmation", () => ({
  SecurityConfirmation: (props: { authorization: { action: string; target_run_id: string }; onConfirmed: (result: unknown) => void;
    onError?: unknown; onCancel?: () => void }) => {
    scene.confirmations.push({ ...props.authorization, handsErrorsOut: props.onError !== undefined });
    return (
      <div data-stand-in-security="">
        <button type="button" onClick={() => props.onConfirmed({ status: "step_up_complete", csrf_token: "c".repeat(43),
          step_up_grant: { ...props.authorization, token: GRANT, expires_at: new Date(Date.now() + 300_000).toISOString() } })}>Confirm it is you</button>
        <button type="button" onClick={() => props.onCancel?.()}>Stop</button>
      </div>
    );
  }
}));

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  scene.stage = "PRIVATE";
  scene.session = "OWNER";
  scene.publish = null;
  scene.presses = [];
  scene.confirmations = [];
  scene.review = { flagged: true, state: "NONE", categories: ["SUICIDE_OR_HARM_TO_OTHERS"], asks_used: 0, may_ask: true, refusal: null };
  scene.visibility = OFFERED;
  scene.reads = [];
  scene.readCount = 0;
  scene.held = null;
  scene.account = { email: "maria@example.com", recovery_email: null, pending: null, pseudonym: "CobaltFalcon4821" };
  scene.notice = true;
  scene.noticeTaken = 0;
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

const flat = (node: Node | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const opener = (): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>("[data-debate-head] [data-make-public-open]");
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("[data-make-public-dialog]");
const place = (): HTMLElement | null => page().querySelector<HTMLElement>("[data-debate-head] [data-mark-place]");
const said = (): string => flat(page().querySelector("[data-make-public-said]"));
const madeSaid = (): string => flat(page().querySelector("[data-made-public-said]"));
const named = (name: string, within: ParentNode = document): HTMLButtonElement =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((button) => flat(button) === name)!;
async function press(element: HTMLElement): Promise<void> {
  await act(async () => element.click());
  await settle();
}
async function escape(): Promise<void> {
  await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
}
/** Opens the warning, presses its "Make public" and confirms it is the owner. */
async function pressThrough(): Promise<void> {
  await press(opener()!);
  await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
  await press(named("Confirm it is you"));
}
const http = (status: number, serverCode: string, statement: PublicationRefusalStatement | null = null) =>
  new ContractHttpError("HTTP_ERROR" as never, status, serverCode, serverCode, statement as never);
const failing = (status: number, serverCode: string) => async () => { throw http(status, serverCode); };

describe("who is offered Make public: only where the server says so", () => {
  it("the owner's finished private debate the visibility read offers: a quiet Private mark with Make public, in the mark's place", async () => {
    await mountMap(1600);
    expect(place()!.querySelector("[data-public-stage='PRIVATE']")!.textContent).toContain(CATALOG["v4.makePublic.private"]);
    expect(flat(opener())).toBe(CATALOG["v4.makePublic.open"]);
  });

  const nots: [string, () => void][] = [
    ["a debate the read does not offer (an older API, or a Free debate on its own word)", () => { scene.visibility = { state: "PRIVATE", public_ref: null }; }],
    ["a debate whose read fails", () => { scene.visibility = new Error("down"); }],
    ["a dig", () => { harness.answer = seededAnswer(crypto.randomUUID(), { dig: digPart(crypto.randomUUID(), 1) }); }],
    ["a dig made on someone else's page (a contribution)", () => {
      harness.answer = seededAnswer(crypto.randomUUID(), { contribution: { public_ref: REF, state: "CHECKING" } } as never);
    }],
    ["a public debate", () => { scene.stage = "PUBLIC"; }],
    ["a debate kept private by the check", () => { scene.stage = "KEPT_PRIVATE"; }],
    ["a running debate", () => {
      harness.run = RunProjectionSchema.parse({ run_ref: "r", question_line: "A question still being asked?", state: "RUNNING", terminal_reason: null, hold_until: null });
    }],
    ["a failed debate", () => {
      harness.run = RunProjectionSchema.parse({ run_ref: "r", question_line: "A question that failed?", state: "FAILED", terminal_reason: "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM", hold_until: null });
    }],
    ["a debate paused at the month wall", () => {
      harness.run = RunProjectionSchema.parse({ run_ref: "r", question_line: "A question paused?", state: "RUNNING", terminal_reason: null, hold_until: null,
        month_pause: { until: "2026-12-01T00:00:00.000Z", can_continue: true } });
    }]
  ];
  for (const [name, set] of nots) {
    it(`never on ${name}, and no empty place is left in the head`, async () => {
      set();
      await mountMap(1600);
      expect(page().querySelector("[data-make-public], [data-make-public-open]")).toBeNull();
      expect(page().querySelector("[data-make-public-hold]")).toBeNull();
    });
  }

  it("while its read is out, the mark's room is held, hidden from sight and from screen readers, so the head does not move when it answers", async () => {
    let answer: (value: unknown) => void = () => undefined;
    scene.held = new Promise((resolve) => { answer = resolve; });
    await mountMap(1600);
    const hold = page().querySelector<HTMLElement>("[data-debate-head] [data-make-public-hold]")!;
    expect(hold.getAttribute("aria-hidden")).toBe("true");
    expect(hold.classList.contains("v4HeadHeld")).toBe(true);
    expect(opener()).toBeNull();
    await act(async () => answer(OFFERED));
    await settle();
    expect(page().querySelector("[data-make-public-hold]")).toBeNull();
    expect(opener()).not.toBeNull();
  });

  for (const who of ["OWNER", "OTHER", "OUT"] as const) {
    it(`never at the public address (${who === "OWNER" ? "its owner" : who === "OTHER" ? "another signed-in person" : "a visitor"})`, async () => {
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
      expect(host.querySelector("[data-make-public], [data-make-public-open]")).toBeNull();
      await act(async () => root.unmount());
      host.remove();
    });
  }
});

describe("the tab goes to Google for the sign-in and comes back", () => {
  it("the warning is open again and nothing was made public: the person confirms once more", async () => {
    const runId = await mountMap(1600);
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    const trip = await toGoogleAndBack({ purpose: "CONFIRM", leave: unmountMap,
      load: async () => { await mountMap(1600, runId, null, "background", null, undefined, { reload: true }); await settle(); } });
    expect([trip.left, trip.after]).toEqual([true, null]);
    expect(dialog()!.getAttribute("data-make-public-step")).toBe("WARN");
    expect(scene.presses).toEqual([]);
  });
});

describe("the warning before anything is sent", () => {
  it("says what going public means, under the person's pen name, holds focus on Cancel, and sends nothing", async () => {
    await mountMap(1600);
    await press(opener()!);
    const open = dialog()!;
    expect(open.getAttribute("role")).toBe("dialog");
    expect(open.getAttribute("aria-modal")).toBe("true");
    expect(flat(open.querySelector("h2"))).toBe(CATALOG["v4.makePublic.title"]);
    for (const key of ["anyone", "forGood", "ownWords", "check", "others"]) expect(flat(open), key).toContain(CATALOG[`v4.makePublic.${key}`]);
    expect(flat(open.querySelector("[data-make-public-pen-name]"))).toBe(CATALOG["v4.makePublic.penName"]!.replace("{name}", "CobaltFalcon4821"));
    expect(document.activeElement).toBe(named(CATALOG["v4.makePublic.cancel"]!, open));
    expect(scene.presses).toEqual([]);
    expect(scene.confirmations).toEqual([]);
  });

  it("names no pen name when the account read gives none", async () => {
    scene.account = new Error("down");
    await mountMap(1600);
    await press(opener()!);
    expect(flat(dialog()!.querySelector("[data-make-public-pen-name]"))).toBe(CATALOG["v4.makePublic.penNameUnnamed"]);
  });

  it("Escape and Cancel close it with nothing sent, and focus goes back to Make public", async () => {
    await mountMap(1600);
    await press(opener()!);
    await escape();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener());
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.cancel"]!, dialog()!));
    expect(dialog()).toBeNull();
    expect(scene.presses).toEqual([]);
  });

  it("goes through the security check for exactly this debate, which says its own errors, then presses publish with its grant", async () => {
    const runId = await mountMap(1600);
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    expect(scene.confirmations).toEqual([{ action: "PUBLISH", target_run_id: runId, handsErrorsOut: false }]);
    expect(scene.presses).toEqual([]);
    await press(named("Confirm it is you"));
    expect(scene.presses).toEqual([[runId, GRANT]]);
  });

  it("Escape or Stop during the security check sends nothing, says so, and leaves Make public with focus", async () => {
    await mountMap(1600);
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    await escape();
    expect(dialog()).toBeNull();
    expect(said()).toBe(CATALOG["v4.makePublic.cancelled"]);
    expect(document.activeElement).toBe(opener());
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    await press(named("Stop"));
    expect(dialog()).toBeNull();
    expect(scene.presses).toEqual([]);
    expect(opener()).not.toBeNull();
  });

  it("a debate made public meanwhile (another tab): the press shows it public at once, says so, and opens no warning", async () => {
    await mountMap(1600);
    scene.visibility = PUBLISHED;
    await press(opener()!);
    expect(dialog()).toBeNull();
    expect(place()!.querySelector("[data-public-stage='PUBLIC'] a")!.getAttribute("href")).toBe(`/public/debate/${REF}`);
    expect(madeSaid()).toBe(CATALOG["v4.makePublic.alreadyPublic"]);
    expect(scene.confirmations).toEqual([]);
  });
});

describe("what the press led to", () => {
  it("while it runs: the mark says it is being checked, the wait says to stay; published: the Public mark, said aloud, focus on it", async () => {
    let finish: (value: unknown) => void = () => undefined;
    scene.publish = () => new Promise((resolve) => { finish = resolve; });
    await mountMap(1600);
    await pressThrough();
    expect(place()!.querySelector("[data-public-stage='BEING_CHECKED']")!.textContent).toContain(CATALOG["v4.publicMark.BEING_CHECKED"]);
    expect(opener()).toBeNull();
    expect(said()).toBe(CATALOG["v4.publicMark.BEING_CHECKED"]);
    expect(dialog()!.getAttribute("data-make-public-step")).toBe("CHECKING");
    expect(flat(dialog()!.querySelector("[data-make-public-checking]"))).toContain(CATALOG["v4.makePublic.checkingNote"]);
    expect(document.activeElement).toBe(dialog()!.querySelector("h2"));
    // The region that says it was there before the mark changed.
    const region = page().querySelector("[data-made-public-said]")!;
    await act(async () => finish({ state: "PUBLISHED", public_ref: REF }));
    await settle();
    expect(dialog()).toBeNull();
    const link = place()!.querySelector<HTMLAnchorElement>("[data-public-stage='PUBLIC'] a")!;
    expect(link.getAttribute("href")).toBe(`/public/debate/${REF}`);
    expect(page().querySelector("[data-made-public-said]")).toBe(region);
    expect(madeSaid()).toBe(CATALOG["v4.makePublic.published"]);
    expect(document.activeElement).toBe(link);
  });

  it("the wait's dialog can be closed while the check goes on; its answer opens it again", async () => {
    let finish: (value: unknown) => void = () => undefined;
    scene.publish = () => new Promise((_resolve, reject) => { finish = reject; });
    await mountMap(1600);
    await pressThrough();
    await escape();
    expect(dialog()).toBeNull();
    expect(place()!.querySelector("[data-public-stage='BEING_CHECKED']")).not.toBeNull();
    expect(document.activeElement).toBe(place());
    await act(async () => finish(http(503, "PUBLICATION_CHECK_UNAVAILABLE")));
    await settle();
    expect(dialog()!.getAttribute("data-make-public-step")).toBe("RESULT");
    expect(flat(dialog())).toContain(CATALOG["v4.makePublic.unavailable"]);
  });

  const cases: [string, () => Promise<unknown>, string, boolean][] = [
    ["a check that could not run", failing(503, "PUBLICATION_CHECK_UNAVAILABLE"), "unavailable", true],
    ["publishing not set up", failing(503, "PUBLICATION_UNAVAILABLE"), "publishingUnavailable", true],
    ["the owner's limit of tries", failing(429, "ADMISSION_RATE_LIMITED"), "limit", true],
    ["a dig", failing(409, "DIG_NOT_PUBLISHABLE"), "dig", false],
    ["a refused request", failing(400, "BAD_REQUEST"), "notAccepted", true],
    ["a grant that was not accepted, on a debate still private", failing(404, "RUN_NOT_FOUND"), "notAccepted", true]
  ];
  for (const [name, answer, key, again] of cases) {
    it(`${name}: says so in a dialog with Close; still private only because a read after it says so${again ? "; Make public again" : ""}`, async () => {
      scene.publish = answer;
      await mountMap(1600);
      const before = scene.readCount;
      await pressThrough();
      expect(scene.readCount).toBeGreaterThan(before + 1);
      const open = dialog()!;
      expect(flat(open.querySelector("h2"))).toBe(CATALOG["v4.makePublic.notPublishedTitle"]);
      expect(flat(open)).toContain(CATALOG[`v4.makePublic.${key}`]);
      expect(open.querySelector("[data-private-now]")!.getAttribute("data-private-now")).toBe("PRIVATE");
      expect(flat(open)).toContain(CATALOG["v4.makePublic.stillPrivate"]);
      expect(document.activeElement).toBe(open.querySelector("h2"));
      await press(named(CATALOG["v4.makePublic.close"]!, open));
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(place());
      expect(place()!.querySelector("[data-public-stage='PRIVATE']")).not.toBeNull();
      expect(opener() !== null).toBe(again);
    });
  }

  it("a read after the answer that fails: no word that it is private, only that it could not be checked", async () => {
    scene.publish = failing(503, "PUBLICATION_CHECK_UNAVAILABLE");
    await mountMap(1600);
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    scene.visibility = new Error("down");
    await press(named("Confirm it is you"));
    const open = dialog()!;
    expect(open.querySelector("[data-private-now]")!.getAttribute("data-private-now")).toBe("UNKNOWN");
    expect(flat(open)).toContain(CATALOG["v4.makePublic.readFailed"]);
    expect(flat(open)).not.toContain(CATALOG["v4.makePublic.stillPrivate"]);
  });

  it("two tabs: the other tab published it, so the press meets the route's 404; the read after it shows it public, never 'still private'", async () => {
    scene.publish = failing(404, "RUN_NOT_FOUND");
    await mountMap(1600);
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    scene.visibility = PUBLISHED;
    await press(named("Confirm it is you"));
    expect(dialog()).toBeNull();
    expect(place()!.querySelector("[data-public-stage='PUBLIC']")).not.toBeNull();
    expect(madeSaid()).toBe(CATALOG["v4.makePublic.published"]);
    expect(page().textContent).not.toContain(CATALOG["v4.makePublic.stillPrivate"]);
    expect(page().textContent).not.toContain(CATALOG["v4.makePublic.notAccepted"]);
  });

  it("no answer (the website's server gave up while the API went on): says the check may still finish, nothing about private, no second press", async () => {
    scene.publish = failing(504, "GATEWAY_TIMEOUT");
    await mountMap(1600);
    await pressThrough();
    const open = dialog()!;
    expect(flat(open.querySelector("h2"))).toBe(CATALOG["v4.makePublic.noAnswerTitle"]);
    expect(flat(open)).toContain(CATALOG["v4.makePublic.unknown"]);
    expect(open.querySelector("[data-private-now]")).toBeNull();
    await press(named(CATALOG["v4.makePublic.close"]!, open));
    expect(opener()).toBeNull();
  });

  it("no answer, then the API published it after all: the read after the answer shows it public", async () => {
    scene.publish = failing(502, "BAD_GATEWAY");
    await mountMap(1600);
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    scene.visibility = PUBLISHED;
    await press(named("Confirm it is you"));
    expect(place()!.querySelector("[data-public-stage='PUBLIC']")).not.toBeNull();
    expect(madeSaid()).toBe(CATALOG["v4.makePublic.published"]);
  });

  it("a refusal: its statement of reasons in the dialog, shown only now; Close puts focus in the mark's place and 'Why' shows it again", async () => {
    const statement = { automated: true, visibility: "PRIVATE", outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS",
      personal_details: { parts: ["QUESTION"] } } as PublicationRefusalStatement;
    scene.publish = async () => { throw http(409, "PUBLICATION_CONTENT_REFUSED", statement); };
    await mountMap(1600);
    await pressThrough();
    const open = dialog()!;
    expect(open.querySelector("[data-publish-refused='BLOCK']")).not.toBeNull();
    for (const key of ["automated", "onlyNow", "appeal"]) expect(flat(open), key).toContain(CATALOG[`v4.makePublic.refused.${key}`]);
    expect(flat(open)).toContain(CATALOG["v4.makePublic.stillPrivate"]);
    // The head did not grow: the statement is in the dialog, not in the head.
    expect(page().querySelector("[data-debate-head] [data-publish-refused]")).toBe(open.querySelector("[data-publish-refused]"));
    expect(open.closest("[data-make-public-scrim]")).not.toBeNull();
    await press(named(CATALOG["v4.makePublic.close"]!, open));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(place());
    expect(opener()).toBeNull();
    await press(page().querySelector<HTMLButtonElement>("[data-make-public-why]")!);
    expect(dialog()!.querySelector("[data-publish-refused='BLOCK']")).not.toBeNull();
  });

  it("a doubt: the statement, and Make public can be pressed again", async () => {
    scene.publish = async () => { throw http(409, "PUBLICATION_CONTENT_REFUSED", { automated: true, visibility: "PRIVATE", outcome: "UNSURE", parts: ["QUESTION"],
      ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"] } } as PublicationRefusalStatement); };
    await mountMap(1600);
    await pressThrough();
    expect(flat(dialog())).toContain(CATALOG["v4.makePublic.refused.personal.UNSURE"]!.replace("{parts}", "the question"));
    await press(named(CATALOG["v4.makePublic.close"]!, dialog()!));
    expect(opener()).not.toBeNull();
  });

  it("needs approval: the older page's panel to ask the team for approval, in the dialog", async () => {
    scene.publish = failing(409, "PUBLICATION_APPROVAL_REQUIRED");
    await mountMap(1600);
    await pressThrough();
    const open = dialog()!;
    expect(flat(open)).toContain(publicEnglish["public.publication.approvalRequired"]);
    expect(open.querySelector("[data-publish-approval]")).not.toBeNull();
    expect(named(publicEnglish["public.publicationReview.askButton"], open)).toBeDefined();
    await press(named(CATALOG["v4.makePublic.close"]!, open));
    expect(opener()).toBeNull();
  });

  it("removed by the end-of-debate check during the press: the removal notice, taken once, instead of the debate", async () => {
    scene.publish = failing(410, "DEBATE_REMOVED_BY_CHECK");
    await mountMap(1600);
    await pressThrough();
    expect(scene.noticeTaken).toBe(1);
    expect(document.querySelector("[data-dialog='removal-notice']")).not.toBeNull();
    expect(page().querySelector("[data-removed-by-check='NOTICE']")).not.toBeNull();
    expect(page().querySelector("[data-debate-head]")).toBeNull();
    expect(dialog()).toBeNull();
  });

  it("removed, with no notice left to take: the plain line instead of the debate", async () => {
    scene.publish = failing(410, "DEBATE_REMOVED_BY_CHECK");
    scene.notice = false;
    await mountMap(1600);
    await pressThrough();
    expect(page().querySelector("[data-removed-by-check='PLAIN']")!.textContent).toContain(CATALOG["v4.makePublic.removed"]);
    expect(page().querySelector("[data-debate-head]")).toBeNull();
  });
});

describe("leaving while it is checked, and coming back", () => {
  it("the server keeps no stage for the press: coming back shows Private with Make public, or Public, and never the reasons", async () => {
    scene.publish = () => new Promise(() => undefined);
    const runId = await mountMap(1600);
    await pressThrough();
    expect(flat(dialog())).toContain(CATALOG["v4.makePublic.checkingNote"]);
    await unmountMap();
    // Back while the check still runs, or after a refusal: the read says private, as before the press.
    await mountMap(1600, runId);
    expect(place()!.querySelector("[data-public-stage='PRIVATE']")).not.toBeNull();
    expect(opener()).not.toBeNull();
    expect(page().querySelector("[data-publish-refused], [data-make-public-why]")).toBeNull();
    await unmountMap();
    // Back after it was published: Public.
    scene.visibility = PUBLISHED;
    await mountMap(1600, runId);
    expect(page().querySelector("[data-make-public]")).toBeNull();
  });
});
