// tests/unit/private-copy-hidden-dig-reads.test.ts
// A dig of a private copy that a review hid, as the run routes read it: a visible debate's dig links leave such a child out (its run id and
// its places on the map), only while the site offers copies; the check before every run route that cannot be made answers "try again"
// (503 PRIVATE_COPY_UNAVAILABLE) with one code line, never the route's own answer. And the owner's page of a public debate where only digs
// kept apart (or one being reserved) are left, no copy: the closure's moment and the deletion day come from the page's own read. Stand-ins
// for the stores; made-up ids only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { DigLinksSchema, type DigLinks } from "@debateai/contract";
import { privateCopyListOf, privateCopyPageOf, type PrivateCopyPorts } from "../../apps/api/src/private-copy.js";
import type { OwnHeldPage } from "../../packages/db/src/held-copy.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const PERSON = testHttpIdentity("private-copy-hidden-dig-reads");
const PARENT = "11111111-1111-4111-8111-111111111111";
const HIDDEN_CHILD = "22222222-2222-4222-8222-222222222222";
const SHOWN_CHILD = "33333333-3333-4333-8333-333333333333";
const PLAIN_CHILD = "44444444-4444-4444-8444-444444444444";
const PUBLIC_REF = "55555555-5555-4555-8555-555555555555";
const STRAY = "66666666-6666-4666-8666-666666666666";

const link = (parent: string, child: string, places: readonly string[]) => ({ parent_run_id: parent, child_run_id: child, places: [...places],
  mode: "quick" as const, created_at: "2026-12-10T09:00:00.000Z" });
const LINKS: DigLinks = DigLinksSchema.parse({ parent: null, children: [
  link(PARENT, HIDDEN_CHILD, ["p:hidden-place"]), link(PARENT, SHOWN_CHILD, ["p:shown-place"]), link(PARENT, PLAIN_CHILD, ["w"])] });

type DigOfRun = (runId: string) => Promise<Readonly<{ hidden_by_review: boolean }> | null>;
const digOfRunOf = (asked: string[]): DigOfRun => async (runId) => {
  asked.push(runId);
  return runId === HIDDEN_CHILD ? { hidden_by_review: true } : runId === SHOWN_CHILD ? { hidden_by_review: false } : null;
};

function apiOver(input: Readonly<{ offered: boolean; digOfRun?: DigOfRun; application?: object; asked?: string[] }>) {
  const asked = input.asked ?? [];
  const privateCopy = { offered: input.offered, pool: {} as never, digOfRun: input.digOfRun ?? digOfRunOf(asked),
    copies: { readOwnCopyDigs: async () => new Map([[HIDDEN_CHILD, PUBLIC_REF], [SHOWN_CHILD, PUBLIC_REF]]) },
    readPublicDebate: async () => null, readPublicDebateAsOf: async () => null, isUnderReview: async () => false } as unknown as PrivateCopyPorts;
  const accountMemory = { readDigLinks: async () => LINKS };
  return buildApi({ application: (input.application ?? {}) as AskApplication, sessions: testSessionApplication([PERSON]), allowedOrigin: TEST_APP_ORIGIN,
    privateCopy, accountMemory } as never);
}
const get = (api: ReturnType<typeof apiOver>, url: string) => api.inject({ method: "GET", url, headers: testSessionHeaders(PERSON) });

afterEach(() => { vi.restoreAllMocks(); });

describe("GET /v1/runs/{id}/dig-links on a debate no review hid", () => {
  it("while copies are offered: a child a review hid is left out, its run id and its places with it; every other child as before", async () => {
    const api = apiOver({ offered: true });
    const reply = await get(api, `/v1/runs/${PARENT}/dig-links`);
    expect(reply.statusCode).toBe(200);
    const links = DigLinksSchema.parse(reply.json());
    expect(links.children.map((child) => child.child_run_id)).toEqual([SHOWN_CHILD, PLAIN_CHILD]);
    expect(reply.body).not.toContain(HIDDEN_CHILD);
    expect(reply.body).not.toContain("hidden-place");
    await api.close();
  });

  it("while copies are not offered: nothing is asked, and every child is listed as today", async () => {
    const asked: string[] = [];
    const api = apiOver({ offered: false, asked });
    const reply = await get(api, `/v1/runs/${PARENT}/dig-links`);
    expect([reply.statusCode, reply.json()]).toEqual([200, JSON.parse(JSON.stringify(LINKS))]);
    expect(asked).toEqual([]);
    await api.close();
  });

  it("a check of the children that cannot be made lists none of them: try again, never a child that may be hidden", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const api = apiOver({ offered: true, digOfRun: async (runId) => {
      if (runId === PARENT) return null;
      throw new Error("PRIVATE_COPY_READ_LIMIT");
    } });
    const reply = await get(api, `/v1/runs/${PARENT}/dig-links`);
    expect([reply.statusCode, reply.json()]).toEqual([503, { error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" }]);
    expect(reply.body).not.toContain(HIDDEN_CHILD);
    expect(logged.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown))
      .toContainEqual({ event: "api.private_copy.hidden_dig_unread", code: "PRIVATE_COPY_READ_LIMIT" });
    await api.close();
  });
});

describe("the check before every run route, when it cannot be made", () => {
  it("fails closed with 503 PRIVATE_COPY_UNAVAILABLE and one code line: the route's handler never runs", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const readRun = vi.fn(async () => null);
    const readRunAnswer = vi.fn(async () => null);
    for (const failure of [new Error("PRIVATE_COPY_READ_LIMIT"), new Error("connection reset by peer")]) {
      const api = apiOver({ offered: true, application: { readRun, readRunAnswer }, digOfRun: async () => { throw failure; } });
      for (const route of ["", "/answer", "/dig-links"]) {
        const reply = await get(api, `/v1/runs/${PARENT}${route}`);
        expect([route, reply.statusCode, reply.json()]).toEqual([route, 503, { error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" }]);
      }
      await api.close();
    }
    expect(readRun).not.toHaveBeenCalled();
    expect(readRunAnswer).not.toHaveBeenCalled();
    const lines = logged.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("api.private_copy.hidden_dig_unread"));
    // One line per refused request, with the failure's own code when it has one and a plain code when it does not (no free text).
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      ...Array.from({ length: 3 }, () => ({ event: "api.private_copy.hidden_dig_unread", code: "PRIVATE_COPY_READ_LIMIT" })),
      ...Array.from({ length: 3 }, () => ({ event: "api.private_copy.hidden_dig_unread", code: "UNREAD" }))]);
  });

  it("with the switch off nothing is asked, so nothing can fail", async () => {
    const digOfRun = vi.fn(async () => { throw new Error("NOT_TO_BE_ASKED"); });
    const api = apiOver({ offered: false, digOfRun, application: { readRunAnswer: async () => null } });
    const reply = await get(api, `/v1/runs/${PARENT}/answer`);
    expect(reply.statusCode).not.toBe(503);
    expect(digOfRun).not.toHaveBeenCalled();
    await api.close();
  });
});

describe("the owner's page where only digs kept apart, or a dig being reserved, are left (no copy)", () => {
  const pageWith = (extra: Partial<OwnHeldPage> & Readonly<{ closed_at?: string; delete_on?: string }>): PrivateCopyPorts => ({
    copies: { readOwnPage: async () => ({ page_state: "TAKEN_DOWN", copy: null, ends: [], strays: [], reserved: false, delete_target: STRAY, ...extra }) }
  }) as unknown as PrivateCopyPorts;

  it("says when the closure began and the day everything is deleted, from the page's own read", async () => {
    const strays = [{ run_id: STRAY, reason: "PAGE_TAKEN_DOWN" as const, recorded_at: "2026-12-11T09:00:00+00:00" }];
    expect(await privateCopyPageOf(pageWith({ strays, closed_at: "2027-01-01T08:00:00+00:00", delete_on: "2027-01-31" }), PERSON.authenticated.ownerRef, PUBLIC_REF))
      .toEqual({ page_state: "TAKEN_DOWN", copy: null, digs: [], strays: [{ run_ref: STRAY }], waiting: false, delete_target: STRAY,
        closed_at: "2027-01-01T08:00:00.000Z", delete_on: "2027-01-31" });
    expect(await privateCopyPageOf(pageWith({ reserved: true, closed_at: "2027-01-01T08:00:00+00:00", delete_on: "2027-01-31" }), PERSON.authenticated.ownerRef, PUBLIC_REF))
      .toMatchObject({ copy: null, strays: [], waiting: true, closed_at: "2027-01-01T08:00:00.000Z", delete_on: "2027-01-31" });
  });

  it("before its owner was told of the closure: its moment only; a read from before: neither", async () => {
    const strays = [{ run_id: STRAY, reason: "COPY_GONE" as const, recorded_at: "2026-12-11T09:00:00+00:00" }];
    const told = await privateCopyPageOf(pageWith({ strays, closed_at: "2027-01-01T08:00:00+00:00" }), PERSON.authenticated.ownerRef, PUBLIC_REF);
    expect([told?.closed_at, told?.delete_on]).toEqual(["2027-01-01T08:00:00.000Z", undefined]);
    const before = await privateCopyPageOf(pageWith({ strays }), PERSON.authenticated.ownerRef, PUBLIC_REF);
    expect(before).not.toBeNull();
    expect(Object.keys(before!)).not.toContain("closed_at");
    expect(Object.keys(before!)).not.toContain("delete_on");
  });
});

describe("the person's list: an entry with digs kept apart and no copy on a page closed for good", () => {
  it("says the closure's moment and the deletion day, as an entry with a copy does", async () => {
    const ports = { copies: { listOwnCopies: async () => ({ more: false, copies: [{ publication_ref: PUBLIC_REF, page_state: "TAKEN_DOWN", copy: "GONE",
      made_at: null, rests_on_at: null, dig_count: 0, running: false, waiting: false, stray_count: 1, left_count: 0,
      last_activity_at: "2026-12-12T10:00:00+00:00", closed_at: "2027-01-01T08:00:00+00:00", delete_on: "2027-01-31" }] }) },
      readPublicDebate: async () => null } as unknown as PrivateCopyPorts;
    const list = await privateCopyListOf(ports, PERSON.authenticated.ownerRef);
    expect(list.copies.map((entry) => [entry.copy, entry.closed_at, entry.delete_on])).toEqual([["GONE", "2027-01-01T08:00:00.000Z", "2027-01-31"]]);
  });
});
