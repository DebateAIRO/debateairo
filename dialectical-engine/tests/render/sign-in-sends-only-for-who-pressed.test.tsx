// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AskParent } from "@debateai/contract";
import auth from "../../apps/ui/messages/en/auth.json" with { type: "json" };
import home from "../../apps/ui/messages/en/home.json" with { type: "json" };
import publicCatalog from "../../apps/ui/messages/en/public.json" with { type: "json" };
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { AuthCatalogProvider } from "../../apps/ui/components/AuthCatalogProvider.js";
import { SignInAgainDialog } from "../../apps/ui/components/SignInAgainDialog.js";
import { SignedInSecurityConfirmation } from "../../apps/ui/components/auth/SignedInSecurityConfirmation.js";
import { useSensitiveDataConsent } from "../../apps/ui/components/SensitiveDataConsent.js";
import { SignInAgainHost } from "../../apps/ui/components/SignInAgainHost.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { V4DeletePrivate } from "../../apps/ui/components/v4/V4DeletePrivate.js";
import { V4DigCheck } from "../../apps/ui/components/v4/V4DigCheck.js";
import { V4MakePublic } from "../../apps/ui/components/v4/V4MakePublic.js";
import { createDebate } from "../../apps/ui/lib/askApi.js";
import { contractClient, heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { closeSignInAgain, hostSignInAgain, leaveToSignIn, readSignInAgain, signInAgainPageOpened, throughSignIn } from "../../apps/ui/lib/signInAgain.js";
import { resetSignInTrip } from "../../apps/ui/lib/signInTrip.js";
import { cancelWaiting } from "../../apps/ui/lib/v4/cancelWaiting.js";
import { saveFinishedMail } from "../../apps/ui/lib/v4/finishedMail.js";
import { addToResearched, reopenInvestigation, writeReport } from "../../apps/ui/lib/v4/load.js";
import { continueRun } from "../../apps/ui/lib/v4/money.js";
import { retryPrivateCopyDig } from "../../apps/ui/lib/v4/privateCopy.js";
import { pressPublicReport } from "../../apps/ui/lib/v4/publicPage.js";
import { tripPart } from "../../apps/ui/lib/v4/tabItem.js";
import { resetTabKept } from "../../apps/ui/lib/v4/tabKept.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { digCheckReadOf } from "../../tools/v4-mock-api/dig-check-seed.js";
import { mount, unmount } from "./task11-harness.js";

/*
 * What the sign-in window sends by itself is only what the same person pressed. Ana's page is open on a shared computer. What somebody else
 * pressed on it, with their own account signed in, never goes out as hers once she signs in; what she pressed herself, when only her sign-in
 * had ended, goes on by itself. The page's client, its door, the window and the page's parts are the site's own; the server below is the one
 * thing made up. It answers by the browser's session, as the real one does: nobody 401, a security code of another session 403.
 */
type Took = Readonly<{ route: string; as: string }>;
const net = vi.hoisted(() => {
  const net = { answer: async (_route: string, _code: string | null): Promise<Response> => new Response(null, { status: 503 }) };
  globalThis.fetch = (async (address: string, init?: RequestInit) =>
    net.answer(`${init?.method ?? "GET"} ${String(address).replace(/^\/api/u, "")}`, new Headers(init?.headers).get("x-csrf-token"))) as typeof fetch;
  return net;
});
vi.mock("next/navigation", () => ({ usePathname: () => "/debates/11111111-1111-4111-8111-111111111111", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const RUN = "11111111-1111-4111-8111-111111111111";
const REF = "22222222-2222-4222-8222-222222222222";
const HERE = `/debates/${RUN}`;
const C = { ...v4, ...auth } as unknown as Record<string, string>;
const TEXT = "You were signed out. Everything on this page stays as it is.";
const OTHER = "This page belongs to another account, so nothing was sent. Sign in with that account to go on.";
const PRESS_AGAIN = "You are signed in. Nothing was sent by itself. Press the button again when you are ready.";
const ID = { ana: "owner:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", bogdan: "owner:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } as const;
type Person = keyof typeof ID;

/** Every sign-in makes a session with a readable cookie of its own; `over`: the server has ended it, though the browser still holds the cookie. */
const sessions = new Map<string, { account: Person; over: boolean }>();
let count = 0;
let cookies: Readonly<{ drop(): void }> | null = null;
const signedIn = (account: Person | null): void => {
  cookies?.drop();
  cookies = account === null ? null : holdSessionCookies(count += 1);
  if (account !== null) sessions.set(heldSessionCookie()!, { account, over: false });
};
/** What the server did, and as whom. */
const took: Took[] = [];
/** The version of the debate that can go public, and whether the account confirms with an emailed code. */
let version: Record<string, unknown> = { state: "NONE" };
let emailCode = false;
/** The answer to "who is signed in" is lost. */
let whoIsLost = false;
/** How long the server takes over a request, before it looks at it and before the answer arrives. */
let takesMs = (): number => 0;
const pause = () => { const ms = takesMs(); return ms === 0 ? Promise.resolve() : new Promise<void>((resolve) => { setTimeout(resolve, ms); }); };
const READS: Readonly<Record<string, () => unknown>> = {
  [`GET /v1/runs/${RUN}/visibility`]: () => ({ state: "PRIVATE", public_ref: null, may_publish: true, ...(version.state === "NONE" ? { publish_wait: { state: "WAITING" } } : {}) }),
  [`GET /v1/runs/${RUN}/publish-request`]: () => ({ state: "NONE" }),
  [`GET /v1/runs/${RUN}/cleaned-version`]: () => version,
  [`GET /v1/runs/${RUN}/dig-check`]: () => digCheckReadOf("REFUSED")
};
net.answer = async (route, code) => {
  // The browser sends the cookies it holds as the request leaves.
  const held = heldSessionCookie();
  const given = held === null ? undefined : sessions.get(held);
  await pause();
  const answer = await serve(route, code, held, given === undefined || given.over ? null : given);
  await pause();
  return answer;
};
const serve = async (route: string, code: string | null, held: string | null, one: { account: Person; over: boolean } | null): Promise<Response> => {
  if (route === "GET /v1/session" && whoIsLost) throw new TypeError("Failed to fetch");
  if (route === "POST /v1/auth/logout") { signedIn(null); return new Response(null, { status: 204 }); }
  if (one === null) return Response.json({ error: "SESSION_REQUIRED" }, { status: 401 });
  if (route === "GET /v1/session") return Response.json({ asker_id: ID[one.account], session_id: REF, caller_scope: "ASKER", ownership_provenance: "server_session", provisional_identity_model: false });
  if (route === "GET /v1/account/auth-methods" && emailCode) return Response.json({ methods: [], recovery_codes_remaining: 7, available_step_up_methods: ["password_totp", "email_code"], step_up_providers: [], email_codes: "on" });
  if (route === "GET /v1/account/auth-methods") return Response.json({ methods: [], recovery_codes_remaining: 7, available_step_up_methods: ["provider"], step_up_providers: ["google"], email_codes: "not_offered" });
  if (route.startsWith("GET ")) return READS[route] === undefined ? Response.json({ error: "NOT_FOUND" }, { status: 404 }) : Response.json(READS[route]!());
  if (code !== held) return Response.json({ error: "CSRF_VALIDATION_FAILED" }, { status: 403 });
  took.push({ route, as: one.account });
  return Response.json({ run_ref: RUN, status: "QUEUED", state: "CONTINUING" });
};

const cleanups: Array<() => Promise<void>> = [];
const went: string[] = [];
const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const box = () => document.querySelector<HTMLElement>("[data-sign-in-again]");
const step = () => box()?.getAttribute("data-sign-in-again") ?? null;
const words = () => box()?.textContent ?? "";
const press = async (selector: string) => {
  await act(async () => { document.querySelector<HTMLElement>(selector)!.click(); });
  await settle();
};
/** Signs in in another tab, which tells every tab of it. */
const signsIn = async (account: Person) => {
  signedIn(account);
  await act(async () => { announceSessionChange(); });
  await settle();
};
const dialogPart = async () => (props: React.ComponentProps<typeof SignInAgainDialog>) => <SignInAgainDialog {...props} load={() => undefined} leave={(to) => went.push(to)} />;
/** Opens the page for whoever is signed in. */
const open = async (content: ReactNode = null) => {
  pageLoaded(heldSessionCookie, HERE);
  const { host, root } = await mount(<AuthCatalogProvider catalog={auth}><SignInAgainHost catalog={C} loadAnew={() => undefined} load={dialogPart} />{content}</AuthCatalogProvider>);
  cleanups.push(() => unmount(root, host));
  await settle();
};

beforeEach(() => {
  took.length = 0;
  went.length = 0;
  sessions.clear();
  version = { state: "NONE" };
  emailCode = false;
  whoIsLost = false;
  takesMs = () => 0;
  window.sessionStorage.clear();
  window.history.replaceState(null, "", HERE);
  signedIn("ana");
});
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  signedIn(null);
  resetSignInTrip();
  resetTabKept();
  vi.restoreAllMocks();
});

const CONFIG = { risk_tier: "standard", plan_tier: "premium", tier_source: "ASKER", tier_provenance_ref: "test", composition_budget_tier: "low",
  as_of: "2026-10-12T09:00:00.000Z", depth: 2, decision_scope: "test", steering_presets: [], steering_annotations: [] };
const PARENT = { parent_run_id: RUN, places: ["path:p1"], mode: "quick" } as unknown as AskParent;
type Pressed = Readonly<{ name: string; route: string; send: () => Promise<unknown>; says: string }>;
const REQUEST = "Once you are signed in, what you asked for goes on by itself.";
const PRESSES: readonly Pressed[] = [
  { name: "Start", route: "POST /v1/runs", send: () => createDebate("Is it so?", CONFIG as never, "cookie"), says: "Once you are signed in, your question starts by itself." },
  { name: "a dig", route: "POST /v1/runs", send: () => createDebate("Is it so?", CONFIG as never, "cookie", undefined, undefined, PARENT), says: "Once you are signed in, your dig starts by itself." },
  { name: "Continue", route: `POST /v1/runs/${RUN}/continue`, send: () => continueRun(RUN), says: REQUEST },
  { name: "Write my report", route: `POST /v1/runs/${RUN}/report`, send: () => writeReport(RUN), says: REQUEST },
  { name: "Cancel while it waits", route: `POST /v1/runs/${RUN}/cancel`, send: () => cancelWaiting(RUN), says: REQUEST },
  { name: "Add to researched", route: `POST /v1/runs/${RUN}/researched`, send: () => addToResearched(RUN, "p1#2", "page"), says: REQUEST },
  { name: "Keep digging", route: `POST /v1/runs/${RUN}/reopen`, send: () => reopenInvestigation(RUN), says: REQUEST },
  { name: "Email me when it has finished", route: `PUT /v1/runs/${RUN}/finished-mail`, send: () => saveFinishedMail(RUN, true), says: REQUEST },
  { name: "Try again on a private copy", route: "POST /v1/public", send: () => retryPrivateCopyDig(REF, RUN), says: REQUEST },
  { name: "Write a report on a public debate", route: "POST /v1/public", send: () => pressPublicReport(REF, { catalog: C, room: null, locale: "en" }), says: REQUEST }
];
/** The press, and what became of it in the end. */
const pressed = async (send: () => Promise<unknown>) => {
  const end = { over: false };
  await act(async () => { void send().catch(() => undefined).then(() => { end.over = true; }); });
  await settle();
  return end;
};

describe.each(PRESSES)("$name", ({ send, says }) => {
  it("pressed on Ana's page by somebody else signed in: it never goes out as Ana, and she is told to press again", async () => {
    await open();
    signedIn("bogdan");
    const end = await pressed(send);
    expect(step()).toBe("OTHER_ACCOUNT");
    expect(words()).toContain(OTHER);
    expect(took).toEqual([]);
    await signsIn("ana");
    expect(took).toEqual([]);
    expect(step()).toBe("PRESS_AGAIN");
    expect(words()).toContain(PRESS_AGAIN);
    await press("[data-sign-in-again-close]");
    expect(end.over).toBe(true);
    expect(took).toEqual([]);
    // Her own press after that goes at once.
    await pressed(send);
    expect(took.map(({ as }) => as)).toEqual(["ana"]);
  });

  it("Ana's own, when only her sign-in had ended: it goes on by itself, once, as the window says", async () => {
    await open();
    signedIn(null);
    const end = await pressed(send);
    expect(step()).toBe("SIGNED_OUT");
    expect(words()).toContain(`${TEXT} ${says}`);
    await signsIn("ana");
    expect(step()).toBeNull();
    expect(end.over).toBe(true);
    expect(took.map(({ as }) => as)).toEqual(["ana"]);
  });
});

describe("whose press it was", () => {
  const cancel = () => cancelWaiting(RUN);

  it("the other account signs out in the window: it no longer says that anything goes by itself, and nothing does", async () => {
    await open();
    signedIn("bogdan");
    await pressed(cancel);
    await press("[data-sign-in-again-sign-out]");
    expect(step()).toBe("SIGNED_OUT");
    expect(box()!.querySelector("p")!.textContent).toBe(TEXT);
    await signsIn("ana");
    expect(step()).toBe("PRESS_AGAIN");
    expect(took).toEqual([]);
  });

  it("the page has heard already whose sign-in the browser holds, or has not: both are somebody else's press", async () => {
    await open();
    signedIn("bogdan");
    await contractClient.readSession();
    await pressed(cancel);
    expect(step()).toBe("OTHER_ACCOUNT");
    await signsIn("ana");
    expect(step()).toBe("PRESS_AGAIN");
    expect(took).toEqual([]);
  });

  it("Ana is back before the window has looked who is signed in: it is still not her press", async () => {
    await open();
    signedIn("bogdan");
    await contractClient.readSession();
    // The refusal reaches the page only after her sign-in in another tab.
    const end = await pressed(() => throughSignIn(() => contractClient.cancelRun(RUN).catch((failure: unknown) => { signedIn("ana"); throw failure; })));
    expect(took).toEqual([]);
    expect(step()).toBe("PRESS_AGAIN");
    await press("[data-sign-in-again-close]");
    expect(end.over).toBe(true);
    expect(took).toEqual([]);
  });

  it("the other person's press joins a window that already waits for Ana's: neither goes by itself", async () => {
    await open();
    signedIn(null);
    await pressed(() => continueRun(RUN));
    expect(words()).toContain(REQUEST);
    signedIn("bogdan");
    await contractClient.readSession();
    await pressed(cancel);
    signedIn(null);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(words()).not.toContain(REQUEST);
    await signsIn("ana");
    expect(step()).toBe("PRESS_AGAIN");
    expect(took).toEqual([]);
  });

  it("somebody else signs in only after Ana's press: hers goes on once she is back", async () => {
    await open();
    signedIn(null);
    await pressed(cancel);
    await signsIn("bogdan");
    expect(step()).toBe("OTHER_ACCOUNT");
    await press("[data-sign-in-again-sign-out]");
    expect(words()).toContain(`${TEXT} ${REQUEST}`);
    await signsIn("ana");
    expect(took.map(({ as }) => as)).toEqual(["ana"]);
  });

  it("her sign-in was renewed and the page has used it since; then it ended: her press goes on by itself", async () => {
    await open();
    signedIn("ana");
    await contractClient.readSession();
    sessions.get(heldSessionCookie()!)!.over = true;
    await pressed(cancel);
    expect(words()).toContain(`${TEXT} ${REQUEST}`);
    await signsIn("ana");
    expect(took.map(({ as }) => as)).toEqual(["ana"]);
  });

  it("renewed, and it ends on the press itself: the server had named it as hers, so it goes on", async () => {
    await open();
    signedIn("ana");
    const mine = sessions.get(heldSessionCookie()!)!;
    await pressed(() => throughSignIn(async () => {
      if (!mine.over) { await contractClient.readSession(); mine.over = true; }
      return contractClient.cancelRun(RUN);
    }));
    expect(words()).toContain(`${TEXT} ${REQUEST}`);
    await signsIn("ana");
    expect(took.map(({ as }) => as)).toEqual(["ana"]);
  });

  it("a sign-in the page never learned the owner of, over by now: nobody can say whose press it was, so it waits for a new one", async () => {
    await open();
    signedIn("bogdan");
    sessions.get(heldSessionCookie()!)!.over = true;
    await pressed(cancel);
    expect(step()).toBe("SIGNED_OUT");
    expect(box()!.querySelector("p")!.textContent).toBe(TEXT);
    await signsIn("ana");
    expect(step()).toBe("PRESS_AGAIN");
    expect(took).toEqual([]);
  });

  it("a page that never learned whose it is promises nothing and sends nothing by itself", async () => {
    whoIsLost = true;
    await open();
    sessions.get(heldSessionCookie()!)!.over = true;
    await pressed(cancel);
    whoIsLost = false;
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(box()!.querySelector("p")!.textContent).toBe(TEXT);
    await signsIn("ana");
    expect(step()).toBe("PRESS_AGAIN");
    expect(took).toEqual([]);
  });

  it("who is signed in could not be read at the press: it fails as a lost connection, and no window waits with it", async () => {
    await open();
    signedIn("bogdan");
    whoIsLost = true;
    const end = await pressed(cancel);
    expect([end.over, step()]).toEqual([true, null]);
    whoIsLost = false;
    await signsIn("ana");
    expect(took).toEqual([]);
  });
});

describe("the trip to Google", () => {
  const toGoogle = "https://accounts.google.test/o/oauth2/auth?state=made-up";

  it("somebody else's press is never put aside in the tab for Ana's sign-in, and the page is not left with it", async () => {
    await open();
    signedIn("bogdan");
    await pressed(() => continueRun(RUN));
    await press("[data-sign-in-again-sign-out]");
    expect(step()).toBe("SIGNED_OUT");
    expect(document.querySelector("[data-sign-in-again-google]")).toBeNull();
    expect(document.querySelector("[data-sign-in-again-page]")).not.toBeNull();
    let left = false;
    act(() => { left = leaveToSignIn(toGoogle, (to) => { went.push(to); }); });
    expect([left, went, tripPart()]).toEqual([false, [], null]);
  });

  it("Ana's own press still goes along", async () => {
    await open();
    signedIn(null);
    await pressed(() => continueRun(RUN));
    expect(document.querySelector("[data-sign-in-again-google]")).not.toBeNull();
    let left = false;
    act(() => { left = leaveToSignIn(toGoogle, (to) => { went.push(to); }); });
    expect([left, went]).toEqual([true, [toGoogle]]);
    expect(tripPart()).toMatchObject({ account: ID.ana, request: { call: "continueRun", args: [RUN] } });
  });
});

describe("the parts of the page that ask for the sign-in themselves", () => {
  const catalog = v4 as unknown as Record<string, string>;

  it("Stop waiting", async () => {
    await open(<V4MakePublic runId={RUN} catalog={catalog} publicCatalog={publicCatalog as Record<string, string>} onPublished={() => undefined} />);
    signedIn("bogdan");
    await press("[data-make-public-stop]");
    expect(step()).toBe("OTHER_ACCOUNT");
    await signsIn("ana");
    expect(step()).toBe("PRESS_AGAIN");
    await press("[data-sign-in-again-close]");
    expect(took).toEqual([]);
    signedIn(null);
    await press("[data-make-public-stop]");
    await signsIn("ana");
    expect(took.map(({ as }) => as)).toEqual(["ana"]);
  });

  type DigClient = NonNullable<React.ComponentProps<typeof V4DigCheck>["client"]>;
  const showDig = async (client?: DigClient) => {
    await open(<V4DigCheck runId={RUN} publicRef={REF} noteState="KEPT_PRIVATE" catalog={catalog} locale="en" recheckMs={60_000} {...(client === undefined ? {} : { client })} />);
    await press("[data-dig-check-text=summary] [data-dig-check-choice=OWN]");
    await act(async () => {
      const field = document.querySelector<HTMLTextAreaElement>("[data-dig-check-text=summary] [data-dig-check-own]")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "The dig looked at small towns.");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("Send of a changed dig", async () => {
    await showDig();
    signedIn("bogdan");
    await press("[data-dig-check-send]");
    expect(step()).toBe("OTHER_ACCOUNT");
    await signsIn("ana");
    expect(step()).toBe("PRESS_AGAIN");
    await press("[data-sign-in-again-close]");
    expect(took).toEqual([]);
    signedIn(null);
    await press("[data-dig-check-send]");
    // An account that signs in only with Google: its page is put aside for the trip, and the window says so in one sentence.
    expect(words()).toContain("Your words are safe, and we send them as soon as you are signed in.");
    await signsIn("ana");
    expect(took.map(({ as }) => as)).toEqual(["ana"]);
  });

  it("Send of a changed dig, and Ana is back before the window has looked: it is still not her press", async () => {
    // The refusal reaches the page only after her sign-in in another tab.
    await showDig({ readOwnDigCheck: (...given: Parameters<DigClient["readOwnDigCheck"]>) => contractClient.readOwnDigCheck(...given),
      sendDigCheckVersion: (...given: Parameters<DigClient["sendDigCheckVersion"]>) =>
        contractClient.sendDigCheckVersion(...given).catch((failure: unknown) => { signedIn("ana"); throw failure; }) } as DigClient);
    signedIn("bogdan");
    await contractClient.readSession();
    await press("[data-dig-check-send]");
    expect(took).toEqual([]);
    expect(step()).toBe("PRESS_AGAIN");
  });

  /** Bogdan presses, then Ana signs in: nothing is sent and she is told to press again. */
  const othersPressWaitsForHers = async (pressIt: () => Promise<void>) => {
    signedIn("bogdan");
    await pressIt();
    expect(step()).toBe("OTHER_ACCOUNT");
    await signsIn("ana");
    expect(took).toEqual([]);
    expect(step()).toBe("PRESS_AGAIN");
    await press("[data-sign-in-again-close]");
    expect(took).toEqual([]);
  };
  const pressNamed = async (name: string) => {
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent!.trim() === name)!.click(); });
    await settle();
  };

  it("the answer to a version that can go public", async () => {
    version = { state: "OFFERED", proposal_id: REF, dropped_sources: [], changes: [{ reason: "PRIVATE_PERSON", before: "Ilinca bakes at home.", after: "The tenant bakes at home." }] };
    await open(<V4MakePublic runId={RUN} catalog={catalog} publicCatalog={publicCatalog as Record<string, string>} onPublished={() => undefined} />);
    await press("[data-cleaned-open]");
    await othersPressWaitsForHers(() => pressNamed(catalog["v4.cleaned.publish"]!));
  });

  it("the consent to sensitive data", async () => {
    function Page() {
      const consent = useSensitiveDataConsent({ catalog: home as unknown as Record<string, string>, locale: "en" });
      return <main><button data-go="" onClick={() => { void consent.ensureConsent({ known: "required" }); }}>Go</button>{consent.dialog}</main>;
    }
    await open(<Page />);
    await press("[data-go]");
    await othersPressWaitsForHers(() => press("[data-part=agree]"));
    // Ana's own: only her sign-in had ended.
    signedIn(null);
    await press("[data-part=agree]");
    await signsIn("ana");
    expect(took.map(({ as }) => as)).toEqual(["ana"]);
  });

  let notTheirs = 0;
  let cancelled = 0;
  const showCheck = async (client?: object) => {
    notTheirs = cancelled = 0;
    emailCode = true;
    await open(<SignedInSecurityConfirmation purpose="CONFIRM" v4Catalog={catalog} catalog={auth as unknown as Record<string, string>} authorization={{ action: "PUBLISH", target_run_id: RUN }}
      onConfirmed={() => undefined} onCancel={() => { cancelled += 1; }} onNotTheirs={() => { notTheirs += 1; }} {...(client === undefined ? {} : { client: client as never })} />);
  };

  it("a confirmation code by email", async () => {
    await showCheck();
    await othersPressWaitsForHers(() => pressNamed(auth["auth.emailCode.choice"]));
  });

  it("a confirmation code by email, and Ana is back before the window has looked: it is not her press, and she is told nothing of it", async () => {
    await showCheck({ authMethods: () => contractClient.authMethods(),
      sendEmailConfirmCode: (...given: Parameters<typeof contractClient.sendEmailConfirmCode>) =>
        contractClient.sendEmailConfirmCode(...given).catch((failure: unknown) => { if (heldSessionCookie() === bogdans) signedIn("ana"); throw failure; }) });
    signedIn("bogdan");
    const bogdans = heldSessionCookie();
    await contractClient.readSession();
    await pressNamed(auth["auth.emailCode.choice"]);
    expect(took).toEqual([]);
    expect(readSignInAgain()).toBeNull();
    expect([notTheirs, cancelled]).toEqual([1, 0]);
  });

  it("Delete says only that the person confirms once more; somebody else's press opens nothing for Ana", async () => {
    await open(<V4DeletePrivate runId={RUN} catalog={catalog} publicCatalog={publicCatalog as Record<string, string>} onDeleted={() => undefined} />);
    signedIn("bogdan");
    await press("[data-delete-private-open]");
    expect(step()).toBe("OTHER_ACCOUNT");
    await signsIn("ana");
    expect(step()).toBe("PRESS_AGAIN");
    await press("[data-sign-in-again-close]");
    expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
    signedIn(null);
    await press("[data-delete-private-open]");
    expect(words()).toContain(`${TEXT} Once you are signed in, you confirm once more.`);
    await signsIn("ana");
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
    expect(took).toEqual([]);
  });
});

describe("pressed with nobody signed in", () => {
  it("on a page whose person was never named: the window makes no promise, and nothing goes by itself whoever signs in", async () => {
    signedIn("ana");
    whoIsLost = true;
    await open();
    signedIn(null);
    const over = cancelWaiting(RUN).catch(() => null);
    await settle();
    expect(step()).toBe("SIGNED_OUT");
    expect(words()).not.toContain("send");
    whoIsLost = false;
    await signsIn("bogdan");
    expect(step()).toBe("PRESS_AGAIN");
    await press("[data-sign-in-again-close]");
    await over;
    expect(took).toEqual([]);
  });
});

describe("in random lives of one open page", () => {
  /** The same numbers for the same seed. */
  const numbers = (seed: number) => () => { seed = (seed * 48_271) % 2_147_483_647; return seed / 2_147_483_647; };
  /** On a clock of its own, so that the same lives are lived however slow the machine is. */
  const tick = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); };
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("nothing goes out as anybody but the one who was signed in when it was pressed; what Ana pressed signed out still goes by itself", async () => {
    const faults: string[] = [];
    let byThemselves = 0;
    let again = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const random = numbers(seed * 7_919);
      took.length = 0;
      signedIn("ana");
      takesMs = () => 0;
      pageLoaded(heldSessionCookie, HERE);
      let change = (): void => undefined;
      const unhost = hostSignInAgain({ client: contractClient, onSignInChange: (listener) => { change = listener; return () => undefined; },
        later: (look) => { const timer = setTimeout(look, 1); return () => { clearTimeout(timer); }; }, loadAnew: () => undefined });
      signInAgainPageOpened(HERE);
      await tick(1);
      takesMs = () => Math.floor(random() * 3);
      const by = new Map<string, Person | null>();
      const over: Promise<unknown>[] = [];
      for (let step = 0; step < 12; step += 1) {
        const what = random();
        if (what < 0.4) {
          const run = `11111111-1111-4111-8111-${String(seed * 100 + step).padStart(12, "0")}`;
          const held = heldSessionCookie();
          by.set(run, held === null ? null : sessions.get(held)!.account);
          over.push(cancelWaiting(run));
        } else if (what < 0.75) {
          signedIn(what < 0.55 ? "ana" : what < 0.65 ? "bogdan" : null);
          if (random() < 0.8) change();
        } else if (what < 0.8 && heldSessionCookie() !== null) sessions.get(heldSessionCookie()!)!.over = true;
        else if (readSignInAgain()?.step === "PRESS_AGAIN") { again += 1; closeSignInAgain(); }
        await tick(random() < 0.5 ? 0 : 2);
      }
      signedIn("ana");
      change();
      await tick(12);
      closeSignInAgain();
      await tick(4);
      unhost();
      const lifeEnds = Promise.all(over);
      await tick(1_000);
      await lifeEnds;
      for (const { route, as } of took) {
        const presser = by.get(route.split("/")[3]!)!;
        if (presser === null && as === "ana") byThemselves += 1;
        if (as !== "ana" || (presser !== null && presser !== as)) faults.push(`life ${seed}: pressed by ${presser}, done as ${as}`);
      }
    }
    expect(faults).toEqual([]);
    expect(byThemselves).toBeGreaterThan(20);
    expect(again).toBeGreaterThan(10);
  }, 60_000);
});
