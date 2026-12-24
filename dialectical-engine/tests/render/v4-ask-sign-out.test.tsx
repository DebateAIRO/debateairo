// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useInsertionEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, warmCrisisCheck } from "@debateai/contract";

/*
 * The words of a person's question after they sign out: on a shared computer the next person finds none of them, in the box, in the tab's
 * storage, in the address or with the browser's Back. The ask page and its session gate are the real ones; the server, the consent and the
 * account's parts of the header are stood in. Every text is made up.
 */
const server = vi.hoisted(() => ({ who: "maria" as string | null, lists: 0, opened: [] as string[] }));
const router = vi.hoisted(() => ({ push: vi.fn(), pathname: "/debates" }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => router.pathname, useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/components/v4/V4QuotaPill", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/components/v4/V4QuotaPill.js")>()), V4QuotaPill: () => null
}));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
}));
vi.mock("@/lib/ageConfirmation", () => ({ ageConfirmationRequired: async () => false, ageConfirmationHref: () => "#age" }));
vi.mock("@/lib/api", () => {
  const signedIn = async (): Promise<{ asker_id: string }> => {
    if (server.who === null) throw new ContractHttpError("REQUEST_REFUSED" as never, 401, "SESSION_REQUIRED" as never);
    return { asker_id: server.who };
  };
  const never = (): Promise<never> => new Promise(() => undefined);
  return {
    COOKIE_SESSION_MARKER: "cookie", validateSession: signedIn, createDebate: never, forgetEndedSession: () => undefined,
    heldSessionCookie: () => null, holdsNoSession: () => server.who === null,
    contractClient: {
      readSession: signedIn, getLegalStatus: async () => ({ must_accept: [] }),
      readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }), readDigLinks: async () => ({ parent: null, children: [] }),
      readReadingLevel: async () => ({ reading_level: "plain" }), saveReadingLevel: async () => ({ reading_level: "plain" }),
      getAskRoom: async () => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS",
        start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [6, 9, 12, 15, 18, 21, 24] } }),
      clarifyAsk: async () => ({ source: "NONE" }),
      startPathCheck: async (_input: unknown, onEvent: (event: unknown) => void) => {
        onEvent({ event: "check", data: { check_ref: "chk.sig", language: { code: "en", name: "English" }, seats: 4 } });
        onEvent({ event: "end", data: { reason: "DONE" } });
      },
      startPathLists: () => { server.lists += 1; return never(); },
      startPathMerge: never, startPathCombine: never, startPathFit: never,
      openSavedQuestion: async (id: string) => { server.opened.push(id); throw new ContractHttpError("REQUEST_REFUSED" as never, 404, "NOT_FOUND" as never); }
    }
  };
});

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { V4AskPlaceNoted } from "../../apps/ui/components/v4/V4AskPlace.js";
import { announceSessionChange, installSessionChangeReceiver } from "../../apps/ui/components/support/sessionChange.js";
import { endSession } from "../../apps/ui/lib/endSession.js";
import { resetTabKept } from "../../apps/ui/lib/v4/tabKept.js";
import { freshTab } from "../support/v4-tab-kept.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();
const messages = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const Q = "Should I sell my mother's house in the spring?";

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const settle = async (): Promise<void> => { await act(async () => { for (let turn = 0; turn < 20; turn += 1) await new Promise((done) => { setImmediate(done); }); }); };
const askPage = (initialQuestion: string) => <V4AskClient catalog={messages("v4")} homeCatalog={messages("home")} newDebateCatalog={messages("newDebate")}
  billingCatalog={messages("billing")} locale="en" crisisCountryHint={null} initialQuestion={initialQuestion} initialLevel="plain" />;
async function mount(initialQuestion = ""): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(askPage(initialQuestion)));
  await settle();
}
async function leave(): Promise<void> {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
}
const box = (): HTMLTextAreaElement => host!.querySelector<HTMLTextAreaElement>(".a4AskQuestion textarea")!;
async function back(): Promise<void> {
  const moved = new Promise((done) => { window.addEventListener("popstate", done, { once: true }); });
  await act(async () => { window.history.back(); await moved; });
  await settle();
}
/** Everything a person at this computer can read of the page and its tab. */
const everything = (): string => [document.body.innerHTML, ...[...document.querySelectorAll("textarea")].map((one) => one.value),
  JSON.stringify({ ...window.sessionStorage }), JSON.stringify({ ...window.localStorage }), JSON.stringify(window.history.state), window.location.href].join("\n");
/** The same, and what the links on the page and the address say in the way addresses are written. */
const everythingRead = (): string => decodeURIComponent(everything().replaceAll("+", " ").replace(/%(?![0-9A-Fa-f]{2})/gu, "%25"));
async function toStepTwo(): Promise<void> {
  await mount();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), Q);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  await act(async () => { host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!.click(); });
  await settle();
  expect(host!.querySelector(".a4AskReadTitle")).not.toBeNull();
  await act(async () => { [...host!.querySelectorAll("button")].find((one) => one.textContent?.trim() === messages("v4")["v4.read.showPaths"])!.click(); });
  await settle();
  expect(server.lists).toBe(1);
  expect(JSON.stringify({ ...window.sessionStorage })).toContain(Q);
}

beforeEach(() => {
  freshTab();
  server.who = "maria";
  server.lists = 0;
  server.opened = [];
  router.pathname = "/debates";
  window.history.pushState(null, "", "/debates");
});
afterEach(async () => {
  await leave();
  vi.restoreAllMocks();
});

describe("a question that came in the address, from the home page or a link", () => {
  /** The router's own part of an entry, as it writes it: its tree names the page by its address. */
  const routersPart = { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ["", { children: [`__PAGE__?${JSON.stringify({ topic: Q, level: "plain" })}`, {}, `/debates?topic=${encodeURIComponent(Q)}&level=plain`] }] };
  const opens = async (): Promise<void> => {
    window.history.pushState(routersPart, "", `/debates?topic=${encodeURIComponent(Q)}&level=plain`);
    await mount(Q);
    expect(box().value).toBe(Q);
  };
  const place = (): string => decodeURIComponent(`${JSON.stringify(window.history.state)} ${window.location.href}`.replaceAll("+", " "));

  it("signed in: it stays in the box and leaves the address and the entry, and a reload brings it back", async () => {
    await opens();
    expect(place()).not.toContain(Q);
    expect(window.location.search).toBe("?level=plain");
    expect(window.history.state).toMatchObject({ v4ask: { step: "ask" } });
    await leave();
    resetTabKept();
    await mount();
    expect(box().value).toBe(Q);
    expect(server.lists).toBe(0);
  });

  it("the router is told of the new address once its own copy is clean, so that nothing it writes or shows later has the question", async () => {
    const native = History.prototype.replaceState;
    const told: unknown[] = [];
    // The router's own function in place of the browser's: an entry without its mark is an address it is told of, and takes its part from the entry.
    window.history.replaceState = function (this: History, state: Record<string, unknown> | null, unused: string, url?: string | URL | null): void {
      const { __NA, __PRIVATE_NEXTJS_INTERNALS_TREE: tree } = window.history.state as Record<string, unknown>;
      if (state?.__NA !== true) told.push([url, JSON.stringify(tree).includes(Q.slice(0, 20))]);
      native.call(this, { __NA, __PRIVATE_NEXTJS_INTERNALS_TREE: tree, ...state }, unused, url);
    };
    try {
      await opens();
      expect(told).toEqual([["/debates?level=plain", false]]);
      expect(window.history.state).toMatchObject({ __NA: true, v4ask: { step: "ask" } });
      expect(place()).not.toContain(Q);
    } finally {
      Reflect.deleteProperty(window.history, "replaceState");
    }
  });

  it("at step 2, step 1's place behind it has none of it either, and shows it to its person", async () => {
    await opens();
    await act(async () => { host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!.click(); });
    await settle();
    expect([window.location.search, place().includes(Q)]).toEqual(["?step=2&level=plain", false]);
    await back();
    expect([window.location.search, place().includes(Q), box().value]).toEqual(["?level=plain", false, Q]);
  });

  it("a visitor's address keeps it, for the way through the sign-in page", async () => {
    server.who = null;
    await opens();
    expect(new URLSearchParams(window.location.search).get("topic")).toBe(Q);
    expect(window.history.state).toEqual(routersPart);
  });

  it.each([1, 2])("their person signs out in another tab while step %i is on screen: nothing of it is left, for no one and for the next person, by Back too", async (step) => {
    await opens();
    if (step === 2) {
      await act(async () => { host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!.click(); });
      await settle();
    }
    for (const who of [null, "ion"]) {
      server.who = who;
      await act(async () => { announceSessionChange(); });
      await settle();
      expect(everythingRead(), String(who)).not.toContain(Q);
      expect(box().value, String(who)).toBe("");
    }
    if (step === 2) await back();
    expect(everythingRead()).not.toContain(Q);
    expect(box().value).toBe("");
  });

  it("gone before the page had learnt that they were signed in: nothing of it is left either", async () => {
    server.who = null;
    await opens();
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(everythingRead()).not.toContain(Q);
    expect(box().value).toBe("");
  });
});

describe("the question stays its person's own: neither a reload nor Back and Forward costs it, whatever the router writes", () => {
  const FROM_HOME = `/debates?topic=${encodeURIComponent(Q)}`;
  let writes = 0;
  /** As the router's own part of the page: it writes the entry in the same change that shows the page, and keeps nothing the page had there. */
  function RouterWrites({ entry, address, how }: Readonly<{ entry: number; address: string | null; how: "replaceState" | "pushState" }>) {
    useInsertionEffect(() => {
      if (address !== null) History.prototype[how].call(window.history, { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ["", {}] }, "", address);
    }, [entry]);
    return null;
  }
  /** The site with `page` on screen; `written`: the page came from the server, asked for at that address, so the router writes the entry. */
  const shows = async (page: "home" | { asked: string }, written: string | null = null, how: "replaceState" | "pushState" = "replaceState"): Promise<void> => {
    if (root === null) {
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
    }
    router.pathname = page === "home" ? "/" : "/debates";
    if (written !== null) writes += 1;
    await act(async () => root!.render(<><RouterWrites entry={writes} address={written} how={how} />{page === "home" ? <h1>Home</h1> : askPage(page.asked)}<V4AskPlaceNoted /></>));
    await settle();
  };
  const moves = async (by: number): Promise<void> => {
    const moved = new Promise((done) => { window.addEventListener("popstate", done, { once: true }); });
    await act(async () => { window.history.go(by); await moved; });
    await settle();
  };
  const next = async (): Promise<void> => {
    await act(async () => { host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!.click(); });
    await settle();
    expect(host!.querySelector(".a4AskReadTitle")).not.toBeNull();
  };
  const reloads = async (): Promise<void> => {
    await leave();
    resetTabKept();
    await shows({ asked: "" });
  };
  /** From the home page's box, or a link: the home page is the place behind. */
  const arrives = async (address = FROM_HOME): Promise<void> => {
    window.history.pushState({ __NA: true }, "", "/");
    await shows("home");
    window.history.pushState({ __NA: true }, "", address);
    await shows({ asked: Q });
    expect(box().value).toBe(Q);
  };

  it.each([["the home page's box", FROM_HOME, "/debates"], ["a link with a level", `${FROM_HOME}&level=plain`, "/debates?level=plain"]])(
    "from %s: the page without the question comes from the server, and reloads bring the question back", async (_name, address, clean) => {
      await arrives(address);
      expect(`${window.location.pathname}${window.location.search}`).toBe(clean);
      await shows({ asked: "" }, clean);
      expect(box().value).toBe(Q);
      for (let time = 1; time <= 2; time += 1) {
        await reloads();
        expect([box().value, `${window.location.pathname}${window.location.search}`], String(time)).toEqual([Q, clean]);
      }
      expect(everythingRead().includes("topic=")).toBe(false);
    });

  it.each([["the page is still there", null], ["the page comes from the server again", "/debates"]])("Back to the home page and Forward, %s: the question is in the box, also after a reload", async (_name, written) => {
    await arrives();
    await shows({ asked: "" }, "/debates");
    await moves(-1);
    await shows("home");
    await moves(1);
    const writesHere = vi.spyOn(window.history, "replaceState");
    await shows({ asked: "" }, written);
    expect(box().value).toBe(Q);
    // An entry that still has its part is left alone.
    expect(writesHere).toHaveBeenCalledTimes(written === null ? 0 : 1);
    await reloads();
    expect(box().value).toBe(Q);
  });

  it("Back before the server's answer, a reload of the home page, and Forward: the question is in the box", async () => {
    await arrives();
    await moves(-1);
    await leave();
    resetTabKept();
    await shows("home");
    await moves(1);
    await shows({ asked: "" }, "/debates");
    expect(box().value).toBe(Q);
  });

  it("a slow server, and step 2 opened meanwhile: it keeps its address and its place, and a reload has the question", async () => {
    await arrives();
    await next();
    await shows({ asked: "" }, "/debates");
    expect(window.location.search).toBe("?step=2");
    expect(window.history.state).toMatchObject({ v4ask: { step: "read" } });
    expect(host!.querySelector(".a4AskReadTitle")).not.toBeNull();
    await reloads();
    expect(box().value).toBe(Q);
    await moves(-1);
    await reloads();
    expect(box().value).toBe(Q);
  });

  it("a reload at step 2, then Back: step 1's page comes from the server, and a reload has the question", async () => {
    await arrives();
    await shows({ asked: "" }, "/debates");
    await next();
    await reloads();
    await moves(-1);
    await shows({ asked: "" }, "/debates");
    expect(window.history.state).toMatchObject({ v4ask: { step: "ask" } });
    await reloads();
    expect(box().value).toBe(Q);
  });

  it("step 2 opened again before the server's answer to Back: it keeps its address and its place", async () => {
    await arrives();
    await shows({ asked: "" }, "/debates");
    await next();
    await moves(-1);
    await next();
    await shows({ asked: "" }, "/debates");
    expect(window.location.search).toBe("?step=2");
    expect(window.history.state).toMatchObject({ v4ask: { step: "read" } });
  });

  it("the page goes on to another address of its own, by a link: that place is not written over", async () => {
    await arrives();
    await shows({ asked: "" }, "/debates");
    await next();
    await moves(-1);
    await shows({ asked: "" }, "/debates?level=plain", "pushState");
    expect(window.location.search).toBe("?level=plain");
    expect(window.history.state).not.toHaveProperty("v4ask");
  });

  it("another person signs in before Forward: the place is put back and shows them nothing of it", async () => {
    await arrives();
    await shows({ asked: "" }, "/debates");
    await moves(-1);
    await leave();
    resetTabKept();
    server.who = "ion";
    await shows("home");
    await moves(1);
    await shows({ asked: "" }, "/debates");
    expect(box().value).toBe("");
    expect(everythingRead()).not.toContain(Q);
  });

  it("a new question asked for from another page starts empty, whatever place the browser moved to before", async () => {
    await arrives();
    await shows({ asked: "" }, "/debates");
    await moves(-1);
    await shows("home");
    await moves(1);
    await shows({ asked: "" });
    await next();
    await moves(-1);
    window.history.pushState({ __NA: true }, "", "/");
    await shows("home");
    window.history.pushState({ __NA: true }, "", "/debates");
    await shows({ asked: "" }, "/debates");
    expect(box().value).toBe("");
  });
});

describe("the question's words after a sign-out", () => {
  const ways: readonly (readonly [string, () => Promise<unknown>])[] = [
    ["on this page", () => endSession({ logout: async () => undefined as never }, { redirectTo: null })],
    ["in another tab, which this one hears of", async () => { announceSessionChange(); }]
  ];
  for (const [where, signOut] of ways) {
    it(`signed out ${where}: the page starts afresh, and Back shows no words`, async () => {
      await toStepTwo();
      server.who = null;
      await act(async () => { await signOut(); });
      await settle();
      expect(everything()).not.toContain(Q);
      expect(box().value).toBe("");
      expect(window.location.search).toBe("");
      await back();
      expect(everything()).not.toContain(Q);
      expect(box().value).toBe("");
      expect(server.lists).toBe(1);
    });
  }

  it("one tab left open, two people one after another, both signing in and out elsewhere: neither one's question stays on screen", async () => {
    const elsewhere = async (who: string | null): Promise<void> => {
      server.who = who;
      await act(async () => { announceSessionChange(); });
      await settle();
    };
    const type = async (words: string): Promise<void> => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
        box().dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
      expect(box().value).toBe(words);
    };
    await mount();
    // Typed only: no Next, so the tab's storage never had it.
    await type(Q);
    await elsewhere(null);
    expect(everything()).not.toContain(Q);
    await elsewhere("ion");
    const his = "Should I leave my own job in May?";
    await type(his);
    await elsewhere("ion");
    expect(box().value).toBe(his);
    await elsewhere(null);
    expect(everything()).not.toContain(his);
    expect(box().value).toBe("");
  });

  it("words only typed, with no Next: gone too when another person takes the first one's place in one go, or the browser brings the page back after a sign-out", async () => {
    const ways: readonly (readonly [string, string | null, () => void])[] = [
      ["another person at once", "ion", () => { announceSessionChange(); }],
      ["brought back", null, () => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); }]
    ];
    const uninstall = installSessionChangeReceiver();
    for (const [how, who, happens] of ways) {
      freshTab();
      server.who = "maria";
      await mount();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), Q);
        box().dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
      expect(window.sessionStorage, how).toHaveLength(0);
      server.who = who;
      await act(async () => { happens(); });
      await settle();
      expect(everything(), how).not.toContain(Q);
      expect(box().value, how).toBe("");
      await leave();
    }
    uninstall();
  });

  it("signed out while the tab showed nothing of the site: a page opened from its history has no words, for no one and for the next person", async () => {
    await toStepTwo();
    await leave();
    for (const who of [null, "ion"]) {
      resetTabKept();
      server.who = who;
      await mount();
      expect(everything()).not.toContain(Q);
      expect(box().value).toBe("");
      await leave();
    }
    // Nor for the person themselves later: it went as the page loaded for someone else.
    resetTabKept();
    server.who = "maria";
    await mount();
    expect(everything()).not.toContain(Q);
    expect(server.lists).toBe(1);
  });

  it("the same person after a plain reload: the words are back, and no AI is asked", async () => {
    await toStepTwo();
    await leave();
    resetTabKept();
    await mount();
    expect(box().value).toBe(Q);
    expect(server.lists).toBe(1);
  });
});
