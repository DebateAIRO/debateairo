import { describe, expect, it } from "vitest";
import { ContractHttpError, createContractClient, PRIVATE_COPY_START_REFUSALS, type PrivateCopyDigState } from "@debateai/contract";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import {
  copyDigParent, deletePrivateCopy, digIsAt, keptPrivate, privateCopyHref, privateCopyRefusalKey, readPrivateCopyOffered, readPrivateCopyPage,
  retryPrivateCopyDig, runOfDigRefIn
} from "../../apps/ui/lib/v4/privateCopy.js";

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
    expect(new Set(PRIVATE_COPY_START_REFUSALS.map((code) => privateCopyRefusalKey(new ContractHttpError("SERVER_FAILURE", 409, "x", code)))).size).toBe(6);
    expect(privateCopyRefusalKey(new ContractHttpError("SERVER_FAILURE", 409, "x", "DIG_TOO_DEEP"))).toBeNull();
    expect(privateCopyRefusalKey(new Error("x"))).toBeNull();
  });
});

describe("the typed client's private copy routes, through the page's readers", () => {
  it("the offer: yes only when the server says so; a 404 (the site does not offer it) or a failure is no", async () => {
    expect(await readPrivateCopyOffered(clientAnswering(200, { offered: true }).client)).toBe(true);
    expect(await readPrivateCopyOffered(clientAnswering(200, { offered: false }).client)).toBe(false);
    expect(await readPrivateCopyOffered(clientAnswering(404, { error: "NOT_FOUND", message: "NOT_FOUND" }).client)).toBe(false);
    expect(await readPrivateCopyOffered({ readPrivateCopyOffer: () => { throw new Error("x"); } })).toBe(false);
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
  });
  it("Try again: 202 and 409 answers come back as data, on the dig's own address", async () => {
    const { client, calls } = clientAnswering(202, { state: "REOPENED" });
    expect(await retryPrivateCopyDig(REF, RUN, client)).toBe("REOPENED");
    expect(calls[0]).toMatchObject({ method: "POST", url: `https://api.debateai.test/v1/account/private-copies/${REF}/digs/${RUN}/retry` });
    expect(await retryPrivateCopyDig(REF, RUN, clientAnswering(409, { state: "NO_MORE" }).client)).toBe("NO_MORE");
    expect(await retryPrivateCopyDig(REF, RUN, clientAnswering(500, { error: "X" }).client)).toBe("FAILED");
  });
  it("the copy's address", () => {
    expect(privateCopyHref(REF)).toBe(`/public/debate/${REF}/private-copy`);
  });
});
