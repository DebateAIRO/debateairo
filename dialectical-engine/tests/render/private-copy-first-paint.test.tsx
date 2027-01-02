// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { PrivateCopyDebateSchema, PrivateCopyPageSchema, PublicDebateSchema, type PublicDebate } from "../../packages/contract/src/index.js";

/*
 * What is known of a person's private copy before their own reads have answered (flicker check, 1 Jan 2027): the public debate's line to it
 * is in the page's first drawing, and the copy's page keeps one outline until the copy is there, with the room it had on the way Back. All
 * of it is that person's alone, so most of what is pinned here is who is NOT shown it: a visitor, the next person in the same tab, and
 * anybody at all before the server has said who is signed in.
 */
const lane = vi.hoisted(() => ({
  session: (async () => undefined) as () => Promise<unknown>,
  ownCopy: vi.fn(async (): Promise<unknown> => { throw new Error("none"); })
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  validateSession: () => lane.session(),
  contractClient: {
    readPrivateCopyOffer: async () => ({ offered: true }),
    readPrivateCopy: () => lane.ownCopy(),
    readOwnPublicDebate: async () => ({ run_id: null }),
    readReadingLevel: async () => ({ reading_level: "plain" })
  }
}));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: "premium", room: null, submit: vi.fn(), submitting: false, dialogs: null, flagsCrisis: () => false, ensureConsent: async () => true, offerCrisisHelp: () => false })
}));

import { PrivateCopyPageClient } from "../../apps/ui/app/public/debate/[id]/private-copy/PrivateCopyPageClient.js";
import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import { forgetCopyRead, keepCopyHeight, keepCopyRead, keepHasCopy, keptCopyHeight, keptCopyRead, keptHasCopy, type CopyKept } from "../../apps/ui/app/public/debate/[id]/private-copy/copyKept.js";
import { resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { freshTab } from "../support/v4-tab-kept.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { createPrivateCopyMock } from "../../tools/v4-mock-api/private-copy-seed.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const V4 = messages("v4");
const PUBLIC = messages("public");
const HOME = messages("home");
const CHROME = messages("chrome");
const A = "a".repeat(43);
const B = "b".repeat(43);
const NOT_THERE = () => new ContractHttpError("NOT_FOUND", 404, "x", "NOT_FOUND");
const ENDED = () => new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED");

/** The readable session cookie this browser holds; null: none. */
let holds: string | null = A;
let root: Root | null = null;
let host: HTMLDivElement | null = null;
const arrive = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
};
/** First drawing only: effects have run, no read has answered. */
function draw(node: ReactElement): void {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
}
async function leave(): Promise<void> {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
}
const never = (): Promise<never> => new Promise(() => undefined);

const seedPage = () => seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF)!;
const seeded = (): PublicDebate => PublicDebateSchema.parse(seedPage());
const publicPage = (debate: PublicDebate, more: Readonly<{ hasCopyAtFirst?: boolean; noSessionAtFirst?: boolean }> = {}) => (
  <PublicDebatePageClient debate={debate} liveToken={null} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME} chromeCatalog={CHROME}
    v4Catalog={V4} newDebateCatalog={{}} privateCopyOn {...more} />
);
function copyClient() {
  const mock = createPrivateCopyMock({ runSeconds: 10, publicPage: seedPage });
  mock.setScene("ONE_DIG");
  const body = (path: string[]) => mock.route("GET", ["private-copies", PUBLIC_REF, ...path], null, () => true)!.body;
  return {
    readPrivateCopy: vi.fn(async () => PrivateCopyPageSchema.parse(body([]))),
    readPrivateCopyDebate: vi.fn(async () => PrivateCopyDebateSchema.parse(body(["debate"]))),
    retryPrivateCopyDig: vi.fn(), deletePrivateCopy: vi.fn()
  };
}
const copyPage = (client: ReturnType<typeof copyClient>, more: Readonly<{ noSessionAtFirst?: boolean }> = {}) => (
  <PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME} chromeCatalog={CHROME}
    v4Catalog={V4} newDebateCatalog={{}} client={client as never} rereadMs={3_600_000} {...more} />
);
const line = () => host!.querySelector<HTMLElement>("[data-private-copy-line]");
const copyOnScreen = () => host!.querySelector("[data-private-copy-page]");
const outline = () => host!.querySelector<HTMLElement>("[data-public-loading]");

beforeEach(() => {
  holds = A;
  vi.spyOn(document, "cookie", "get").mockImplementation(() => (holds === null ? "" : `__Host-debateai-csrf=${holds}`));
  resetDigKept();
  freshTab();
  lane.session = async () => undefined;
  lane.ownCopy = vi.fn(async (): Promise<unknown> => { throw NOT_THERE(); });
});
afterEach(async () => {
  await leave();
  forgetCopyRead();
  holds = A;
  keepHasCopy("none", false, A);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("what the tab keeps of a copy", () => {
  const KEPT = { page: { kind: "READ", page: {} }, debate: null } as unknown as CopyKept;

  it("is given back for the session it was read with, and for no other, and not to a browser that holds none", () => {
    keepCopyRead(PUBLIC_REF, KEPT, A);
    keepCopyHeight(PUBLIC_REF, 3000);
    expect([keptCopyRead(PUBLIC_REF), keptCopyHeight(PUBLIC_REF), keptHasCopy(PUBLIC_REF)]).toEqual([KEPT, 3000, true]);
    expect(keptHasCopy("another")).toBeNull();
    for (const other of [B, null]) {
      holds = A;
      keepCopyRead(PUBLIC_REF, KEPT, A);
      keepCopyHeight(PUBLIC_REF, 3000);
      holds = other;
      expect([keptCopyRead(PUBLIC_REF), keptCopyHeight(PUBLIC_REF), keptHasCopy(PUBLIC_REF)]).toEqual([null, null, null]);
      // Asked for by somebody else once, the copy is gone for the first person too.
      holds = A;
      expect(keptCopyRead(PUBLIC_REF)).toBeNull();
    }
  });

  it("a read sent for one person that lands once another is signed in is kept for neither", () => {
    holds = B;
    keepCopyRead(PUBLIC_REF, KEPT, A);
    expect([keptCopyRead(PUBLIC_REF), keptHasCopy(PUBLIC_REF)]).toEqual([null, null]);
    holds = A;
    expect([keptCopyRead(PUBLIC_REF), keptHasCopy(PUBLIC_REF)]).toEqual([null, null]);
  });
});

describe("the public debate's line to the copy, before the reader's own reads", () => {
  it("the server found a copy with the reader's session: the line is in the server's drawing and stays", async () => {
    const debate = seeded();
    expect(renderToString(publicPage(debate, { hasCopyAtFirst: true }))).toContain("data-private-copy-line");
    lane.ownCopy = vi.fn(never);
    draw(publicPage(debate, { hasCopyAtFirst: true }));
    expect(line()!.style.visibility).toBe("");
    await arrive();
    expect(line()!.style.visibility).toBe("");
  });

  it("the server found none, or the request had no session: nothing of it in the server's drawing", () => {
    expect(renderToString(publicPage(seeded()))).not.toContain("data-private-copy-line");
    expect(renderToString(publicPage(seeded(), { noSessionAtFirst: true }))).not.toContain("data-private-copy-line");
    // Even if the two ever disagreed, a visitor's page has no such line.
    expect(renderToString(publicPage(seeded(), { noSessionAtFirst: true, hasCopyAtFirst: true }))).not.toContain("data-private-copy-line");
  });

  it.each([["signed out since", null], ["somebody else signed in since", B]] as const)("the router draws the same server's page again, %s: no line, and no room", async (_what, now) => {
    const debate = seeded();
    lane.ownCopy = vi.fn(never);
    draw(publicPage(debate, { hasCopyAtFirst: true }));
    await arrive();
    expect(line()).not.toBeNull();
    await leave();
    holds = now;
    lane.session = never;
    draw(publicPage(debate, { hasCopyAtFirst: true }));
    expect(line()).toBeNull();
  });

  it("the way Back for the same person: only the line's room until the server says they are signed in, then the line", async () => {
    keepHasCopy(PUBLIC_REF, true, A);
    lane.ownCopy = vi.fn(never);
    let answer = (_who: unknown): void => undefined;
    lane.session = () => new Promise((done) => { answer = done; });
    draw(publicPage(seeded()));
    expect(line()!.style.visibility).toBe("hidden");
    expect(line()!.getAttribute("aria-hidden")).toBe("true");
    await act(async () => { answer(undefined); });
    await arrive();
    expect(line()!.style.visibility).toBe("");
    expect(line()!.getAttribute("aria-hidden")).toBeNull();
  });

  it("the session had ended on the server with its cookie still here: the room goes, and the line was never seen", async () => {
    keepHasCopy(PUBLIC_REF, true, A);
    lane.session = async () => { throw ENDED(); };
    draw(publicPage(seeded()));
    expect(line()!.style.visibility).toBe("hidden");
    await arrive();
    expect(line()).toBeNull();
  });
});

describe("the copy's page, before its reads", () => {
  it("the server's drawing is the debate's outline, never an empty page, and says nothing of a copy", () => {
    const drawn = renderToString(copyPage(copyClient()));
    expect(drawn).toContain("data-public-loading");
    expect(drawn).not.toContain("data-private-copy-page");
  });

  it("no session cookie with the request: the sign-in note from the first drawing", () => {
    expect(renderToString(copyPage(copyClient(), { noSessionAtFirst: true }))).toContain('data-private-copy-note="signed-out"');
  });

  it("the way Back: the outline until the server says who is signed in, then the copy at once, before it is read again", async () => {
    draw(copyPage(copyClient()));
    await arrive();
    expect(copyOnScreen()).not.toBeNull();
    await leave();
    const client = copyClient();
    client.readPrivateCopy.mockImplementation(never);
    let answer = (_who: unknown): void => undefined;
    lane.session = () => new Promise((done) => { answer = done; });
    draw(copyPage(client));
    expect(copyOnScreen()).toBeNull();
    expect(outline()).not.toBeNull();
    await act(async () => { answer(undefined); });
    expect(copyOnScreen()).not.toBeNull();
  });

  it("the way Back with the room the copy had, so the browser finds the place", async () => {
    const tall = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(3559);
    draw(copyPage(copyClient()));
    await arrive();
    await leave();
    tall.mockRestore();
    lane.session = never;
    draw(copyPage(copyClient()));
    expect(outline()!.style.minHeight).toBe("3559px");
  });

  it.each([["the session ended on the server", A, 401], ["signed out", null, 401], ["somebody else signed in", B, 200]] as const)(
    "the way Back once %s: nothing of the copy is ever drawn", async (_what, now, status) => {
      draw(copyPage(copyClient()));
      await arrive();
      const words = host!.querySelector("[data-debate-question], h1")!.textContent!;
      expect(words.length).toBeGreaterThan(5);
      await leave();
      holds = now;
      lane.session = async () => { if (status === 401) throw ENDED(); return undefined; };
      const client = copyClient();
      client.readPrivateCopy.mockRejectedValue(NOT_THERE());
      const seen: string[] = [];
      const look = new MutationObserver(() => { if (host!.querySelector("[data-private-copy-page]") !== null) seen.push("copy"); });
      look.observe(document.body, { childList: true, subtree: true });
      draw(copyPage(client));
      expect(copyOnScreen()).toBeNull();
      await arrive();
      look.disconnect();
      expect(seen).toEqual([]);
      expect(copyOnScreen()).toBeNull();
      expect(keptCopyRead(PUBLIC_REF)).toBeNull();
    });
});

const made = { session: null as string | null, clients: [] as (string | undefined)[], read: [] as (string | undefined)[], answer: (async () => undefined) as () => Promise<unknown> };

describe("the public debate's server page", () => {
  const PRIVATE = { copy: { state: "OPEN" }, digs: [{ run_ref: "PRIVATE-DIG" }], delete_target: "PRIVATE-TARGET" };
  async function served(session: string | null, offered: string, answer: () => Promise<unknown>) {
    vi.resetModules();
    vi.stubEnv("PRIVATE_COPY_OFFERED", offered);
    Object.assign(made, { session, clients: [], read: [], answer });
    vi.doMock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
    vi.doMock("@/lib/billing/footerBilling", () => ({ lineFooterBilling: async () => ({ billingOn: false }) }));
    vi.doMock("@/lib/serverApi", async (original) => ({
      settled: (await original<{ settled: unknown }>()).settled,
      readTrustedClientIp: () => undefined,
      readSessionCookie: () => made.session,
      createServerContractClient: (_fetch: unknown, token?: string) => {
        made.clients.push(token);
        return {
          readPublicDebate: async () => { if (token !== undefined) throw new Error("the public read carries no session"); return { public_ref: PUBLIC_REF, language: "en" }; },
          readPrivateCopy: () => { made.read.push(token); return made.answer(); }
        };
      }
    }));
    const { default: Page } = await import("../../apps/ui/app/public/debate/[id]/page.js");
    return (await Page({ params: Promise.resolve({ id: PUBLIC_REF }) })).props as Readonly<{ hasCopyAtFirst: boolean }>;
  }

  it("a signed-in reader with a copy: their own session asks, and only that there is one goes into the page", async () => {
    const props = await served("session-of-the-reader", "true", async () => PRIVATE);
    expect(made.read).toEqual(["session-of-the-reader"]);
    expect(props.hasCopyAtFirst).toBe(true);
    expect(JSON.stringify(props)).not.toMatch(/PRIVATE-|session-of-the-reader/u);
  });

  it("a visitor, or a website that offers no private copies: nothing of it is asked", async () => {
    expect((await served(null, "true", async () => PRIVATE)).hasCopyAtFirst).toBe(false);
    expect(made.read).toEqual([]);
    expect((await served("session-of-the-reader", "false", async () => PRIVATE)).hasCopyAtFirst).toBe(false);
    expect(made.read).toEqual([]);
    expect(made.clients).toEqual([undefined]);
  });

  it("no copy, an ended session, or a read that fails: the page is served all the same, and says nothing of a copy", async () => {
    for (const failure of [NOT_THERE(), ENDED(), new Error("down")]) {
      expect((await served("session-of-the-reader", "true", async () => { throw failure; })).hasCopyAtFirst).toBe(false);
    }
  });
});
