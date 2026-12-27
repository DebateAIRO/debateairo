// @vitest-environment jsdom

import { createContractClient } from "@debateai/contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRecoveryFetch, createSameOriginFetch } from "../../apps/ui/lib/contractClient.js";
import * as door from "../../apps/ui/lib/pageAccount.js";
import { hostSignInAgain, throughSignIn } from "../../apps/ui/lib/signInAgain.js";
import { doorLives, type Pressed } from "../support/door-lives.js";

const { accountOfPage, noteSessionAnswer, pageLoaded, pageMustLoadAnew, pageOwnerIsOpen, pageTakenOver, sendAsThisPage, sessionNamed, throughPageDoor } = door;

/*
 * Whose an open page is, and the one door every request of it goes through (apps/ui/lib/pageAccount.ts). The browser below holds one session
 * cookie at a time, each session with a value of its own, and the stand-in server answers "who is signed in" by it.
 */
const ANA = "owner:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MARIA = "owner:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
let cookie: string | null = null;
let accounts: Record<string, string> = {};
/** The server says these sessions are over. */
let over: Set<string>;
let down = false;
let asked = 0;
let sent: string[] = [];

const who = vi.fn(async (): Promise<Response> => {
  asked += 1;
  const held = cookie;
  await Promise.resolve();
  if (down) throw new TypeError("Failed to fetch");
  return held === null || over.has(held) ? Response.json({ error: "SESSION_REQUIRED" }, { status: 401 }) : Response.json({ asker_id: accounts[held] });
});
const ask = async (path = "/v1/runs"): Promise<number | "NETWORK"> => {
  try {
    return (await sendAsThisPage(path, who, async () => { sent.push(`${path} as ${cookie === null ? "nobody" : accounts[cookie]}`); return new Response(null, { status: 204 }); })).status;
  } catch {
    return "NETWORK";
  }
};
const signIn = (account: string, value = `${account}-${Object.keys(accounts).length}`): string => { cookie = value; accounts[value] = account; return value; };
const open = (path = "/debates/1"): void => pageLoaded(() => cookie, path);

beforeEach(() => {
  accounts = {};
  over = new Set();
  down = false;
  asked = 0;
  sent = [];
  cookie = null;
  who.mockClear();
});

describe("a page opened by somebody signed in", () => {
  beforeEach(() => { sessionNamed(signIn(ANA), ANA); open(); sessionNamed(cookie, ANA); });

  it("sends at once and asks nobody while the session is the one it was opened with", async () => {
    expect(await ask()).toBe(204);
    expect(asked).toBe(0);
    expect(accountOfPage()).toBe(ANA);
  });

  it("another account signs in: nothing leaves, and it reads as an ended sign-in", async () => {
    signIn(MARIA);
    for (const path of ["/v1/asks", "/v1/runs", "/v1/support/conversations"]) expect(await ask(path), path).toBe(401);
    expect(sent).toEqual([]);
    // One question to the server is enough for this session.
    expect(asked).toBe(1);
    expect(accountOfPage()).toBe(ANA);
  });

  it("its refusal is the one the API gives to an ended sign-in", async () => {
    signIn(MARIA);
    const answer = await sendAsThisPage("/v1/runs", who, async () => new Response(null));
    expect([answer.status, await answer.json()]).toEqual([401, { error: "SESSION_REQUIRED" }]);
  });

  it("the same account with a new session: asked once, then everything goes", async () => {
    signIn(ANA);
    expect([await ask(), await ask()]).toEqual([204, 204]);
    expect(asked).toBe(1);
    signIn(ANA);
    expect(await ask()).toBe(204);
    expect(asked).toBe(2);
  });

  it("another account, then the page's own again: the page goes on", async () => {
    signIn(MARIA);
    expect(await ask()).toBe(401);
    signIn(ANA);
    expect(await ask()).toBe(204);
    expect(sent).toEqual([`/v1/runs as ${ANA}`]);
  });

  it("many at once ask the server once", async () => {
    signIn(MARIA);
    expect(await Promise.all([ask(), ask(), ask(), ask()])).toEqual([401, 401, 401, 401]);
    expect(asked).toBe(1);
    expect(sent).toEqual([]);
  });

  it("who is signed in cannot be read: the request fails as a lost connection does and nothing leaves; later it is asked again", async () => {
    signIn(MARIA);
    down = true;
    expect(await ask()).toBe("NETWORK");
    down = false;
    expect(await ask()).toBe(401);
    expect(sent).toEqual([]);
  });

  it("another account signs in while the server is being asked about the first: neither answer lets the request go", async () => {
    signIn(ANA);
    who.mockImplementationOnce(async () => { const named = accounts[cookie!]; signIn(MARIA); return Response.json({ asker_id: named }); });
    expect(await ask()).toBe(401);
    expect(sent).toEqual([]);
  });

  it("a session that keeps changing under the question sends nothing", async () => {
    signIn(ANA);
    for (let i = 0; i < 3; i += 1) who.mockImplementationOnce(async () => { signIn(i === 2 ? MARIA : ANA); return Response.json({ asker_id: ANA }); });
    expect(await ask()).toBe(401);
    expect(sent).toEqual([]);
  });

  it("the page's own person gets yet another session while the server is being asked: asked again, and the request goes", async () => {
    signIn(ANA);
    who.mockImplementationOnce(async () => { signIn(ANA); return Response.json({ asker_id: ANA }); });
    expect(await ask()).toBe(204);
    expect(sent).toEqual([`/v1/runs as ${ANA}`]);
  });

  it("a security check before the page knows its person: it learns who that is first, and goes on with the session the check gives", async () => {
    signIn(ANA);
    open();
    expect(accountOfPage()).toBeNull();
    const passes = () => sendAsThisPage("/v1/auth/step-up", who, async () => { sent.push("check"); signIn(ANA); return new Response(null, { status: 204 }); });
    expect((await passes()).status).toBe(204);
    expect(accountOfPage()).toBe(ANA);
    expect(await ask()).toBe(204);
    expect(sent).toEqual(["check", `/v1/runs as ${ANA}`]);
  });

  it("a security check when who is signed in cannot be read: it goes all the same, for the session is the page's own", async () => {
    signIn(ANA);
    open();
    who.mockImplementationOnce(async () => { throw new TypeError("Failed to fetch"); });
    const status = await sendAsThisPage("/v1/auth/passkeys/step-up/complete", who, async () => new Response(null, { status: 204 }));
    expect(status.status).toBe(204);
  });

  it("the server cannot say for a moment (503): a lost connection, not a sign-out", async () => {
    signIn(ANA);
    who.mockImplementationOnce(async () => new Response(null, { status: 503 }));
    expect(await ask()).toBe("NETWORK");
    expect(sent).toEqual([]);
    expect(await ask()).toBe(204);
  });

  it("nobody signed in any more: the request goes to the API, which refuses it", async () => {
    cookie = null;
    expect(await ask()).toBe(204);
    expect(sent).toEqual(["/v1/runs as nobody"]);
  });

  it("the new session is over by the server's word, with its cookie still there: nothing leaves", async () => {
    over.add(signIn(MARIA));
    expect(await ask()).toBe(401);
    expect(sent).toEqual([]);
  });

  it("an answer that arrives after the session changed names nobody", async () => {
    const first = cookie!;
    signIn(MARIA);
    sessionNamed(first, ANA);
    expect(await ask()).toBe(401);
  });

  it("signing in, signing out and asking who is signed in always reach the server; nothing beside them does", async () => {
    signIn(MARIA);
    for (const path of ["/v1/session", "/v1/auth/login", "/v1/auth/login/mfa", "/v1/auth/passkeys/login/options", "/v1/auth/passkeys/login/complete", "/v1/auth/logout"]) {
      expect(await ask(path), path).toBe(204);
    }
    for (const path of ["/v1/sessions", "/v1/auth/logout-all", "/v1/auth/step-up", "/v1/auth/passkeys/register/options", "/v1/auth/account-email", "/v1/auth/loginx"]) {
      expect(await ask(path), path).toBe(401);
    }
  });
});

describe("the session changes again while the server is asked whose the press is", () => {
  const TOKEN = (letter: string): string => letter.repeat(43);
  let answer: () => void;
  /** The next question is held until `answer`; what it says was true when it was asked, or is `said`. */
  const heldQuestion = (said?: () => Response): void => {
    const go = new Promise<void>((done) => { answer = done; });
    who.mockImplementationOnce(async () => {
      const asker = accounts[cookie!];
      await go;
      return said?.() ?? Response.json({ asker_id: asker });
    });
  };
  const rest = (): Promise<void> => new Promise((done) => { setTimeout(done, 5); });
  beforeEach(() => {
    vi.spyOn(document, "cookie", "get").mockImplementation(() => cookie === null ? "" : `__Host-debateai-csrf=${cookie}`);
    sessionNamed(signIn(ANA, TOKEN("a")), ANA);
    open();
    sessionNamed(cookie, ANA);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("the next person pressed on the page she left open, and she signs in again before the answer: it is not sent as hers", async () => {
    signIn(MARIA, TOKEN("m"));
    heldQuestion();
    const pressed = ask();
    await rest();
    signIn(ANA, TOKEN("b"));
    answer();
    expect(await pressed).toBe(403);
    expect(sent).toEqual([]);
    // What she presses herself goes out.
    expect(await ask()).toBe(204);
    expect(sent).toEqual([`/v1/runs as ${ANA}`]);
  });

  it("nor when the server could name nobody for the session it was pressed with", async () => {
    signIn(MARIA, TOKEN("m"));
    heldQuestion(() => Response.json({ error: "SESSION_REQUIRED" }, { status: 401 }));
    const pressed = ask();
    await rest();
    signIn(ANA, TOKEN("b"));
    answer();
    expect(await pressed).toBe(403);
    expect(sent).toEqual([]);
  });

  it("what she pressed is not sent as the next person's", async () => {
    signIn(ANA, TOKEN("b"));
    heldQuestion();
    const pressed = ask();
    await rest();
    signIn(MARIA, TOKEN("m"));
    answer();
    expect(await pressed).toBe(401);
    expect(sent).toEqual([]);
  });

  it("nobody is signed in by the time of the answer: it goes as nobody's, for the server to refuse", async () => {
    signIn(MARIA, TOKEN("m"));
    heldQuestion();
    const pressed = ask();
    await rest();
    cookie = null;
    answer();
    expect(await pressed).toBe(204);
    expect(sent).toEqual(["/v1/runs as nobody"]);
  });

  it("the page's way of asking for the sign-in does not send it once more by itself", async () => {
    const stop = hostSignInAgain({
      client: { readSession: async () => ({ asker_id: accounts[cookie!] }) as never }, onSignInChange: () => () => undefined, later: () => () => undefined, loadAnew: () => undefined
    });
    const client = createContractClient("http://contract.invalid", createSameOriginFetch("/api", (async (address: string) => {
      if (address.endsWith("/v1/session")) return who();
      sent.push(`${address} as ${accounts[cookie!]}`);
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch));
    signIn(MARIA, TOKEN("m"));
    heldQuestion();
    const pressed = throughSignIn(() => client.cancelRun("11111111-1111-4111-8111-111111111111")).then(() => "SENT", (failure: { status?: number }) => failure.status);
    await rest();
    signIn(ANA, TOKEN("b"));
    answer();
    const end = await pressed;
    stop();
    expect(sent).toEqual([]);
    expect(end).toBe(403);
  });

  it("a request the client sends once more with the browser's newer security code: not sent as hers either", async () => {
    // As the API does: a security code that is not the session's own is refused, and nothing is done.
    const done: string[] = [];
    const client = createContractClient("http://contract.invalid", createSameOriginFetch("/api", (async (address: string, init?: RequestInit) => {
      if (address.endsWith("/v1/session")) return who();
      if (new Headers(init?.headers).get("x-csrf-token") !== cookie) return Response.json({ error: "CSRF_VALIDATION_FAILED" }, { status: 403 });
      done.push(`${address} as ${accounts[cookie!]}`);
      return Response.json({ state: "CHECKING", round: 2 }, { status: 202 });
    }) as unknown as typeof fetch), { mode: "cookie" });
    signIn(MARIA, TOKEN("m"));
    heldQuestion();
    const pressed = client.sendDigCheckVersion("11111111-1111-4111-8111-111111111111", { round: 2, texts: [] }).then(() => "SENT", (failure: { status?: number }) => failure.status);
    await rest();
    signIn(ANA, TOKEN("b"));
    answer();
    expect(await pressed).toBe(403);
    expect(done).toEqual([]);
  });

  it.each([
    ["an answer that cannot be read", () => new Response("<html>", { status: 200 })],
    ["a refusal that is not the API's own", () => Response.json({ error: "PROXY" }, { status: 401 })]
  ])("%s first, and she signs in again before the second question is answered: his changed version of a dig is not taken as hers", async (_name, unclear) => {
    const done: string[] = [];
    const client = createContractClient("http://contract.invalid", createSameOriginFetch("/api", (async (address: string, init?: RequestInit) => {
      if (address.endsWith("/v1/session")) return who();
      if (new Headers(init?.headers).get("x-csrf-token") !== cookie) return Response.json({ error: "CSRF_VALIDATION_FAILED" }, { status: 403 });
      done.push(`${address} as ${accounts[cookie!]}`);
      return Response.json({ state: "CHECKING", round: 2 }, { status: 202 });
    }) as unknown as typeof fetch), { mode: "cookie" });
    signIn(MARIA, TOKEN("m"));
    who.mockImplementationOnce(async () => unclear());
    heldQuestion();
    const pressed = client.sendDigCheckVersion("11111111-1111-4111-8111-111111111111", { round: 2, texts: [] }).then(() => "SENT", (failure: { status?: number }) => failure.status);
    await rest();
    signIn(ANA, TOKEN("b"));
    answer();
    const end = await pressed;
    expect(done).toEqual([]);
    expect(end).toBe(403);
  });

  it("named as hers by the second answer, and renewed under it: her press goes on", async () => {
    signIn(ANA, TOKEN("b"));
    who.mockImplementationOnce(async () => new Response("<html>", { status: 200 }));
    heldQuestion();
    const pressed = ask();
    await rest();
    signIn(ANA, TOKEN("c"));
    answer();
    expect(await pressed).toBe(204);
    expect(sent).toEqual([`/v1/runs as ${ANA}`]);
  });

  it.each([
    ["at once", 0, 0, 0], ["slowly or not at all", 40_000, 0.28, 0], ["within a second, some naming nobody", 1_000, 0.01, 0.2], ["slowly, some naming nobody", 40_000, 0.05, 0.2]
  ] as const)("in random lives of a browser, answers coming %s: nothing one person pressed leaves under the other's session", async (_name, slowestMs, failing, unclear) => {
    const presses = await doorLives(door, { seed: 31_337, lives: 400, slowestMs, failing, unclear });
    const wrong = presses.filter(({ by, sentAs }) => sentAs !== "NOT_SENT" && sentAs !== null && sentAs !== by);
    expect(wrong).toEqual([]);
    expect(presses.filter(({ sentAs }) => sentAs === "Ana").length).toBeGreaterThan(1_000);
    expect(presses.filter(({ by, sentAs }) => by === "Bogdan" && sentAs === "NOT_SENT").length).toBeGreaterThan(1_000);
    // Refused for good only where the server never named her for the session she pressed with.
    const refusedForGood = (one: Pressed): boolean => one.status === 403 && one.by === "Ana";
    expect(presses.filter((one) => refusedForGood(one) && one.ownSaid)).toEqual([]);
  });
});

describe("the browser's session changes between two looks at it", () => {
  /** Reads the browser's session through `look`, which may answer for a moment that came in between. */
  const openWith = (look: () => string | null): void => pageLoaded(look, "/debates/1");
  /** Once the page has learned that it is Ana's, `change` happens at the next look, once. */
  const openThenChanges = (change: () => void): void => {
    let ready = false;
    openWith(() => { if (ready && accountOfPage() === ANA) { ready = false; change(); } return cookie; });
    expect(accountOfPage()).toBeNull();
    ready = true;
  };

  it("the next person pressed, their session is gone at one look and hers is there at the next: it is not sent as hers", async () => {
    sessionNamed(signIn(ANA), ANA);
    let gone = 0;
    openWith(() => { if (gone > 0) { gone -= 1; return null; } return cookie; });
    sessionNamed(cookie, ANA);
    signIn(MARIA);
    who.mockImplementationOnce(async () => {
      const said = Response.json({ asker_id: MARIA });
      // From here on she is signed in; the two looks that follow the answer still find nobody.
      signIn(ANA);
      gone = 2;
      return said;
    });
    expect(await ask()).toBe(403);
    expect(gone).toBe(0);
    expect(sent).toEqual([]);
  });

  it("her first security check, on a page that has just learned who she is, with her session renewed at that moment: it goes", async () => {
    signIn(ANA);
    openThenChanges(() => { signIn(ANA); });
    expect(await ask("/v1/auth/step-up")).toBe(204);
    expect(Object.keys(accounts)).toHaveLength(2);
    expect(sent).toEqual([`/v1/auth/step-up as ${ANA}`]);
  });

  it("the same check, and the next person signs in at that moment: it is not sent as theirs", async () => {
    signIn(ANA);
    openThenChanges(() => { signIn(MARIA); });
    expect(await ask("/v1/auth/step-up")).not.toBe(204);
    expect(sent).toEqual([]);
  });
});

describe("a page whose person was never named", () => {
  it("goes on with its own session, and learns the person when the server says", async () => {
    signIn(ANA);
    open();
    expect(pageOwnerIsOpen()).toBe(true);
    expect(await ask()).toBe(204);
    sessionNamed(cookie, ANA);
    expect([accountOfPage(), pageOwnerIsOpen()]).toEqual([ANA, false]);
  });

  it("an answer that names the next person, asked for while the first was still here, does not make the page theirs", async () => {
    const first = signIn(ANA);
    open();
    signIn(MARIA);
    await noteSessionAnswer(first, Response.json({ asker_id: MARIA }));
    expect(accountOfPage()).toBeNull();
    expect(await ask()).toBe(401);
  });

  it("another session: nothing leaves whoever it is, for nothing can tell the two apart", async () => {
    signIn(ANA);
    open();
    const next = signIn(MARIA);
    expect(await ask()).toBe(401);
    sessionNamed(next, MARIA);
    expect(accountOfPage()).toBeNull();
    expect(await ask()).toBe(401);
    expect(sent).toEqual([]);
  });

  it("the person read that somebody is signed in and goes on: the page is theirs from then on", async () => {
    signIn(ANA);
    open();
    const next = signIn(MARIA);
    pageTakenOver("not the cookie held", MARIA);
    expect(await ask()).toBe(401);
    pageTakenOver(next, MARIA);
    expect([await ask(), accountOfPage()]).toEqual([204, MARIA]);
  });

  it("a page whose person is known is never taken over", async () => {
    sessionNamed(signIn(ANA), ANA);
    open();
    sessionNamed(cookie, ANA);
    pageTakenOver(signIn(MARIA), MARIA);
    expect([await ask(), accountOfPage()]).toEqual([401, ANA]);
  });
});

describe("a page opened with nobody signed in", () => {
  it("belongs to the person who then signs in, and to nobody else after", async () => {
    open();
    expect(await ask()).toBe(204);
    sessionNamed(signIn(ANA), ANA);
    expect([await ask(), accountOfPage()]).toEqual([204, ANA]);
    signIn(MARIA);
    expect(await ask()).toBe(401);
  });

  it("the first request after the sign-in ties it, though nobody has said yet who that is", async () => {
    open();
    signIn(ANA);
    expect(await ask()).toBe(204);
    signIn(MARIA);
    expect(await ask()).toBe(401);
  });

  it("so does a page opened with a session that was over already", async () => {
    over.add(signIn(ANA));
    open();
    sessionNamed(cookie, null);
    signIn(MARIA);
    expect(await ask()).toBe(204);
  });
});

describe("the pages where one signs in are nobody's", () => {
  it.each(["/login", "/sign-up", "/social/complete", "/reset-password", "/recover/help", "/recover-authenticator", "/verify-email"])("%s sends whoever is signed in", async (path) => {
    signIn(ANA);
    open(path);
    sessionNamed(cookie, ANA);
    signIn(MARIA);
    expect(await ask()).toBe(204);
  });

  it("also when the server never said who that was", async () => {
    signIn(ANA);
    open("/login");
    signIn(MARIA);
    expect([await ask(), asked]).toEqual([204, 0]);
  });

  it("a page whose name only begins alike is somebody's", async () => {
    signIn(ANA);
    open("/recovery-codes");
    signIn(MARIA);
    expect(await ask()).toBe(401);
  });
});

describe("moving to another page without a full load", () => {
  const read = async (): Promise<string> => { if (down) throw new TypeError("x"); return accounts[cookie!]!; };
  beforeEach(() => { signIn(ANA); open(); sessionNamed(cookie, ANA); });

  it("the same person: the page stays loaded", async () => {
    expect(await pageMustLoadAnew("/settings", read)).toBe(false);
    signIn(ANA);
    expect(await pageMustLoadAnew("/debates", read)).toBe(false);
  });
  it("another person: it is loaded anew, whether or not the server was asked before", async () => {
    signIn(MARIA);
    expect(await pageMustLoadAnew("/settings", read)).toBe(true);
    expect(await pageMustLoadAnew("/debates", read)).toBe(true);
  });
  it("not known who: it stays, and still sends nothing", async () => {
    signIn(MARIA);
    down = true;
    expect(await pageMustLoadAnew("/settings", read)).toBe(false);
    down = false;
    expect(await ask()).toBe(401);
  });
  it("to a page where one signs in: loaded anew, so nothing of the person's stays in it", async () => {
    expect(await pageMustLoadAnew("/login", read)).toBe(true);
  });
  it("from a page where one signs in, by whoever did: it is theirs", async () => {
    open("/login");
    signIn(MARIA);
    expect(await pageMustLoadAnew("/", read)).toBe(false);
    expect(await ask()).toBe(204);
    signIn(ANA);
    expect(await ask()).toBe(401);
  });
});

describe("the three ways a page's part can send go through it", () => {
  const net = vi.fn(async (address: string | URL | Request) => {
    if (String(address) === "/api/v1/session") return who();
    sent.push(String(address));
    return new Response("{}", { status: 200 });
  });
  beforeEach(() => { net.mockClear(); signIn(ANA); open(); sessionNamed(cookie, ANA); });

  it.each([
    ["the client's", () => createSameOriginFetch("/api", net as typeof fetch)("http://contract.invalid/v1/runs", { method: "POST" })],
    ["a part's own", () => throughPageDoor(net as typeof fetch)("/api/v1/support/availability?x=/v1/session")],
    ["the recovery pages'", () => createRecoveryFetch("/api", net as typeof fetch)("/api/v1/auth/password-reset/session")]
  ] as const)("%s: sent for the page's own account, refused here for another", async (_name, send) => {
    expect((await send()).status).toBe(200);
    expect(sent).toHaveLength(1);
    signIn(MARIA);
    expect((await send()).status).toBe(401);
    expect(sent).toHaveLength(1);
  });

  it("every request the client can make: sent for the page's own account, and for another only what signs a person in or out", async () => {
    // Each member is called with made-up arguments, in a few shapes, until one is sent; the server's answers do not matter here.
    const id = "11111111-1111-4111-8111-111111111111";
    const shapes: readonly unknown[][] = [[], [id], [id, id], [id, id, id], [id, {}], [{}], [{}, id], [id, id, {}], ["cookie"], [id, "cookie"], [5, 0], [id, "quick", {}], [id, 1, {}]];
    const reach = async (): Promise<Map<string, string>> => {
      const reached = new Map<string, string>();
      const client = createContractClient("http://contract.invalid", createSameOriginFetch("/api", net as typeof fetch)) as unknown as Record<string, (...given: unknown[]) => Promise<unknown>>;
      for (const name of Object.keys(client)) {
        if (typeof client[name] !== "function") continue;
        for (const shape of shapes) {
          sent = [];
          try { await client[name](...shape); } catch { /* an answer it cannot read, or arguments it refuses */ }
          if (sent.length > 0) { reached.set(name, sent[0]!); break; }
        }
      }
      return reached;
    };
    const own = await reach();
    signIn(MARIA);
    const others = await reach();
    expect(own.size).toBeGreaterThan(120);
    expect([...others.values()].map((address) => address.replace(/^\/api/u, "")).sort()).toMatchInlineSnapshot(`
      [
        "/v1/auth/login",
        "/v1/auth/login",
        "/v1/auth/login/email-code/complete",
        "/v1/auth/login/email-code/send",
        "/v1/auth/logout",
        "/v1/auth/passkeys/login/complete",
        "/v1/auth/passkeys/login/options",
      ]
    `);
  });
});

describe("a page whose person the server could not name before their session was over", () => {
  // The site's own client reads the browser's readable cookie, so this browser shows its session there too.
  beforeEach(() => { vi.spyOn(document, "cookie", "get").mockImplementation(() => cookie === null ? "" : `__Host-debateai-csrf=${cookie}`); });
  afterEach(() => { vi.restoreAllMocks(); });
  const client = (): typeof fetch => createSameOriginFetch("/api", (async (address: string) => {
    if (address.endsWith("/v1/session")) return who();
    sent.push(`${address} as ${cookie === null ? "nobody" : accounts[cookie]}`);
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch);
  const readsWho = (from: typeof fetch) => from("http://localhost/v1/session").then((said) => said.status, () => "NETWORK");
  const press = (from: typeof fetch) => from("http://localhost/v1/runs", { method: "POST" }).then((said) => said.status);

  it.each([
    ["a server that could not say (503)", () => who.mockImplementationOnce(async () => new Response(null, { status: 503 })), 503],
    ["an answer cut short", () => who.mockImplementationOnce(async () => new Response("{", { status: 200 })), 200],
    ["a lost answer", () => who.mockImplementationOnce(async () => { throw new TypeError("Failed to fetch"); }), "NETWORK"]
  ] as const)("%s, then the session over: the next person's requests do not leave from it", async (_name, fails, first) => {
    const own = signIn(ANA, "a".repeat(43));
    open();
    const from = client();
    fails();
    expect(await readsWho(from)).toBe(first);
    over.add(own);
    expect(await readsWho(from)).toBe(401);
    signIn(MARIA, "m".repeat(43));
    expect(await press(from)).toBe(401);
    expect(sent).toEqual([]);
    expect(accountOfPage()).toBeNull();
  });

  it("a visitor whose old session was over from the first answer: the page is theirs who signs in next", async () => {
    over.add(signIn(ANA, "a".repeat(43)));
    open();
    const from = client();
    expect(await readsWho(from)).toBe(401);
    signIn(MARIA, "m".repeat(43));
    expect(await press(from)).toBe(204);
  });
});
