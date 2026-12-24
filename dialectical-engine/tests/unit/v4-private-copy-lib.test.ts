import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ContractHttpError, createContractClient, PRIVATE_COPY_START_REFUSALS, type PrivateCopyDigState } from "@debateai/contract";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import {
  copyDigHomes, copyDigParent, deletePrivateCopy, digIsAt, digShowsAt, keptPrivate, privateCopyEndReasonKey, privateCopyHref, privateCopyRefusalKey,
  readPrivateCopyList, readPrivateCopyOffer, readPrivateCopyPage, retryPrivateCopyDig, runOfDigRefIn, calendarDay } from "../../apps/ui/lib/v4/privateCopy.js";
import { PRIVATE_COPY_SETTING, privateCopyOnInWebsite } from "../../apps/ui/lib/v4/privateCopySwitch.js";
import { PUBLIC_POINT_PATH_REF, PUBLIC_REF as SEED_REF, PUBLIC_UPDATE_REF, seedOpenPointPage, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { PublicDebateSchema } from "../../packages/contract/src/index.js";

/*
 * The private copy's page rules (apps/ui/lib/v4/privateCopy.ts) and the typed client's five routes: a dig inside the copy is sent as private
 * (a dig of the person's private dig under a place it found, else the page's dig with keep_private), never as a public dig; a dig's state
 * shows where it was dug; each Start refusal names its own sentence; the offer is "no" on a 404 or any failure; the Delete's and Try again's
 * refusals come back as data.
 */

const REF = "f1000000-0000-4000-8000-000000000001";
const RUN = "f6100000-0000-4000-8000-000000000001";
const DIG_REF = "f6200000-0000-4000-8000-000000000001";
const C = v4 as Record<string, string>;
const clientAnswering = (status: number, body: unknown) => {
  const calls: Array<{ url: string; method: string; body: string | null }> = [];
  const client = createContractClient("https://api.debateai.test", (async (url: URL, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : null });
    return Response.json(body, { status });
  }) as unknown as typeof fetch, { mode: "cookie", csrfToken: () => "c".repeat(43) });
  return { client, calls };
};

describe("what a dig inside the copy sends", () => {
  const page = { public_ref: REF, places: ["path:p-night"], mode: "quick" as const };
  it("under a place the person's private dig found: a dig of that dig's own debate, at the same places and picks", () => {
    const picks = [{ kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:p-night", text: "Mine." }];
    expect(copyDigParent({ ...page, dig_ref: DIG_REF, picks }, (ref) => (ref === DIG_REF ? RUN : null)))
      .toEqual({ parent_run_id: RUN, places: ["path:p-night"], mode: "quick", picks });
  });
  it("on any other place, and a dig reference the page cannot tell: the page's dig asked to be kept private", () => {
    expect(copyDigParent(page, () => RUN)).toEqual({ ...page, keep_private: true });
    expect(copyDigParent({ ...page, dig_ref: DIG_REF }, () => null)).toEqual({ ...page, dig_ref: DIG_REF, keep_private: true });
    expect(keptPrivate(page)).toEqual({ ...page, keep_private: true });
  });
  it("reads the run behind a dig reference from the person's page of the copy, whatever the letter case", () => {
    const runOf = runOfDigRefIn({ page_state: "OPEN", copy: null, strays: [], waiting: false, delete_target: null,
      digs: [{ run_ref: RUN, state: "WRITTEN", can_retry: false, dig_ref: DIG_REF }, { run_ref: "f6100000-0000-4000-8000-000000000002", state: "RUNNING", can_retry: false }] });
    expect(runOf(DIG_REF.toUpperCase())).toBe(RUN);
    expect(runOf("f6200000-0000-4000-8000-0000000000ff")).toBeNull();
  });
});

describe("where a dig's state shows", () => {
  const dig = (extra: Partial<PrivateCopyDigState>): PrivateCopyDigState => ({ run_ref: RUN, state: "RUNNING", can_retry: false, ...extra });
  it("at the path it was dug on, under the same dig; a card's dig at the card; never at a point; nowhere when its place is not known", () => {
    expect(digIsAt(dig({ position_ref: "p-a", under_ref: null }), { ref: "p-a", digRef: null })).toBe(true);
    expect(digIsAt(dig({ position_ref: "p-a", under_ref: null }), { ref: "p-a", digRef: DIG_REF })).toBe(false);
    expect(digIsAt(dig({ position_ref: "p-x", under_ref: DIG_REF }), { ref: "p-x", digRef: DIG_REF })).toBe(true);
    expect(digIsAt(dig({ position_ref: "added:w", under_ref: null }), { ref: "w", digRef: null, card: { place: "w" } })).toBe(true);
    expect(digIsAt(dig({ position_ref: "p-a", under_ref: null }), { ref: "p:1", digRef: null, point: {} })).toBe(false);
    expect(digIsAt(dig({ position_ref: "p-a" }), { ref: "p-a", digRef: null })).toBe(false);
    expect(digIsAt(dig({}), { ref: "p-a", digRef: null })).toBe(false);
  });
});

describe("Start's refusals of keeping a dig private", () => {
  it("each code names its own sentence in the catalogue; anything else names none", () => {
    for (const code of PRIVATE_COPY_START_REFUSALS) {
      const key = privateCopyRefusalKey(new ContractHttpError("SERVER_FAILURE", 409, "x", code))!;
      expect(C[key], code).toMatch(/\.$/u);
    }
    expect(new Set(PRIVATE_COPY_START_REFUSALS.map((code) => privateCopyRefusalKey(new ContractHttpError("SERVER_FAILURE", 409, "x", code)))).size).toBe(7);
    expect(privateCopyRefusalKey(new ContractHttpError("SERVER_FAILURE", 409, "x", "DIG_TOO_DEEP"))).toBeNull();
    expect(privateCopyRefusalKey(new Error("x"))).toBeNull();
  });
});

describe("the typed client's private copy routes, through the page's readers", () => {
  it("the offer: answered with the server's word; a 404 (the API does not offer it) or a failure is absent", async () => {
    expect(await readPrivateCopyOffer(clientAnswering(200, { offered: true }).client)).toEqual({ kind: "ANSWERED", offered: true });
    expect(await readPrivateCopyOffer(clientAnswering(200, { offered: false }).client)).toEqual({ kind: "ANSWERED", offered: false });
    expect(await readPrivateCopyOffer(clientAnswering(404, { error: "NOT_FOUND", message: "NOT_FOUND" }).client)).toEqual({ kind: "ABSENT" });
    expect(await readPrivateCopyOffer({ readPrivateCopyOffer: () => { throw new Error("x"); } })).toEqual({ kind: "ABSENT" });
    expect(clientAnswering(200, {}).calls).toEqual([]);
  });
  it("the person's page: 404 is nothing, 401 signed out, anything else failed", async () => {
    expect((await readPrivateCopyPage(REF, clientAnswering(404, { error: "NOT_FOUND" }).client)).kind).toBe("NONE");
    expect((await readPrivateCopyPage(REF, clientAnswering(401, { error: "SESSION_REQUIRED" }).client)).kind).toBe("SIGNED_OUT");
    expect((await readPrivateCopyPage(REF, clientAnswering(503, { error: "X" }).client)).kind).toBe("FAILED");
    const { client, calls } = clientAnswering(200, { page_state: "OPEN", copy: null, digs: [], strays: [], waiting: false, delete_target: null });
    expect((await readPrivateCopyPage(REF, client)).kind).toBe("READ");
    expect(calls[0]!.url).toBe(`https://api.debateai.test/v1/account/private-copies/${REF}`);
  });
  it("the Delete: its 404 and 409 answers come back as data; the grant goes in the body", async () => {
    for (const [status, state] of [[200, "DELETED"], [202, "DELETING"], [409, "WAIT_RUNNING"], [409, "NOT_CONFIRMED"], [404, "NOT_FOUND"]] as const) {
      const { client, calls } = clientAnswering(status, { state, dig_count: 0 });
      expect(await deletePrivateCopy(REF, "g".repeat(43), client)).toBe(state);
      expect(calls[0]).toMatchObject({ method: "DELETE", body: JSON.stringify({ step_up_grant: "g".repeat(43) }) });
    }
    expect(await deletePrivateCopy(REF, "g".repeat(43), clientAnswering(404, { error: "NOT_FOUND", message: "NOT_FOUND" }).client)).toBe("UNCONFIRMED");
    // A 409 whose answer this page does not know (a newer server's): nothing was deleted, said with the general sentence.
    expect(await deletePrivateCopy(REF, "g".repeat(43), clientAnswering(409, { state: "WAIT_SOMETHING_NEW", dig_count: 0 }).client)).toBe("NOT_CONFIRMED");
  });
  it("Try again: 202 and 409 answers come back as data, on the dig's own address", async () => {
    const { client, calls } = clientAnswering(202, { state: "REOPENED" });
    expect(await retryPrivateCopyDig(REF, RUN, client)).toBe("REOPENED");
    expect(calls[0]).toMatchObject({ method: "POST", url: `https://api.debateai.test/v1/account/private-copies/${REF}/digs/${RUN}/retry` });
    expect(await retryPrivateCopyDig(REF, RUN, clientAnswering(409, { state: "NO_MORE" }).client)).toBe("NO_MORE");
    expect(await retryPrivateCopyDig(REF, RUN, clientAnswering(500, { error: "X" }).client)).toBe("FAILED");
    // The copy deleted elsewhere: nothing to try again, which the page reads again to show.
    expect(await retryPrivateCopyDig(REF, RUN, clientAnswering(404, { error: "NOT_FOUND" }).client)).toBe("NOT_FOUND");
  });
  it("the copy's address", () => {
    expect(privateCopyHref(REF)).toBe(`/public/debate/${REF}/private-copy`);
  });
});

describe("the website's own switch", () => {
  it("is on only for the exact value true, and off by default", () => {
    expect(PRIVATE_COPY_SETTING).toBe("PRIVATE_COPY_OFFERED");
    expect(privateCopyOnInWebsite({})).toBe(false);
    expect(privateCopyOnInWebsite({ PRIVATE_COPY_OFFERED: "false" })).toBe(false);
    expect(privateCopyOnInWebsite({ PRIVATE_COPY_OFFERED: "TRUE" })).toBe(false);
    expect(privateCopyOnInWebsite({ PRIVATE_COPY_OFFERED: "true" })).toBe(true);
  });

  it("the website refuses to start on any other value than true or false, before it reads its release key", () => {
    const server = readFileSync(new URL("../../apps/ui/server.mjs", import.meta.url), "utf8");
    expect(server).toContain('if (privateCopyOffered !== undefined && privateCopyOffered !== "true" && privateCopyOffered !== "false") throw refuse("PRIVATE_COPY_OFFERED_INVALID");');
    expect(server.indexOf('throw refuse("PRIVATE_COPY_OFFERED_INVALID")')).toBeLessThan(server.indexOf("parseWebsiteReleaseKey(process.env.RELEASE_KEY"));
    expect(readFileSync(new URL("../../apps/ui/.env.local.example", import.meta.url), "utf8")).toContain("PRIVATE_COPY_OFFERED=false");
  });
});

describe("where a dig's state is drawn when its place cannot be matched", () => {
  const page = PublicDebateSchema.parse(seedPublicDebates().find((one) => one.public_ref === SEED_REF));
  const dig = (extra: Partial<PrivateCopyDigState>): PrivateCopyDigState => ({ run_ref: RUN, state: "NOT_WRITTEN", can_retry: true, ...extra });
  const homeOf = (one: PrivateCopyDigState) => copyDigHomes([one], page).get(RUN);
  it("exact where the view draws its box: the debate's own path, a path the named dig found, a card whose path is not drawn yet", () => {
    expect(homeOf(dig({ position_ref: "p-fares", under_ref: null }))).toEqual({ kind: "EXACT" });
    expect(homeOf(dig({ position_ref: "p-towns", under_ref: PUBLIC_UPDATE_REF }))).toEqual({ kind: "EXACT" });
    expect(homeOf(dig({ position_ref: "added:w", under_ref: null }))).toEqual({ kind: "EXACT" });
  });
  it("a dig on an open point that belongs to no path: the copy draws no card for it, so it shows at the question until its path is there, never nowhere", () => {
    const point = dig({ state: "RUNNING", position_ref: `added:op:${"0a".repeat(16)}`, under_ref: null });
    expect(homeOf(point)).toEqual({ kind: "ROOT" });
    // The three kinds of card stay at their card.
    for (const place of ["added:w", "added:o:1", "added:more-kp07"]) expect(homeOf(dig({ state: "RUNNING", position_ref: place, under_ref: null })), place).toEqual({ kind: "EXACT" });
    // Its path on the copy, dug again: at the question, as a dig on a path any card added.
    const later = PublicDebateSchema.parse(seedOpenPointPage());
    expect(copyDigHomes([dig({ position_ref: PUBLIC_POINT_PATH_REF, under_ref: null })], later).get(RUN)).toEqual({ kind: "ROOT" });
  });
  it("no dig above it named, or one the view does not draw: the debate's own path its place hangs under", () => {
    expect(homeOf(dig({ position_ref: "p-towns" }))).toEqual({ kind: "PATH", ref: "p-fares" });
    expect(homeOf(dig({ position_ref: "p-towns", under_ref: "f6200000-0000-4000-8000-0000000000ff" }))).toEqual({ kind: "PATH", ref: "p-fares" });
    expect(digShowsAt(dig({ position_ref: "p-towns" }), { kind: "PATH", ref: "p-fares" }, { ref: "p-fares", digRef: null })).toBe(true);
    expect(digShowsAt(dig({ position_ref: "p-towns" }), { kind: "PATH", ref: "p-fares" }, { ref: "p-towns", digRef: PUBLIC_UPDATE_REF })).toBe(false);
  });
  it("not even that: the question's panel", () => {
    expect(homeOf(dig({ position_ref: "p-nowhere" }))).toEqual({ kind: "ROOT" });
    expect(homeOf(dig({}))).toEqual({ kind: "ROOT" });
    expect(copyDigHomes([dig({ position_ref: "p-fares", under_ref: null })], null).get(RUN)).toEqual({ kind: "ROOT" });
  });
});

describe("why a dig of the copy did not finish, in plain words", () => {
  it("its own debate gave nothing to write: the site's sentence for a dig that stopped partway", () => {
    for (const code of ["HELD_COPY_DIG_INPUT_EMPTY", "PATH_REWRITE_INPUT_EMPTY"]) expect(privateCopyEndReasonKey(code), code).toBe("v4.digFailed.reason.STOPPED");
  });
  it("a code of the dig's own debate the site already names gets that group's dig sentence", () => {
    expect(privateCopyEndReasonKey("RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM")).toBe("v4.digFailed.reason.MODELS_UNAVAILABLE");
    expect(privateCopyEndReasonKey("RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:x")).toBe("v4.digFailed.reason.SET_ASIDE");
    expect(privateCopyEndReasonKey("RUN_SETUP_FAILED:PLAN_CHANGED")).toBe("v4.digFailed.reason.PLAN_ENDED");
  });
  it("the copy's own problems, an unknown code and no code: the one sentence that it was a problem on our side and nothing is lost", () => {
    for (const code of ["HELD_COPY_MATERIAL_UNREAD", "HELD_COPY_MATERIAL_MALFORMED", "HELD_COPY_CARD_UNREAD", "HELD_COPY_DIG_GAVE_UP", "HELD_COPY_DIG_READMITTED",
      "HELD_COPY_DIG_NOT_WRITTEN", "HELD_COPY_STEP_NOT_WRITTEN", "MAIN_ANSWER_NOT_WRITTEN", "MAIN_ANSWER_COMPOSE_FAILED", "PATH_REWRITE_COMPOSE_FAILED",
      "CLAIM_GATEWAY_UNRESOLVED", "SOMETHING_NEW", undefined]) expect(privateCopyEndReasonKey(code), String(code)).toBe("v4.privateCopy.notWritten");
    expect(C["v4.privateCopy.notWritten"]).toBe("A problem on our side kept this dig from being written onto your copy. Nothing that was already written is lost.");
  });
});

describe("the person's list of private copies", () => {
  it("read as data; a 404 (the API does not offer it) is absent; anything else failed", async () => {
    expect(await readPrivateCopyList(clientAnswering(200, { copies: [], more: false }).client)).toEqual({ kind: "READ", list: { copies: [], more: false } });
    expect(await readPrivateCopyList(clientAnswering(404, { error: "NOT_FOUND", message: "NOT_FOUND" }).client)).toEqual({ kind: "ABSENT" });
    expect(await readPrivateCopyList(clientAnswering(503, { error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" }).client)).toEqual({ kind: "FAILED" });
  });
});

describe("the day a closed copy is deleted, as the page writes it", () => {
  it("is the calendar day as sent, in the person's language, never moved by the time zone (a month's end and a year's end)", () => {
    const zone = process.env.TZ;
    try {
      for (const tz of ["UTC", "Pacific/Kiritimati", "Pacific/Pago_Pago", "Europe/Bucharest"]) {
        process.env.TZ = tz;
        expect(calendarDay("en", "2027-01-31")).toBe("31 January 2027");
        expect(calendarDay("en", "2026-12-31")).toBe("31 December 2026");
        expect(calendarDay("en", "2027-03-01")).toBe("1 March 2027");
        expect(calendarDay("ro", "2027-01-31")).toBe("31 ianuarie 2027");
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
});

