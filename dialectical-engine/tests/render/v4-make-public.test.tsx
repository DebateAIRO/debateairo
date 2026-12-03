// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { PublicDebateSchema, RunProjectionSchema, type PublicationRefusalStatement } from "../../packages/contract/src/index.js";
import homeEnglish from "../../apps/ui/messages/en/home.json" with { type: "json" };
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
 * "Make public" on the owner's own debate page: who is offered it, the warning before anything is sent, the security check and the
 * publish press with its grant, and what each answer of the press says.
 */

const REF = "f1000000-0000-4000-8000-000000000001";
const GRANT = "g".repeat(43);

const scene = vi.hoisted(() => ({
  stage: "PRIVATE" as string,
  session: "OWNER" as "OWNER" | "OTHER" | "OUT",
  publish: null as null | ((runId: string, grant: string) => Promise<unknown>),
  presses: [] as [string, string][],
  confirmations: [] as unknown[],
  review: null as unknown,
  visibility: { state: "PRIVATE", public_ref: null } as Record<string, unknown>
}));

vi.mock("@/lib/api", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/api.js")>();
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
      readRunVisibility: async () => scene.visibility,
      requestPublicationReview: async () => ({ state: "UNDER_REVIEW" })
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
// The security check stands in as two presses: confirmed (with a grant for exactly what it was asked) and refused; and the way out to a
// sign-in provider, which is where the page leaves its address for the way back.
vi.mock("@/components/auth/SecurityConfirmation", () => ({
  SecurityConfirmation: (props: { authorization: { action: string; target_run_id: string }; onConfirmed: (result: unknown) => void;
    onError?: (failure: unknown) => void; onCancel?: () => void; onBeforeProviderRedirect?: (context: unknown) => unknown }) => {
    scene.confirmations.push(props.authorization);
    return (
      <div data-stand-in-security="">
        <button type="button" onClick={() => props.onConfirmed({ status: "step_up_complete", csrf_token: "c".repeat(43),
          step_up_grant: { ...props.authorization, token: GRANT, expires_at: new Date(Date.now() + 300_000).toISOString() } })}>Confirm it is you</button>
        <button type="button" onClick={() => props.onError?.(new Error("refused"))}>Refuse</button>
        <button type="button" onClick={() => props.onCancel?.()}>Stop</button>
        <button type="button" onClick={() => void props.onBeforeProviderRedirect?.({ authorization: props.authorization, isCurrent: () => true })}>Provider</button>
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
  scene.visibility = { state: "PRIVATE", public_ref: null };
  try { window.sessionStorage.clear(); } catch { /* none */ }
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

const flat = (node: Node | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const opener = (): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>("[data-debate-head] [data-make-public-open]");
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("[data-make-public-dialog]");
const named = (name: string, within: ParentNode = document): HTMLButtonElement =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((button) => flat(button) === name)!;
async function press(element: HTMLElement): Promise<void> {
  await act(async () => element.click());
  await settle();
}
/** Opens the warning, presses its "Make public" and confirms it is the owner. */
async function pressThrough(): Promise<void> {
  await press(opener()!);
  await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
  await press(named("Confirm it is you"));
}

describe("who is offered Make public", () => {
  it("the owner of a finished private debate that ran on a paid plan: a quiet Private mark with Make public, in the mark's place", async () => {
    await mountMap(1600);
    const place = page().querySelector<HTMLElement>("[data-debate-head] [data-debate-owner] [data-mark-place]")!;
    expect(place.querySelector("[data-public-stage='PRIVATE']")!.textContent).toContain(CATALOG["v4.makePublic.private"]);
    expect(flat(opener())).toBe(CATALOG["v4.makePublic.open"]);
  });

  const nots: [string, () => void][] = [
    ["a dig", () => { const runId = crypto.randomUUID(); harness.answer = seededAnswer(runId, { dig: digPart(crypto.randomUUID(), 1) }); }],
    ["a debate that ran on Free", () => { harness.answer = seededAnswer(crypto.randomUUID(), {}, "FREE"); }],
    ["a public debate", () => { scene.stage = "PUBLIC"; }],
    ["a debate kept private by the check", () => { scene.stage = "KEPT_PRIVATE"; }],
    ["a debate whose visibility is not known yet", () => { scene.stage = "PENDING"; }],
    ["a debate whose own visibility read says it is a dig", () => { scene.visibility = { state: "PRIVATE", public_ref: null, dig: true }; }],
    ["a running debate", () => {
      harness.run = RunProjectionSchema.parse({ run_ref: "r", question_line: "A question still being asked?", state: "RUNNING", terminal_reason: null, hold_until: null });
    }]
  ];
  for (const [name, set] of nots) {
    it(`never on ${name}`, async () => {
      set();
      await mountMap(1600);
      expect(page().querySelector("[data-make-public], [data-make-public-open]")).toBeNull();
    });
  }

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

describe("the warning before anything is sent", () => {
  it("says what going public means, holds focus on Cancel, and sends nothing until its own Make public is pressed", async () => {
    await mountMap(1600);
    await press(opener()!);
    const open = dialog()!;
    expect(open.getAttribute("role")).toBe("dialog");
    expect(open.getAttribute("aria-modal")).toBe("true");
    expect(flat(open.querySelector("h2"))).toBe(CATALOG["v4.makePublic.title"]);
    for (const key of ["anyone", "forGood", "ownWords", "check", "others"]) expect(flat(open), key).toContain(CATALOG[`v4.makePublic.${key}`]);
    expect(document.activeElement).toBe(named(CATALOG["v4.makePublic.cancel"]!, open));
    expect(scene.presses).toEqual([]);
    expect(scene.confirmations).toEqual([]);
  });

  it("Escape and Cancel close it with nothing sent, and focus goes back to Make public", async () => {
    await mountMap(1600);
    await press(opener()!);
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener());
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.cancel"]!, dialog()!));
    expect(dialog()).toBeNull();
    expect(scene.presses).toEqual([]);
  });

  it("goes through the security check for exactly this debate, then presses publish with its grant", async () => {
    const runId = await mountMap(1600);
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    expect(scene.confirmations).toEqual([{ action: "PUBLISH", target_run_id: runId }]);
    expect(scene.presses).toEqual([]);
    await press(named("Confirm it is you"));
    expect(scene.presses).toEqual([[runId, GRANT]]);
  });

  it("a security check left unfinished or refused sends nothing and says so; Make public stays", async () => {
    await mountMap(1600);
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    await press(named("Stop"));
    expect(flat(page().querySelector("[data-make-public]"))).toContain(CATALOG["v4.makePublic.cancelled"]);
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    await press(named("Refuse"));
    expect(flat(page().querySelector("[data-make-public]"))).toContain(CATALOG["v4.makePublic.notConfirmed"]);
    expect(scene.presses).toEqual([]);
    expect(opener()).not.toBeNull();
  });

  it("leaving for a sign-in provider keeps this page as the way back", async () => {
    const runId = await mountMap(1600);
    await press(opener()!);
    await press(named(CATALOG["v4.makePublic.confirm"]!, dialog()!));
    await press(named("Provider"));
    const { publishReturnHref } = await import("../../apps/ui/lib/publication/publishDebate.js");
    expect(publishReturnHref(runId)).toBe(`/v4/debate/${runId}`);
    expect(publishReturnHref("another-run")).toBe("/debate/another-run");
  });
});

const refusal = (statement: PublicationRefusalStatement) => async () => {
  throw new ContractHttpError("HTTP_ERROR" as never, 409, "refused", "PUBLICATION_CONTENT_REFUSED", statement);
};
const failing = (status: number, serverCode: string) => async () => {
  throw new ContractHttpError("HTTP_ERROR" as never, status, serverCode, serverCode);
};
const base = { automated: true as const, visibility: "PRIVATE" as const };

describe("what the press led to", () => {
  it("while it runs: the mark says it is being checked, Make public is held, and a status is said; published: the mark is Public, focus in its place", async () => {
    let finish: (value: unknown) => void = () => undefined;
    scene.publish = () => new Promise((resolve) => { finish = resolve; });
    await mountMap(1600);
    await pressThrough();
    const mark = page().querySelector<HTMLElement>("[data-mark-place]")!;
    expect(mark.querySelector("[data-public-stage='BEING_CHECKED']")!.textContent).toContain(CATALOG["v4.publicMark.BEING_CHECKED"]);
    expect(opener()).toBeNull();
    expect(flat(page().querySelector("[data-make-public-said]"))).toBe(CATALOG["v4.publicMark.BEING_CHECKED"]);
    expect(flat(page().querySelector("[data-make-public-checking]"))).toBe(CATALOG["v4.makePublic.checkingNote"]);
    await act(async () => finish({ state: "PUBLISHED", public_ref: REF }));
    await settle();
    const now = page().querySelector<HTMLElement>("[data-mark-place]")!;
    expect(now.querySelector("[data-public-stage='PUBLIC'] a")!.getAttribute("href")).toBe(`/public/debate/${REF}`);
    expect(page().querySelector("[data-make-public]")).toBeNull();
    expect(document.activeElement).toBe(now);
  });

  const cases: [string, () => Promise<unknown>, (text: string) => void, boolean][] = [
    ["personal details alone", refusal({ ...base, outcome: "BLOCK", parts: ["QUESTION", "STORY"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION", "STORY"] } }), (text) => {
      expect(text).toContain(CATALOG["v4.makePublic.refused.personal.BLOCK"]!.replace("{parts}", "the question; the verdict story"));
      expect(text).not.toContain(CATALOG["v4.makePublic.refused.rules.BLOCK"]);
      expect(text).not.toContain(CATALOG["v4.makePublic.refused.groundTerms"]);
      expect(text).toContain(CATALOG["v4.makePublic.refused.groundPersonal"]);
    }, false],
    ["personal details beside content that breaks the rules", refusal({ ...base, outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS", personal_details: { parts: ["QUESTION"] } }), (text) => {
      expect(text).toContain(CATALOG["v4.makePublic.refused.rules.BLOCK"]);
      expect(text).toContain(CATALOG["v4.makePublic.refused.where"]!.replace("{parts}", "the question; the arguments"));
      expect(text).toContain(CATALOG["v4.makePublic.refused.personal.BLOCK"]!.replace("{parts}", "the question"));
      expect(text).toContain(CATALOG["v4.makePublic.refused.groundTerms"]);
    }, false],
    ["a doubt about personal details", refusal({ ...base, outcome: "UNSURE", parts: ["QUESTION"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"] } }), (text) => {
      expect(text).toContain(CATALOG["v4.makePublic.refused.personal.UNSURE"]!.replace("{parts}", "the question"));
    }, true],
    ["content that may also be illegal", refusal({ ...base, outcome: "BLOCK", parts: ["SUMMARY"], ground: "TERMS_AND_POSSIBLY_ILLEGAL" }), (text) => {
      expect(text).toContain(CATALOG["v4.makePublic.refused.rules.BLOCK"]);
      expect(text).toContain(CATALOG["v4.makePublic.refused.groundIllegal"]);
      expect(text).not.toContain(CATALOG["v4.makePublic.refused.groundPersonal"]);
    }, false],
    ["a check that could not run", failing(503, "PUBLICATION_CHECK_UNAVAILABLE"), (text) => expect(text).toContain(CATALOG["v4.makePublic.unavailable"]), true],
    ["the owner's limit of tries", failing(429, "ADMISSION_RATE_LIMITED"), (text) => expect(text).toContain(CATALOG["v4.makePublic.limit"]), true],
    ["a debate the end-of-debate check removed", failing(410, "DEBATE_REMOVED_BY_CHECK"), (text) => expect(text).toContain(CATALOG["v4.makePublic.removed"]), false],
    ["a grant that was not accepted", failing(404, "RUN_NOT_FOUND"), (text) => expect(text).toContain(CATALOG["v4.makePublic.notConfirmed"]), true],
    ["no answer", failing(502, "BAD_GATEWAY"), (text) => expect(text).toContain(CATALOG["v4.makePublic.unknown"]), true]
  ];
  for (const [name, answer, says, again] of cases) {
    it(`${name}: says so in this page's words, the debate stays private${again ? ", and Make public can be pressed again" : ""}`, async () => {
      scene.publish = answer;
      await mountMap(1600);
      await pressThrough();
      const control = page().querySelector<HTMLElement>("[data-make-public]")!;
      expect(control.querySelector("[data-public-stage='PRIVATE']")).not.toBeNull();
      says(flat(control));
      if (control.querySelector("[data-publish-refused]") !== null) {
        for (const key of ["automated", "stillPrivate", "appeal"]) expect(flat(control), key).toContain(CATALOG[`v4.makePublic.refused.${key}`]);
      }
      expect(opener() !== null).toBe(again);
    });
  }

  it("needs approval: says so and offers the older page's panel to ask the team for approval", async () => {
    scene.publish = failing(409, "PUBLICATION_APPROVAL_REQUIRED");
    await mountMap(1600);
    await pressThrough();
    const control = page().querySelector<HTMLElement>("[data-make-public]")!;
    // The panel says it needs approval in its own heading, and offers to ask for it.
    expect(flat(control)).toContain(publicEnglish["public.publication.approvalRequired"]);
    expect(control.querySelector("[data-publish-approval]")).not.toBeNull();
    expect(named(publicEnglish["public.publicationReview.askButton"], control)).toBeDefined();
    expect(opener()).toBeNull();
  });
});
