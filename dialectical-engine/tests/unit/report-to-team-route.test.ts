/**
 * A report the automatic check stopped, sent straight to the team, on the wire (apps/api/src/index.ts; migration 0304): what is left of the day's
 * three, the press with the person's own words, and what a signed-out person, a debate that is not public and a broken body get. All made up.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const IDENTITY = testHttpIdentity("report-to-team-route");
const OWNER = IDENTITY.authenticated.ownerRef;
const REF = "11111111-1111-4111-8111-111111110304";
const RUN = "22222222-2222-4222-8222-222222220304";
const REQUEST = "33333333-3333-4333-8333-333333330304";
const READ = "44444444-4444-4444-8444-444444440304";
const WORDS = { where: "The second argument, about costs", claim: "The 40% figure is not in the source it cites." };
const BODY = { ...WORDS, good_faith: true, request_id: REQUEST, read_report: READ };

function harness(input: Readonly<{ isPublic?: boolean; answer?: Readonly<{ state: string; left: number }>; without?: boolean }> = {}) {
  const calls: unknown[] = [];
  const api = buildApi({ application: {} as unknown as AskApplication, sessions: testSessionApplication([IDENTITY]), allowedOrigin: TEST_APP_ORIGIN,
    publicFlags: {
      repository: {
        readTarget: async () => (input.isPublic === false ? null : RUN),
        open: async () => { calls.push("open"); return "LIMITED"; },
        ...(input.without === true ? {} : {
          readToTeam: async (ownerRef: string, ref: string) => { calls.push(["read", ownerRef === OWNER, ref]); return input.isPublic === false ? null : { left: 2, a_day: 3, read_report: READ }; },
          sendToTeam: async ({ flagId, ...sent }: Record<string, unknown>) => { calls.push(["send", typeof flagId, sent]); return input.answer ?? (input.isPublic === false ? { state: "NOT_PUBLIC", left: 3 } : { state: "SENT", left: 1 }); } })
      },
      settlement: { settle: async () => { throw new Error("no check runs"); } }, judge: () => { throw new Error("no AI is asked"); },
      seal: async (ref: string, run: string, value: unknown) => ({ sealed: [ref, run, value] }),
      readPublicDebate: async () => { throw new Error("the page is not read"); }, limits: { personHour: 1, debateDay: 1, siteDay: 1 }
    } } as never);
  const url = (ref = REF) => `/v1/public/debates/${ref}/flag/team`;
  return { api, calls, read: (ref?: string) => api.inject({ method: "GET", url: url(ref), headers: testSessionHeaders(IDENTITY) }),
    send: (payload: object = BODY, ref?: string) => api.inject({ method: "POST", url: url(ref), headers: { ...testSessionHeaders(IDENTITY, true), "content-type": "application/json" }, payload }), url };
}

describe("a stopped report, straight to the team", () => {
  it("the read says what is left today and whether the automatic check read it", async () => {
    const h = harness();
    const response = await h.read();
    expect([response.statusCode, response.json(), response.headers["cache-control"]]).toEqual([200, { left: 2, a_day: 3, read_report: READ }, "no-store"]);
    expect(h.calls).toEqual([["read", true, REF]]);
    await h.api.close();
  });

  it("the press seals the person's own words under the debate and sends them with the press's id; no AI is asked and no limit of the check is used", async () => {
    const h = harness();
    const response = await h.send();
    expect([response.statusCode, response.json()]).toEqual([200, { state: "SENT", left: 1 }]);
    expect(h.calls).toEqual([["send", "string", { ownerRef: OWNER, publicationRef: REF, requestId: REQUEST, readReport: READ, content: { sealed: [REF, RUN, WORDS] } }]]);
    await h.api.close();
  });

  it("none left is an answer, not an error", async () => {
    const h = harness({ answer: { state: "NONE_LEFT", left: 0 } });
    const response = await h.send();
    expect([response.statusCode, response.json()]).toEqual([200, { state: "NONE_LEFT", left: 0 }]);
    await h.api.close();
  });

  it("a debate that is not public, one that stopped being public under the press and an id that is none answer the one 404", async () => {
    const answers = [];
    for (const [h, ref] of [[harness({ isPublic: false }), REF], [harness({ answer: { state: "NOT_PUBLIC", left: 3 } }), REF], [harness(), "not-an-id"]] as const) {
      const response = await h.send(BODY, ref);
      answers.push([response.statusCode, response.json().error]);
      await h.api.close();
    }
    expect(answers).toEqual(Array(3).fill([404, "DEBATE_NOT_FOUND"]));
  });

  it("a debate that is not public reads as the one 404 too, so the page says only what is true of every stop", async () => {
    const h = harness({ isPublic: false });
    const response = await h.read();
    expect([response.statusCode, response.json().error]).toEqual([404, "DEBATE_NOT_FOUND"]);
    await h.api.close();
  });

  it("a press the database took before the debate went is still sent: the database is asked with no words", async () => {
    const h = harness({ isPublic: false, answer: { state: "SENT", left: 2 } });
    const response = await h.send();
    expect([response.statusCode, response.json()]).toEqual([200, { state: "SENT", left: 2 }]);
    expect(h.calls).toEqual([["send", "string", { ownerRef: OWNER, publicationRef: REF, requestId: REQUEST, readReport: READ, content: null }]]);
    await h.api.close();
  });

  it("without the good-faith statement, the press's id or enough words nothing is sent", async () => {
    const h = harness();
    for (const change of [{ good_faith: false }, { request_id: "once" }, { request_id: undefined }, { read_report: undefined }, { read_report: "one" }, { claim: "short" }, { where: " " }, { extra: 1 }]) {
      expect((await h.send({ ...BODY, ...change })).statusCode, JSON.stringify(change)).toBe(400);
    }
    expect(h.calls).toEqual([]);
    await h.api.close();
  });

  it("signed out, both are refused", async () => {
    const h = harness();
    expect((await h.api.inject({ method: "GET", url: h.url() })).statusCode).toBe(401);
    expect([401, 403]).toContain((await h.api.inject({ method: "POST", url: h.url(), headers: { origin: TEST_APP_ORIGIN }, payload: BODY })).statusCode);
    expect(h.calls).toEqual([]);
    await h.api.close();
  });

  it("the day's three is the database's number: the count and what the page is told are the same, and the contract holds none", () => {
    const sql = readFileSync("migrations/0304_report_to_team.sql", "utf8");
    expect([...sql.matchAll(/GREATEST\(0, (\d+) - |'a_day', (\d+),/gu)].map((match) => Number(match[1] ?? match[2]))).toEqual([3, 3]);
  });
});
