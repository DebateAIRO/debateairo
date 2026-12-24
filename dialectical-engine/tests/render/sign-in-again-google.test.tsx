// @vitest-environment jsdom

import { act, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import auth from "../../apps/ui/messages/en/auth.json" with { type: "json" };
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { AuthCatalogProvider } from "../../apps/ui/components/AuthCatalogProvider.js";
import { SignInAgainDialog } from "../../apps/ui/components/SignInAgainDialog.js";
import { V4MakePublic } from "../../apps/ui/components/v4/V4MakePublic.js";
import { SignInAgainHost } from "../../apps/ui/components/SignInAgainHost.js";
import { SocialCompleteFlow } from "../../apps/ui/components/auth/SocialCompleteFlow.js";
import { LoginFlow } from "../../apps/ui/components/LoginFlow.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { contractClient, heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { endSession } from "../../apps/ui/lib/endSession.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { closeSignInAgain, goBackToPageLeft, leaveToSignIn, throughSignIn, type SignInPurpose } from "../../apps/ui/lib/signInAgain.js";
import { carryOnSignInTrip, GOES_BY_ITSELF_MS, resetSignInTrip, signInTripBack, signInTripIsOff, watchSignInTrip, type SignInTripPart, type SignInTripRequest } from "../../apps/ui/lib/signInTrip.js";
import { useSignInTrip } from "../../apps/ui/lib/useSignInTrip.js";
import { keepWordsInTab, resetTabKept, TAB_KEPT_ITEM, tabKeptReady } from "../../apps/ui/lib/v4/tabKept.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { input, mount, unmount } from "./task11-harness.js";

/*
 * A person who signs in only with Google: the same tab goes to Google and comes back to the page as it was, and what was pressed goes by itself.
 * The server below is the one thing made up; the page's client, the dialog, the return page and the tab's storage are the site's own. Leaving a
 * page takes it off the screen and forgets its memory, as a browser does; what the tab's storage holds stays.
 */
type Sent = Readonly<{ route: string; body: string; as: string | null }>;
const net = vi.hoisted(() => {
  const net = { sent: [] as Sent[], answer: async (_route: string): Promise<Response> => new Response(null, { status: 503 }), as: (): string | null => null };
  globalThis.fetch = (async (address: string, init?: RequestInit) => {
    const route = `${init?.method ?? "GET"} ${String(address).replace(/^\/api/u, "")}`;
    net.sent.push({ route, body: typeof init?.body === "string" ? init.body : "", as: net.as() });
    return net.answer(route);
  }) as typeof fetch;
  return net;
});
const nav = vi.hoisted(() => ({ path: "/debates/11111111-1111-4111-8111-111111111111" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));
vi.mock("@/lib/phoneCompletionDraft", () => ({ ownedPhoneCompletionDraft: async () => null }));

const C = { ...v4, ...auth } as unknown as Record<string, string>;
const RUN = "11111111-1111-4111-8111-111111111111";
const PAGE = `/debates/${RUN}`;
const GOOGLE = "https://accounts.google.test/o/oauth2/auth?state=made-up";
const TYPED = "My own clinic closes its night ward.";
const ANA = "owner:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MARIA = "owner:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const site = { account: null as string | null, passkey: false, password: false, google: true, ending: false, sends: [] as Array<number | "LOST">,
  /** What Google's address waits for. */ wait: null as Promise<void> | null,
  /** The version of the debate that can go public, as the server has it. */ version: { state: "NONE" } as Record<string, unknown> };
let sessions = 0;
let cookies: Readonly<{ drop(): void }> | null = null;
const signedIn = (account: string | null): void => {
  cookies?.drop();
  cookies = account === null ? null : holdSessionCookies(sessions += 1);
  site.account = account;
};
net.as = () => site.account;
const refused = (status: number, error: string) => Response.json({ error }, { status });
net.answer = async (route) => {
  if (route === "GET /v1/session") return site.account === null ? refused(401, "SESSION_REQUIRED")
    : Response.json({ asker_id: site.account, session_id: "22222222-2222-4222-8222-222222222222", caller_scope: "ASKER", ownership_provenance: "server_session", provisional_identity_model: false });
  if (route === "GET /v1/account/auth-methods") return Response.json({ recovery_codes_remaining: 7, step_up_providers: ["google"], available_step_up_methods: ["provider"],
    email_codes: site.password ? "on" : "not_offered",
    methods: site.passkey ? [{ factor_id: "22222222-2222-4222-8222-222222222222", type: "passkey", label: null, created_at: "2026-01-01T00:00:00.000Z", last_used_at: null, removable: true }] : [] });
  if (route === "POST /v1/auth/social/google/begin") await site.wait;
  if (route === "POST /v1/auth/social/google/begin") return site.google ? Response.json({ authorization_url: GOOGLE }) : refused(503, "AUTH_TEMPORARILY_UNAVAILABLE");
  if (route === "POST /v1/auth/logout") { signedIn(null); return new Response(null, { status: 204 }); }
  if (site.account === null) return refused(401, "SESSION_REQUIRED");
  if (route === `GET /v1/runs/${RUN}/visibility`) return Response.json({ state: "PRIVATE", public_ref: null, may_publish: true });
  if (route === `GET /v1/runs/${RUN}/publish-request`) return Response.json({ state: "NONE" });
  if (route === `GET /v1/runs/${RUN}/cleaned-version`) return Response.json(site.version);
  if (route === `POST /v1/runs/${RUN}/cleaned-version/answer`) return Response.json({ state: "SAID" });
  if (route === "GET /v1/account/email") return Response.json({ email: "ana@example.test", recovery_email: null, pending: null, pseudonym: "QuietHeron" });
  if (route.endsWith("/continue")) {
    const next = site.sends.shift();
    if (next === "LOST") throw new TypeError("Failed to fetch");
    return next === undefined ? Response.json({ state: "CONTINUING" }) : refused(next, "RUN_NOT_CONTINUABLE");
  }
  return refused(404, "NOT_FOUND");
};
const continued = () => net.sent.filter(({ route }) => route === `POST /v1/runs/${RUN}/continue` ).map(({ as }) => as);

const settle = (rounds = 20) => act(async () => { for (let i = 0; i < rounds; i += 1) await new Promise((done) => setTimeout(done, 0)); });
const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const press = async (selector: string) => { await act(async () => { find(selector)!.click(); }); await settle(); };
const step = () => find("[data-sign-in-again]")?.getAttribute("data-sign-in-again") ?? null;
const said = () => find("[data-sign-in-again]")?.textContent ?? "";
/** The tab's one item, and the trip's part of it. */
const item = () => JSON.parse(window.sessionStorage.getItem(TAB_KEPT_ITEM) ?? "null") as Record<string, unknown> | null;
const aside = () => (item()?.trip === undefined ? null : JSON.stringify(item()!.trip));
const putAside = (trip: unknown) => window.sessionStorage.setItem(TAB_KEPT_ITEM, JSON.stringify({ v: 1, trip }));
/** Everywhere a page, an address or a request could show what the person wrote. */
const everywhere = () => [document.documentElement.outerHTML, window.location.href, document.cookie, JSON.stringify(window.history.state), JSON.stringify(net.sent),
  JSON.stringify({ ...window.sessionStorage, ...window.localStorage })].join("\n");

const went: string[] = [];
const loaded = vi.fn();
const sent: Array<Readonly<{ words: string; as: string | null }>> = [];
let leavePage: (() => Promise<void>) | null = null;
type PageProps = Readonly<{ purpose?: SignInPurpose; again?: SignInTripRequest; words?: string; carries?: SignInTripPart | "STAYS" | null }>;

/** A page with a box and a button: what is typed is sent. */
function Page({ purpose = "DIG", again, words = "", carries }: PageProps) {
  const [text, setText] = useState(words);
  const [state, setState] = useState<"IDLE" | "SENDING" | "CONFIRMING">("IDLE");
  const button = useRef<HTMLButtonElement | null>(null);
  const send = async (typed: string): Promise<void> => {
    setState("SENDING");
    try {
      await throughSignIn(async () => { await contractClient.readSession(); sent.push({ words: typed, as: site.account }); }, { purpose, returnFocus: button });
    } catch { /* The page says it. */ }
    setState("IDLE");
  };
  useSignInTrip("page", {
    carry: () => (carries !== undefined ? carries : text === "" ? null : { for: state === "SENDING" ? purpose : null, data: text }),
    ready: true,
    putBack: (data, goes) => {
      setText(String(data));
      if (goes && purpose === "CONFIRM") setState("CONFIRMING");
      else if (goes) void send(String(data));
    }
  });
  return <main><textarea data-words="" value={text} onChange={(event) => setText(event.target.value)} />
    {state === "CONFIRMING" ? <button data-confirm="">Delete</button> : null}
    <button ref={button} data-go="" onClick={() => { void send(text); }}>Go</button>
    <button data-continue="" onClick={() => { void throughSignIn(async () => contractClient.continueRun(RUN), again === undefined ? {} : { again }).catch(() => undefined); }}>Continue</button></main>;
}
const dialogPart = async () => (props: React.ComponentProps<typeof SignInAgainDialog>) => <SignInAgainDialog {...props} load={loaded} leave={(to) => went.push(to)} />;

/** A document opens at `path`: nothing is in its memory yet. */
async function open(path: string, content: React.ReactNode): Promise<void> {
  const held = { ...window.sessionStorage } as Record<string, string>;
  await leavePage?.();
  resetSignInTrip();
  resetTabKept();
  // A document that is left runs nothing more; only the stand-in for leaving it takes the page apart, which reads as closing the dialog.
  window.sessionStorage.clear();
  for (const [name, value] of Object.entries(held)) window.sessionStorage.setItem(name, value);
  if (`${window.location.pathname}${window.location.search}` !== path) window.history.pushState(null, "", path);
  nav.path = window.location.pathname;
  pageLoaded(heldSessionCookie, nav.path);
  const { host, root } = await mount(<AuthCatalogProvider catalog={auth}><SignInAgainHost catalog={C} loadAnew={loaded} load={dialogPart} />{content}</AuthCatalogProvider>);
  let gone = false;
  leavePage = async () => { if (!gone) { gone = true; await unmount(root, host); } };
  await settle();
}
/** The page, its sign-in over, and the press: the dialog is up. */
async function ends(props: PageProps = {}, button = "[data-go]", path = PAGE): Promise<void> {
  signedIn(ANA);
  await open(path, <Page words={TYPED} {...props} />);
  signedIn(null);
  net.sent.length = 0;
  await press(button);
  await settle();
}
const google = "[data-sign-in-again-google]";
/** The page Google sends the tab back to, with `account` signed in there; the page that opens after it. */
async function comesBack(account: string, props: PageProps = {}, content: React.ReactNode = <Page {...props} />): Promise<"BACK" | "OTHER" | "NONE"> {
  await open("/social/complete", <p>…</p>);
  signedIn(account);
  let opened: readonly [string, unknown] | null = null;
  const how = await signInTripBack(contractClient, (path, state) => { opened = [path, state]; });
  if (how !== "BACK") return how;
  const [path, state] = opened!;
  window.history.replaceState(state, "", path);
  await open(path, content);
  return how;
}

beforeEach(() => {
  Object.assign(site, { passkey: false, password: false, google: true, sends: [], wait: null, version: { state: "NONE" } });
  net.sent.length = 0;
  sent.length = 0;
  went.length = 0;
  loaded.mockClear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", PAGE);
});
afterEach(async () => {
  await leavePage?.();
  leavePage = null;
  signedIn(null);
  resetSignInTrip();
  resetTabKept();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the dialog of an account that signs in only with Google", () => {
  it("says that the words are safe, and its one button takes this same tab to Google", async () => {
    await ends();
    expect(step()).toBe("SIGNED_OUT");
    expect(said()).toContain("Your sign-in has ended, so nothing was sent yet. Your words are safe, and we send them as soon as you are signed in.");
    expect(find(google)!.textContent).toBe("Continue with Google");
    expect(find("[data-sign-in-again-page], [target=_blank]")).toBeNull();
    expect(aside()).toBeNull();
    await press(google);
    expect(went).toEqual([GOOGLE]);
    expect(aside()).toContain(TYPED);
  });

  it("nothing typed or pressed is in an address, or in anything sent before the sign-in", async () => {
    await ends();
    await press(google);
    expect(net.sent.filter(({ route }) => route.startsWith("POST"))).toEqual([{ route: "POST /v1/auth/social/google/begin", body: JSON.stringify({ next: "/new" }), as: null }]);
    expect(JSON.stringify(net.sent)).not.toContain("clinic");
    expect(went.join()).not.toContain("clinic");
    expect(window.location.href).not.toContain("clinic");
    expect(window.localStorage.length).toBe(0);
  });

  it("a page whose own words are not sent keeps the first sentence", async () => {
    await ends({ again: { call: "continueRun", args: [RUN] } }, "[data-continue]");
    expect(said()).toContain(`${C["v4.signInAgain.text"]} ${C["v4.signInAgain.after.REQUEST"]}`);
    expect(find(google)).not.toBeNull();
  });

  it("an account that also has a passkey uses it, and is not sent to Google", async () => {
    vi.stubGlobal("PublicKeyCredential", class {});
    site.passkey = true;
    try {
      await ends();
      expect(find(google)).toBeNull();
      expect(find("[data-sign-in-again-page]")).not.toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it.each([["something on it could not be put back", { carries: "STAYS" }], ["nothing on it could send what was pressed", { carries: null }],
    ["something else on it is on its way", { carries: { for: "START", data: TYPED } }]] as const)(
    "a page that must not be left keeps the sign-in in a new tab: %s", async (_why, props) => {
      await ends(props);
      expect(find(google)).toBeNull();
      expect(find("[data-sign-in-again-page]")).not.toBeNull();
    });

  it.each([["could not be put back", "STAYS"], ["is on its way for something else", { for: "START", data: "another" }]] as const)(
    "what was pressed could go along, but another part of the page %s: the page is not left", async (_why, part) => {
      signedIn(ANA);
      await open(PAGE, <Page words={TYPED} />);
      const stop = carryOnSignInTrip("another part", () => part);
      signedIn(null);
      await press("[data-go]");
      expect(step()).toBe("SIGNED_OUT");
      expect(find(google)).toBeNull();
      stop();
    });

  it("a request that names only what it is about does not go while words of the page are on their way: the page stays", async () => {
    await ends({ again: { call: "continueRun", args: [RUN] }, carries: { for: "REQUEST", data: TYPED } }, "[data-continue]");
    expect(find(google)).toBeNull();
  });

  it("Google cannot be reached: the dialog says so, offers the new tab, and nothing is put aside", async () => {
    site.google = false;
    await ends();
    await press(google);
    expect(went).toEqual([]);
    expect(said()).toContain(C["auth.social.unavailable"]);
    expect(find("[data-sign-in-again-page]")).not.toBeNull();
    expect(aside()).toBeNull();
  });

  it("the tab's storage refuses: the page is not left", async () => {
    await ends();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    await press(google);
    expect(went).toEqual([]);
    expect(find("[data-sign-in-again-page]")).not.toBeNull();
    expect(find<HTMLTextAreaElement>("[data-words]")!.value).toBe(TYPED);
  });

  it("pressed twice, Google is asked once", async () => {
    await ends();
    await act(async () => { find(google)!.click(); find(google)!.click(); });
    await settle();
    expect(net.sent.filter(({ route }) => route.includes("/social/"))).toHaveLength(1);
    expect(went).toHaveLength(1);
  });

  it("cancelled while Google is being asked: the page stays, with nothing put aside", async () => {
    await ends();
    await act(async () => { find(google)!.click(); closeSignInAgain(); });
    await settle();
    expect(went).toEqual([]);
    expect(aside()).toBeNull();
  });

  it("cancelled, and asked again before Google's answer to the first: that answer does not take the page away", async () => {
    await ends();
    let answer = (): void => undefined;
    site.wait = new Promise((done) => { answer = done; });
    await press(google);
    await act(async () => { closeSignInAgain(); });
    await settle();
    await press("[data-go]");
    expect(find(google)).not.toBeNull();
    answer();
    await settle();
    expect(went).toEqual([]);
    expect(aside()).toBeNull();
    expect(step()).toBe("SIGNED_OUT");
  });
});

describe("the way back, with the page's own account", () => {
  it("the page is as it was and the request goes once, by itself; nothing stays in the tab", async () => {
    await ends();
    await press(google);
    expect(await comesBack(ANA)).toBe("BACK");
    expect(`${window.location.pathname}`).toBe(PAGE);
    expect(find<HTMLTextAreaElement>("[data-words]")!.value).toBe(TYPED);
    expect(sent).toEqual([{ words: TYPED, as: ANA }]);
    expect(aside()).toBeNull();
    expect(step()).toBeNull();
  });

  it("the page's place, in its address, comes back too", async () => {
    await ends({}, "[data-go]", `${PAGE}?at=n-smr`);
    await press(google);
    await comesBack(ANA);
    expect(`${window.location.pathname}${window.location.search}`).toBe(`${PAGE}?at=n-smr`);
    expect(sent).toHaveLength(1);
  });

  it("loaded once more, by the person or by a second return, it sends nothing again", async () => {
    await ends();
    await press(google);
    const copy = aside()!;
    await comesBack(ANA);
    await open(PAGE, <Page />);
    expect(sent).toHaveLength(1);
    expect(await signInTripBack(contractClient, () => { throw new Error("opened"); })).toBe("NONE");
    expect(copy).toContain(TYPED);
    expect(sent).toHaveLength(1);
  });

  it("a part of the page that is drawn again after the way back is not given what was pressed a second time", async () => {
    await ends();
    await press(google);
    await open("/social/complete", <p>…</p>);
    signedIn(ANA);
    await signInTripBack(contractClient, () => undefined);
    let again: () => void = () => undefined;
    const Drawn = () => {
      const [turn, setTurn] = useState(0);
      again = () => { setTurn((now) => now + 1); };
      return <Page key={turn} />;
    };
    await open(PAGE, <Drawn />);
    expect(sent).toEqual([{ words: TYPED, as: ANA }]);
    await act(async () => { again(); });
    await settle();
    expect(sent).toHaveLength(1);
  });

  it("the return page run twice at once sends a request by its name once", async () => {
    await ends({ again: { call: "continueRun", args: [RUN] } }, "[data-continue]");
    await press(google);
    await open("/social/complete", <p>…</p>);
    signedIn(ANA);
    const opened: string[] = [];
    await Promise.all([1, 2].map(() => signInTripBack(contractClient, (path) => { opened.push(path); })));
    expect(continued()).toEqual([null, ANA]);
    expect(new Set(opened)).toEqual(new Set([PAGE]));
  });

  it.each([["DIG", 1], ["CONFIRM", 0]] as const)("a %s is sent %i times by itself: what needs a confirmation asks for it again", async (purpose, times) => {
    await ends({ purpose });
    await press(google);
    await comesBack(ANA, { purpose });
    expect(sent).toHaveLength(times);
    expect(find("[data-confirm]") !== null).toBe(purpose === "CONFIRM");
  });

  it("a request that names only what it is about is sent before the page opens, and not by the page", async () => {
    await ends({ again: { call: "continueRun", args: [RUN] } }, "[data-continue]");
    await press(google);
    await comesBack(ANA);
    expect(continued()).toEqual([null, ANA]);
    expect(step()).toBeNull();
  });

  it.each([[409, "PRESS_AGAIN"], ["LOST", null]] as const)("that request answered %s: the page says %s", async (answered, says) => {
    await ends({ again: { call: "continueRun", args: [RUN] } }, "[data-continue]");
    await press(google);
    site.sends.push(answered);
    await comesBack(ANA);
    await act(async () => { await new Promise((done) => setTimeout(done, 1_200)); });
    expect(continued()).toEqual([null, ANA]);
    expect(step()).toBe(says);
  });

  it("words the V4 pages keep in this tab go along, and are there again", async () => {
    signedIn(ANA);
    await open(PAGE, <Page words={TYPED} />);
    await tabKeptReady();
    keepWordsInTab("A question of mine.");
    await settle();
    expect(window.sessionStorage.getItem(TAB_KEPT_ITEM)).toContain("A question of mine.");
    signedIn(null);
    await press("[data-go]");
    await press(google);
    // While the tab is away everything is in the trip's part, with one rule for when it goes.
    expect(Object.keys(item()!)).toEqual(["v", "trip"]);
    expect(aside()).toContain("A question of mine.");
    await comesBack(ANA);
    await tabKeptReady();
    expect(window.sessionStorage.getItem(TAB_KEPT_ITEM)).toContain("A question of mine.");
  });
});

describe("the version of a debate that can go public", () => {
  const version = (id: string, after: string, state = "OFFERED") => ({ state, proposal_id: id, dropped_sources: [],
    changes: [{ reason: "PRIVATE_PERSON", before: "Ilinca bakes at home.", after }] });
  const FIRST = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const SECOND = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const placeRef = { current: null };
  const mark = () => <V4MakePublic runId={RUN} catalog={C} onPublished={() => undefined} onRemoved={() => undefined} placeRef={placeRef} />;
  const answers = () => net.sent.filter(({ route }) => route.endsWith("/cleaned-version/answer")).map(({ body, as }) => [JSON.parse(body), as]);
  const at = () => find("[data-make-public-step]")?.getAttribute("data-make-public-step") ?? null;
  const pressNamed = async (name: string) => {
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("[data-make-public-dialog] button")].find((button) => button.textContent!.trim() === name)!.click(); });
    await settle();
  };
  /** The version open on her page, her sign-in over, one of its two buttons pressed, and away to Google. */
  const pressesAndLeaves = async (name: string): Promise<void> => {
    signedIn(ANA);
    site.version = version(FIRST, "The tenant bakes at home.");
    await open(PAGE, mark());
    await press("[data-cleaned-open]");
    signedIn(null);
    await pressNamed(name);
    await press(google);
    expect(went).toEqual([GOOGLE]);
    net.sent.length = 0;
  };

  it.each([["v4.cleaned.publish", "PUBLISH_THIS_VERSION"], ["v4.cleaned.keepPrivate", "KEEP_IT_PRIVATE"]] as const)(
    "%s pressed, then the way over Google: nothing of the version or of the answer is put aside, none is sent by itself, and the version is there again with its buttons", async (name, answer) => {
      await pressesAndLeaves(C[name]!);
      for (const held of ["bakes", "Ilinca", FIRST, answer]) expect(aside()).not.toContain(held);
      expect(await comesBack(ANA, {}, mark())).toBe("BACK");
      expect(document.querySelector("[data-make-public-dialog]")!.textContent).toContain("The tenant bakes at home.");
      expect(answers()).toEqual([]);
      await pressNamed(C[name]!);
      expect(answers()).toEqual([[{ proposal_id: FIRST, answer }, ANA]]);
      expect(at()).toBe(answer === "PUBLISH_THIS_VERSION" ? "WARN" : null);
    });

  it("another version was made meanwhile: that one is shown, and the answer names it", async () => {
    await pressesAndLeaves(C["v4.cleaned.publish"]!);
    site.version = version(SECOND, "Somebody bakes.");
    await comesBack(ANA, {}, mark());
    expect(document.querySelector("[data-make-public-dialog]")!.textContent).toContain("Somebody bakes.");
    expect(answers()).toEqual([]);
    await pressNamed(C["v4.cleaned.publish"]!);
    expect(answers()).toEqual([[{ proposal_id: SECOND, answer: "PUBLISH_THIS_VERSION" }, ANA]]);
  });

  it.each(["NONE", "PREPARING", "NOT_POSSIBLE"])("the version is gone meanwhile (%s): no dialog offers the debate as it is in its place", async (state) => {
    await pressesAndLeaves(C["v4.cleaned.publish"]!);
    site.version = { state };
    await comesBack(ANA, {}, mark());
    expect([find("[data-mark-place]") !== null, find("[data-make-public-dialog]"), answers()]).toEqual([true, null, []]);
  });

  it("somebody else comes back, or she signs out in another tab: no answer goes, and the tab holds nothing of it", async () => {
    await pressesAndLeaves(C["v4.cleaned.publish"]!);
    expect(await comesBack(MARIA, {}, mark())).toBe("OTHER");
    expect([answers(), aside()]).toEqual([[], null]);
    went.length = 0;
    await pressesAndLeaves(C["v4.cleaned.publish"]!);
    await open(PAGE, mark());
    signedIn(ANA);
    await act(async () => { announceSessionChange(); });
    await settle();
    signedIn(null);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect([answers(), aside()]).toEqual([[], null]);
  });

  it("the usual press of Make public, with no version: its warning is there again, and nothing is public by that", async () => {
    signedIn(ANA);
    await open(PAGE, mark());
    signedIn(null);
    await press("[data-make-public-open]");
    await press(google);
    await comesBack(ANA, {}, mark());
    expect(at()).toBe("WARN");
    expect(net.sent.filter(({ route }) => route.startsWith("POST") && route.includes(RUN))).toEqual([]);
  });
});

describe("the one item of the tab", () => {
  it("nothing else is written, whatever happens on the way", async () => {
    const written = new Set<string>();
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, name: string, value: string) { written.add(name); real.call(this, name, value); });
    await ends();
    await press(google);
    await comesBack(ANA);
    expect([...written]).toEqual([TAB_KEPT_ITEM]);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("what the pages in between keep or empty of their own does not touch the trip, nor the trip theirs", async () => {
    await ends();
    await press(google);
    const trip = aside();
    signedIn(ANA);
    await open("/login", <p>…</p>);
    await tabKeptReady();
    keepWordsInTab("Written meanwhile.");
    await settle();
    expect(item()).toMatchObject({ owner: ANA });
    expect(aside()).toBe(trip);
    // Somebody else's words of the pages are emptied as always; the trip has its own check of whose it is.
    signedIn(MARIA);
    await open("/login", <p>…</p>);
    await tabKeptReady();
    await settle();
    expect(JSON.stringify(item())).not.toContain("Written meanwhile.");
    expect(aside()).toBe(trip);
  });

  it("the trip taken out leaves the pages' own words in the item", async () => {
    signedIn(ANA);
    await open(PAGE, <Page words={TYPED} />);
    await tabKeptReady();
    keepWordsInTab("A question of mine.");
    await settle();
    window.sessionStorage.setItem(TAB_KEPT_ITEM, JSON.stringify({ v: 1, owner: ANA, words: { w1: "A question of mine." }, trip: { v: 1 } }));
    signInTripIsOff();
    expect(item()).toEqual({ v: 1, owner: ANA, words: { w1: "A question of mine." } });
  });
});

describe("half an hour", () => {
  const minutes = (count: number) => { const at = Date.now() + count * 60_000; vi.spyOn(Date, "now").mockReturnValue(at); };

  it("a press older than that is not sent: the words are back and the page says to press again", async () => {
    signedIn(ANA);
    await open(PAGE, <Page words={TYPED} />);
    signedIn(null);
    await press("[data-go]");
    minutes(20);
    await press(google);
    minutes(15);
    await comesBack(ANA);
    await act(async () => { await new Promise((done) => setTimeout(done, 1_200)); });
    expect(find<HTMLTextAreaElement>("[data-words]")!.value).toBe(TYPED);
    expect(sent).toEqual([]);
    expect(step()).toBe("PRESS_AGAIN");
    expect(said()).toContain(C["v4.signInAgain.pressAgain"]);
  });

  it("away for longer than that: the person is back on their page, and the words are gone from the tab", async () => {
    await ends();
    await press(google);
    minutes(GOES_BY_ITSELF_MS / 60_000 + 1);
    await open("/login?social=failed", <p>…</p>);
    expect(aside()).not.toContain(TYPED);
    expect(await comesBack(ANA)).toBe("BACK");
    expect(find<HTMLTextAreaElement>("[data-words]")!.value).toBe("");
    expect(sent).toEqual([]);
    expect(everywhere()).not.toContain("clinic");
  });

  it("a page of this site that stays open empties it by itself", async () => {
    await ends();
    await press(google);
    await open("/login?social=failed", <p>…</p>);
    vi.useFakeTimers();
    watchSignInTrip();
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    expect(aside()).toContain(TYPED);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(aside()).not.toContain("clinic");
  });

  it("a clock set back meanwhile keeps nothing longer", async () => {
    await ends();
    await press(google);
    minutes(-5);
    await open("/login", <p>…</p>);
    expect(aside()).not.toContain("clinic");
  });
});

describe("somebody else, or nobody", () => {
  it("another account comes back from Google: nothing is sent, nothing of the first person is left, and the page says whose it is", async () => {
    await ends({ again: { call: "continueRun", args: [RUN] } });
    await press(google);
    await open("/social/complete", <p>…</p>);
    signedIn(MARIA);
    let back = false;
    await act(async () => { back = await goBackToPageLeft(contractClient, () => { throw new Error("opened"); }); });
    await settle();
    expect(back).toBe(true);
    expect(step()).toBe("OTHER_ACCOUNT");
    expect(said()).toContain(C["v4.signInAgain.otherAccount"]);
    expect(everywhere()).not.toContain("clinic");
    expect([sent, continued()]).toEqual([[], []]);
    expect(window.sessionStorage.length).toBe(0);
    await press("[data-sign-in-again-close]");
    expect(went.at(-1)).toBe("/debates");
    // The first person comes back later: there is nothing to go on with.
    signedIn(ANA);
    await open(PAGE, <Page />);
    expect([sent, find<HTMLTextAreaElement>("[data-words]")!.value]).toEqual([[], ""]);
  });

  it("\"Sign out\" there signs that account out and leads to the sign-in", async () => {
    await ends();
    await press(google);
    await open("/social/complete", <p>…</p>);
    signedIn(MARIA);
    await act(async () => { await goBackToPageLeft(contractClient, () => { throw new Error("opened"); }); });
    await settle();
    await press("[data-sign-in-again-sign-out]");
    expect(site.account).toBeNull();
    expect(went.at(-1)).toBe("/login");
  });

  it("the account changes between the return and the page: nothing is put back or sent", async () => {
    await ends();
    await press(google);
    await open("/social/complete", <p>…</p>);
    signedIn(ANA);
    expect(await signInTripBack(contractClient, () => undefined)).toBe("BACK");
    signedIn(MARIA);
    await open(PAGE, <Page />);
    expect([sent, find<HTMLTextAreaElement>("[data-words]")!.value, aside()]).toEqual([[], "", null]);
  });

  it("the page's address opened by hand, with no sign-in made in this tab, sends nothing, and the item is gone", async () => {
    await ends();
    await press(google);
    signedIn(ANA);
    await open(PAGE, <Page />);
    expect([sent, find<HTMLTextAreaElement>("[data-words]")!.value, aside()]).toEqual([[], "", null]);
  });

  it("the return address opened by hand, with nobody signed in, opens nothing and destroys the item", async () => {
    await ends();
    await press(google);
    await open("/social/complete", <p>…</p>);
    expect(await signInTripBack(contractClient, () => { throw new Error("opened"); })).toBe("NONE");
    expect(aside()).toBeNull();
  });

  it("a tab that left no page is led nowhere, whatever another tab put aside", async () => {
    signedIn(ANA);
    await open("/social/complete", <p>…</p>);
    expect(await signInTripBack(contractClient, () => { throw new Error("opened"); })).toBe("NONE");
  });

  it("another page of the site opened after the sign-in is not given the words", async () => {
    await ends();
    await press(google);
    await open("/social/complete", <p>…</p>);
    signedIn(ANA);
    await signInTripBack(contractClient, () => undefined);
    await open("/debates", <Page />);
    expect([sent, find<HTMLTextAreaElement>("[data-words]")!.value, aside()]).toEqual([[], "", null]);
  });

  it.each([["ana", ANA, TYPED], ["somebody else", MARIA, ""]] as const)("Back at Google, with nobody signed in: the words wait for a sign-in; then %s comes", async (_who, account, words) => {
    await ends();
    await press(google);
    await open(PAGE, <Page />);
    expect(aside()).toContain(TYPED);
    expect(find<HTMLTextAreaElement>("[data-words]")!.value).toBe("");
    // The person signs in from this page, as from any other.
    await open("/login", <p>…</p>);
    expect(await comesBack(account)).toBe(account === ANA ? "BACK" : "OTHER");
    await act(async () => { await new Promise((done) => setTimeout(done, 1_200)); });
    if (account === ANA) {
      expect(find<HTMLTextAreaElement>("[data-words]")!.value).toBe(words);
      expect(step()).toBe("PRESS_AGAIN");
    }
    expect(sent).toEqual([]);
    expect(aside()).toBeNull();
    if (account !== ANA) expect(everywhere()).not.toContain("clinic");
  });

  it("Back at Google: after the same half hour the words are gone all the same, and a page that opens signed in does not keep them", async () => {
    await ends();
    await press(google);
    await open(PAGE, <Page />);
    const at = Date.now() + 31 * 60_000;
    vi.spyOn(Date, "now").mockReturnValue(at);
    await open("/help", <p>…</p>);
    expect(everywhere()).not.toContain("clinic");
    vi.restoreAllMocks();
    await ends();
    await press(google);
    await open(PAGE, <Page />);
    signedIn(ANA);
    await open(PAGE, <Page />);
    expect([sent, aside()]).toEqual([[], null]);
  });

  it("Back at Google, with nobody signed in; then they sign in and out in another tab: this tab hears of the sign-out, and the words are gone", async () => {
    await ends();
    await press(google);
    await open(PAGE, <Page />);
    signedIn(ANA);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(aside()).toContain(TYPED);
    signedIn(null);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(aside()).toBeNull();
    expect(everywhere()).not.toContain("clinic");
  });

  it("Back at Google, with nobody signed in; then somebody else signs in in another tab: the words are gone from this one", async () => {
    await ends();
    await press(google);
    await open(PAGE, <Page />);
    expect(aside()).toContain(TYPED);
    signedIn(MARIA);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(aside()).toBeNull();
    expect(everywhere()).not.toContain("clinic");
    expect(sent).toEqual([]);
  });

  it("where the sign-in itself is made, another account's sign-in is heard too: the way back still says whose the page is, and destroys the words", async () => {
    await ends();
    await press(google);
    await open("/social/complete", <p>…</p>);
    signedIn(MARIA);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(await signInTripBack(contractClient, () => { throw new Error("opened"); })).toBe("OTHER");
    expect(aside()).toBeNull();
  });

  it("the person cancels, or signs out: nothing stays put aside", async () => {
    await ends();
    await press(google);
    await press("[data-sign-in-again-close], [data-sign-in-again-cancel]");
    expect(aside()).toBeNull();
    await ends();
    await press(google);
    await open("/login", <p>…</p>);
    expect(aside()).toContain(TYPED);
    signedIn(MARIA);
    await act(async () => { await endSession(contractClient, { redirectTo: null }); });
    expect(aside()).toBeNull();
  });
});

describe("where the way back leads", () => {
  it.each(["https://evil.test/", "//evil.test/", "/\\evil.test", "javascript:alert(1)", "/login?next=/debates", "/public/debate/x/private-copy", "/settings/../../evil", `${PAGE}/other`, "debates", ""])(
    "a kept address that is not a page of this site, %j, leads nowhere", async (path) => {
      await ends();
      await press(google);
      putAside({ ...JSON.parse(aside()!), path });
      await open("/social/complete", <p>…</p>);
      signedIn(ANA);
      expect(await signInTripBack(contractClient, () => { throw new Error("opened"); })).toBe("NONE");
    });

  it.each(["words", null, [], { v: 2 }, { v: 1, account: ANA, path: PAGE }])("a part that is not a note of this site, %j, is none", async (trip) => {
    signedIn(ANA);
    putAside(trip);
    await open("/social/complete", <p>…</p>);
    expect(await signInTripBack(contractClient, () => { throw new Error("opened"); })).toBe("NONE");
  });

  it.each([`/public/debate/${RUN}`, `/public/debate/${RUN}/private-copy`, `/public/debate/${RUN}/report`, `/debates/${RUN}/report`, "/debates?level=plain"])("%s may be left and come back to", async (path) => {
    await ends({}, "[data-go]", path);
    await press(google);
    expect(await comesBack(ANA)).toBe("BACK");
    expect(`${window.location.pathname}${window.location.search}`).toBe(path);
    expect(sent).toHaveLength(1);
  });

  it("a question in the page's address stays in no place of the tab, goes with the page, and is gone from the item half an hour later", async () => {
    const asked = "Should my own clinic close its night ward?";
    const holds = () => decodeURIComponent(`${window.location.href} ${JSON.stringify(window.history.state)}`.replaceAll("+", " ")).includes(asked);
    signedIn(ANA);
    await open(`/debates?topic=${encodeURIComponent(asked)}&level=plain`, <Page words={asked} />);
    window.history.replaceState({ __NA: true, tree: ["", [`__PAGE__?${JSON.stringify({ topic: asked })}`]] }, "");
    signedIn(null);
    await press("[data-go]");
    await press(google);
    expect(went).toEqual([GOOGLE]);
    expect([holds(), window.location.search]).toEqual([false, "?level=plain"]);
    expect(window.history.state).toEqual({ __NA: true, tree: ["", ["__PAGE__"]] });
    expect(aside()).toContain(asked);
    expect(item()).toMatchObject({ trip: { path: "/debates?level=plain" } });
    const at = Date.now() + 31 * 60_000;
    vi.spyOn(Date, "now").mockReturnValue(at);
    await open("/help", <p>…</p>);
    expect(decodeURIComponent(JSON.stringify(item()).replaceAll("+", " "))).not.toContain("clinic");
  });

  it("a page no sign-in leads back to is not left", async () => {
    await ends({}, "[data-go]", "/help");
    expect(find(google)).toBeNull();
    await act(async () => { expect(leaveToSignIn(GOOGLE, (to) => went.push(to))).toBe(false); });
    expect([went, aside()]).toEqual([[], null]);
  });
});

describe("the pages where the sign-in is made", () => {
  const TOKEN = "a".repeat(43);
  const loginClient = (over: Record<string, unknown> = {}) => ({ readSession: contractClient.readSession,
    socialLoginStatus: vi.fn(async () => ({ expires_at: new Date(Date.now() + 300_000).toISOString(), available_methods: ["totp"] })),
    socialSignupStatus: vi.fn(async () => ({ provider: "google", email: "new@example.org", name: null, expires_at: new Date(Date.now() + 300_000).toISOString() })), ...over });

  it("Google names someone with no account here: what was put aside is destroyed before anything else", async () => {
    await ends();
    await press(google);
    window.history.pushState(null, "", `/social/complete#kind=signup&token=${TOKEN}`);
    await open("/social/complete", <SocialCompleteFlow client={loginClient() as never} />);
    expect(aside()).toBeNull();
    expect(everywhere()).not.toContain("clinic");
  });

  it("a sign-in that is still under way keeps it, and leads nowhere yet", async () => {
    await ends();
    await press(google);
    window.history.pushState(null, "", `/social/complete#kind=login&token=${TOKEN}`);
    await open("/social/complete", <SocialCompleteFlow client={loginClient() as never} />);
    expect(aside()).toContain(TYPED);
    expect(sent).toEqual([]);
  });

  /** Types into the one field `selector` and sends its form. */
  const enter = async (fields: Readonly<Record<string, string>>): Promise<void> => {
    for (const [selector, value] of Object.entries(fields)) await input(document.body, selector, value);
    await settle();
    await act(async () => { if (find(Object.keys(fields)[0]!)?.isConnected === true) find(Object.keys(fields)[0]!)!.closest("form")!.requestSubmit(); });
    await settle(40);
  };
  const authenticated = async () => { signedIn(ANA); return { status: "authenticated", csrf_token: "c".repeat(43) }; };
  // This browser stand-in cannot load a page; the address it was told to load is what is looked at.
  const quiet = () => { vi.spyOn(console, "error").mockImplementation(() => undefined); };

  it("the code after Google is right: the tab goes to the page that was left, not to the place a sign-in usually leads to", async () => {
    quiet();
    await ends();
    await press(google);
    window.history.pushState(null, "", `/social/complete#kind=login&token=${TOKEN}&next=%2Fnew`);
    const completeLogin = vi.fn(authenticated);
    await open("/social/complete", <SocialCompleteFlow client={loginClient({ completeLogin, authMethods: async () => ({ methods: [], recovery_codes_remaining: 7, available_step_up_methods: [], step_up_providers: [] }) }) as never} />);
    await enter({ "[name=code]": "123456" });
    expect(completeLogin).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe(PAGE);
    expect(JSON.parse(aside()!).back).toBe(true);
  });

  it("the person signs in another way on the sign-in page: the tab goes to the page that was left", async () => {
    quiet();
    await ends();
    await press(google);
    const beginLogin = vi.fn(authenticated);
    await open("/login?social=failed", <LoginFlow client={{ ...loginClient(), beginLogin, authProviders: async () => ({ providers: [] }), authMethods: async () => ({ methods: [], recovery_codes_remaining: 7, available_step_up_methods: [], step_up_providers: [] }) } as never} />);
    await enter({ "[name=email]": "ana@example.org", "[name=password]": "made-up-word-for-this-test" });
    expect(beginLogin).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe(PAGE);
    expect(JSON.parse(aside()!).back).toBe(true);
  });

  it("the person cancelled at Google: the sign-in page keeps the way back for another try", async () => {
    await ends();
    await press(google);
    await open("/login?social=failed", <LoginFlow client={{ beginLogin: vi.fn(), completeLogin: vi.fn(), beginSocialLogin: vi.fn(), authProviders: async () => ({ providers: [{ id: "google", name: "Google" }] }) } as never} />);
    expect(aside()).toContain(TYPED);
    expect(await comesBack(ANA)).toBe("BACK");
    expect(sent).toEqual([{ words: TYPED, as: ANA }]);
  });
});
