import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApi, CSRF_COOKIE_NAME, SESSION_COOKIE_NAME, type AskApplication } from "@debateai/api";
import { ContractHttpError, createContractClient, type ContractClient } from "@debateai/contract";
import { TEST_APP_ORIGIN, testHttpIdentity } from "../support/httpSession.js";

/*
 * A security code (the readable session cookie, sent back as a header) that went out of date between the page reading it and the server
 * checking it. The contract client reads the browser's code again and sends the request once more, only for the requests named below, and
 * only when the code changed. Both ends are the real ones here: the client and the API's own check and routes. What each route does behind
 * that check is counted, so a repeat that could do something twice would be seen.
 */

const RUN = "11111111-1111-4111-8111-111111111111";
const PAGE = "22222222-2222-4222-8222-222222222222";
const GRANT = "g".repeat(43);
const STALE = "a".repeat(43);
const FRESH = "b".repeat(43);

/** What ran behind the API's check, in order. */
const work = vi.hoisted(() => [] as string[]);
vi.mock("../../apps/api/src/dig-check.js", async (original) => ({
  ...await original<object>(),
  sendDigVersion: async () => { work.push("dig-check"); return { kind: "ACCEPTED", body: { state: "CHECKING", round: 2 } }; }
}));
vi.mock("../../apps/api/src/private-copy.js", async (original) => ({
  ...await original<object>(),
  privateCopyDelete: async () => { work.push("private-copy"); return { state: "DELETED", dig_count: 1 }; }
}));

type Sent = Readonly<{ method: string; path: string; code: string | null }>;

/**
 * A browser with a session on the real API. `held`: the readable cookie as page scripts read it; `server`: the code the session has now.
 * `onSend` runs once the page has read its code and before the request reaches the server, which is where another tab's change lands.
 */
function browser(onSend: (state: { held: string | null; server: string; ended?: boolean }, count: number) => void, origin: string = TEST_APP_ORIGIN) {
  const identity = testHttpIdentity("csrf-renewal");
  const state: { held: string | null; server: string; ended?: boolean } = { held: STALE, server: STALE };
  const sent: Sent[] = [];
  /** How often the client asked who is signed in: a read, apart from the requests counted in `sent`. */
  const looks = { count: 0 };
  const done = (name: string, value: unknown) => async () => { work.push(name); return value; };
  const until = new Date(Date.now() + 300_000);
  const grant = { grantToken: GRANT, grantExpiresAt: until };
  const authorization = { action: "PUBLISH" as const, target_run_id: RUN };
  const stepped = { status: "step_up_complete", csrf_token: FRESH, step_up_grant: { ...authorization, token: GRANT, expires_at: until.toISOString() } };
  const api = buildApi({
    allowedOrigin: TEST_APP_ORIGIN,
    application: {
      withContentLease: async (_run: string, use: () => Promise<unknown>) => use(),
      readRunAnswer: async () => null, readRun: async () => null
    } as unknown as AskApplication,
    sessions: {
      authenticate: async (token: string) => (token === identity.rawSessionToken ? identity.authenticated : null),
      verifyCsrf: (_session: unknown, code: string) => code === state.server,
      logout: done("logout", true),
      stepUp: done("step-up", { sessionToken: identity.rawSessionToken, csrfToken: FRESH, ...grant }),
      sendEmailConfirmCode: done("email-send", { expiresAt: until, resendAfter: null }),
      completeEmailConfirmCode: done("email-complete", { authorization, ...grant })
    } as never,
    consumerSecurity: {
      beginPasskeyStepUp: done("passkey-options", { challenge_handle: "h".repeat(43), options: { challenge: "c".repeat(43), rpId: "app.debateai.test", timeout: 60000,
        userVerification: "required", allowCredentials: [] } }),
      completePasskeyStepUp: done("passkey-complete", { sessionToken: identity.rawSessionToken, csrfToken: FRESH, response: stepped })
    } as never,
    publications: {
      preflightGrant: done("publish-preflight", false), auditPreflightDenial: async () => true,
      cancelPublishWait: done("cancel-wait", { state: "CANCELLED" })
    } as never,
    accountErasure: { deletePrivateDebate: done("delete", "CLEANED") } as never,
    digCheck: { pool: {} as never },
    privateCopy: { offered: true, pool: {} as never, digOfRun: async () => null, copies: {} } as never
  });
  const client = createContractClient(TEST_APP_ORIGIN, (async (url: URL, init: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    if (url.pathname === "/v1/session") {
      looks.count += 1;
      return Response.json(state.ended === true ? { error: "SESSION_REQUIRED" } : {}, { status: state.ended === true ? 401 : 200 });
    }
    sent.push({ method: init.method ?? "GET", path: url.pathname, code: headers["x-csrf-token"] ?? null });
    onSend(state, sent.length);
    const answer = await api.inject({
      method: (init.method ?? "GET") as "POST", url: url.pathname + url.search,
      headers: { ...headers, origin, "user-agent": "csrf-renewal-test",
        cookie: `${SESSION_COOKIE_NAME}=${identity.rawSessionToken}${state.held === null ? "" : `; ${CSRF_COOKIE_NAME}=${state.held}`}` },
      ...(init.body === undefined || init.body === null ? {} : { payload: String(init.body) })
    });
    return new Response(answer.body, { status: answer.statusCode, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch, { mode: "cookie", csrfToken: () => state.held });
  return { client, sent, looks, close: () => api.close() };
}

/** Another tab confirmed something: the session's code, and the browser's cookie with it, changed while the first send was on its way. */
const renewedMeanwhile = (state: { held: string | null; server: string }, count: number): void => {
  if (count === 1) { state.held = FRESH; state.server = FRESH; }
};
/** The sign-in ended while the request was on its way: the code is of no more use, and the server says so when it is asked. */
const endedMeanwhile = (state: { held: string | null; server: string; ended?: boolean }): void => { state.server = FRESH; state.ended = true; };

/** Every request allowed to renew its code, and what one of it does behind the check. */
const ALLOWED: ReadonlyArray<Readonly<{ name: string; send: (client: ContractClient) => Promise<unknown>; once: readonly string[] }>> = [
  { name: "publish", send: (client) => client.publishRun(RUN, GRANT), once: ["publish-preflight"] },
  { name: "delete a debate", send: (client) => client.deletePrivateDebate(RUN, GRANT), once: ["delete"] },
  { name: "delete a private copy", send: (client) => client.deletePrivateCopy(PAGE, GRANT), once: ["private-copy"] },
  { name: "a dig's words", send: (client) => client.sendDigCheckVersion(RUN, { round: 2, texts: [], remove: [] }), once: ["dig-check"] },
  { name: "the password and code", send: (client) => client.stepUp("a password", "123456", { action: "PUBLISH", target_run_id: RUN }), once: ["step-up"] },
  { name: "the emailed code's sending", send: (client) => client.sendEmailConfirmCode({ action: "PUBLISH", target_run_id: RUN }), once: ["email-send"] },
  { name: "the emailed code", send: (client) => client.completeEmailConfirmCode("123456"), once: ["email-complete"] },
  { name: "the passkey's question", send: (client) => client.beginPasskeyStepUp({ action: "PUBLISH", target_run_id: RUN }), once: ["passkey-options"] },
  { name: "the passkey's answer", send: (client) => client.completePasskeyStepUp({ challenge_handle: "h".repeat(43), credential: {} as never }), once: ["passkey-complete"] }
];

afterEach(() => { work.length = 0; });

describe.each(ALLOWED)("a security code gone out of date: $name", ({ send, once }) => {
  it("is renewed and sent once more, and the work is done once", async () => {
    const page = browser(renewedMeanwhile);
    await send(page.client).catch(() => undefined);
    expect(page.sent.map((one) => one.code)).toEqual([STALE, FRESH]);
    expect(new Set(page.sent.map((one) => `${one.method} ${one.path}`)).size).toBe(1);
    expect(work).toEqual(once);
    expect(page.looks.count).toBe(0);
    await page.close();
  });

  it("with no newer code in the browser it is not sent again: an ended sign-in, and nothing was done", async () => {
    const page = browser(endedMeanwhile);
    const failure = await send(page.client).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ContractHttpError);
    expect(failure).toMatchObject({ code: "SESSION_REQUIRED", status: 403, serverCode: "CSRF_VALIDATION_FAILED" });
    expect(page.sent).toHaveLength(1);
    expect(work).toEqual([]);
    expect(page.looks.count).toBe(1);
    await page.close();
  });

  it("refused while the sign-in stands (the site's own address is set wrongly): the refusal it is, never an ended sign-in", async () => {
    const page = browser(() => undefined, "https://wrong.example");
    const failure = await send(page.client).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "FORBIDDEN", status: 403, serverCode: "CSRF_VALIDATION_FAILED" });
    expect(page.sent).toHaveLength(1);
    expect(work).toEqual([]);
    await page.close();
  });

  it("with the cookie gone it is not sent again either", async () => {
    const page = browser((state) => { state.held = null; });
    await expect(send(page.client)).rejects.toMatchObject({ code: "SESSION_REQUIRED", status: 403 });
    expect(page.sent).toHaveLength(1);
    expect(work).toEqual([]);
    await page.close();
  });

  it("is never sent a third time, however often the code changes", async () => {
    const page = browser((state, count) => { state.held = String(count).repeat(43); state.server = FRESH; });
    await expect(send(page.client)).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(page.sent).toHaveLength(2);
    expect(work).toEqual([]);
    await page.close();
  });
});

describe("the answers after a renewal are the route's own", () => {
  it("a debate is deleted, a version is taken, a copy is deleted, a confirmation is given", async () => {
    for (const [send, answer] of [
      [(client: ContractClient) => client.deletePrivateDebate(RUN, GRANT), { status: "CLEANED" }],
      [(client: ContractClient) => client.sendDigCheckVersion(RUN, { round: 2, texts: [], remove: [] }), { state: "CHECKING", round: 2 }],
      [(client: ContractClient) => client.deletePrivateCopy(PAGE, GRANT), { state: "DELETED", dig_count: 1 }],
      [(client: ContractClient) => client.stepUp("a password", "123456", { action: "PUBLISH", target_run_id: RUN }), { status: "step_up_complete" }]
    ] as const) {
      const page = browser(renewedMeanwhile);
      expect(await send(page.client)).toMatchObject(answer);
      await page.close();
    }
  });
});

describe("no other request is ever sent twice", () => {
  it("another action of the page keeps the refusal as it is", async () => {
    const page = browser(renewedMeanwhile);
    await expect(page.client.cancelPublishWait(RUN)).rejects.toMatchObject({ status: 403, serverCode: "CSRF_VALIDATION_FAILED" });
    expect(page.sent).toHaveLength(1);
    expect(work).toEqual([]);
    await page.close();
  });

  it("every method of the client but the named ones sends once on a refused code", async () => {
    const twice = new Set<string>();
    let code = 0;
    const requests: string[] = [];
    const client = createContractClient(TEST_APP_ORIGIN, (async (url: URL, init: RequestInit) => {
      requests.push(`${init.method ?? "GET"} ${url.pathname}`);
      return Response.json({ error: "CSRF_VALIDATION_FAILED" }, { status: 403 });
    }) as unknown as typeof fetch, { mode: "cookie", csrfToken: () => String(code += 1).padStart(43, "x") });
    const inputs: readonly unknown[][] = [[], [RUN, GRANT, RUN], [{ action: "PUBLISH", target_run_id: RUN }], [{}, {}, {}], [RUN, {}, {}],
      [RUN, { round: 2, texts: [], remove: [] }], ["123456"], [PAGE, RUN], ["google", { action: "PUBLISH", target_run_id: RUN }]];
    for (const [name, method] of Object.entries(client)) {
      if (typeof method !== "function") continue;
      for (const input of inputs) {
        requests.length = 0;
        try { await (method as (...given: unknown[]) => unknown)(...input); } catch { /* refused, or the input is not this method's */ }
        // After its last refusal a named request also asks who is signed in: a read of another address, not a repeat.
        if (requests.filter((one) => one === requests[0]).length > 1) twice.add(name);
        if (new Set(requests).size > 1) expect([...new Set(requests)][1]).toBe("GET /v1/session");
      }
    }
    expect([...twice].sort()).toEqual(["beginPasskeyStepUp", "completeEmailConfirmCode", "completePasskeyStepUp", "deletePrivateCopy", "deletePrivateDebate",
      "publishRun", "sendDigCheckVersion", "sendEmailConfirmCode", "stepUp"]);
  });

  it("who is signed in could not be asked: not said to have ended", async () => {
    const client = createContractClient(TEST_APP_ORIGIN, (async (url: URL) => {
      if (url.pathname === "/v1/session") throw new Error("no connection");
      return Response.json({ error: "CSRF_VALIDATION_FAILED" }, { status: 403 });
    }) as unknown as typeof fetch, { mode: "cookie", csrfToken: () => STALE });
    await expect(client.deletePrivateDebate(RUN, GRANT)).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  });

  it("a refusal of another kind is not a refused code, whatever the browser holds by then", async () => {
    let sends = 0;
    const client = createContractClient(TEST_APP_ORIGIN, (async () => { sends += 1; return Response.json({ error: "OPERATOR_REQUIRED" }, { status: 403 }); }) as unknown as typeof fetch,
      { mode: "cookie", csrfToken: () => String(sends).repeat(43) });
    await expect(client.deletePrivateDebate(RUN, GRANT)).rejects.toMatchObject({ status: 403, serverCode: "OPERATOR_REQUIRED" });
    expect(sends).toBe(1);
  });
});
