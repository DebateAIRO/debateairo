// tests/unit/help-chat-read-routes.test.ts
// Reading the help chat's saved conversations over HTTP, on fake ports. The list: a current staff session (the database decides
// whether it is the Owner or a reader), its query held to the contract, no text and never cached. An opening: the session, the team
// tools, whose alert names the opening; then the database's opening, and only after it the turns are opened and the database asked
// again. The opening port fails the test whenever it is called in a case where nothing may be opened, and records the order of every
// step where it may. Each refusal answers its own code; the answer is never cached. The Owner's list of readers and a gift or a
// taking back: the Owner only, a proof bound to the change and the member, the alert naming the change. Words are made up.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { HELP_CHAT_OUTCOMES, HelpChatReadResponseSchema, HelpChatsPageSchema } from "@debateai/contract";
import type { HelpChatListPage, HelpChatOpenResult } from "@debateai/db";
import { parseCanonicalRegisterJson } from "@debateai/register";
import { HELP_CHAT_SAVED_OUTCOMES } from "../../apps/api/src/support/conversations.js";
import { canonicalHelpChatReaderBinding, HelpChatReadHttpError, helpChatReadReference, registerHelpChatReadRoutes } from "../../apps/api/src/staff/help-chat-read.js";

const CHAT = "a1000000-0000-4000-8000-000000000001";
const TURN_A = "b2000000-0000-4000-8000-000000000002";
const TURN_B = "b2000000-0000-4000-8000-000000000003";
const MEMBER = "e5000000-0000-4000-8000-000000000005";
const OPERATION = "f6000000-0000-4000-8000-000000000006";
const HANDLE = "A".repeat(43);
const ENVELOPE = { v: 1, keyId: "fixture", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" };
const PERSON = "How do I publish my debate?";
const HELPER = "Open the debate and press Publish.";
const STARTED = "2026-12-10T09:00:00.000Z";
const LAST = "2026-12-10T09:01:00.000Z";
const LIST: HelpChatListPage = { conversations: [{ id: CHAT, reference: "A1000000", startedAt: STARTED, lastMessageAt: LAST, language: "en", signedIn: true, turns: 2 }],
  nextBefore: "2026-12-10T09:01:00.123456+00:00" };
const OPENED: HelpChatOpenResult = { outcome: "OPEN", openedAt: "2026-12-11T10:00:00.000Z", id: CHAT, reference: "A1000000", language: "en", signedIn: false,
  startedAt: STARTED, lastMessageAt: LAST, wrappedKey: "01ab",
  turns: [{ turn_id: TURN_A, seq: 1, role: "person", outcome: "ANSWER_GROUNDED", at: STARTED, content: "02aa" },
    { turn_id: TURN_B, seq: 2, role: "helper", outcome: "ANSWER_GROUNDED", at: STARTED, content: "02bb" }] };
const ANSWER = { id: CHAT, reference: "A1000000", language: "en", signed_in: false, started_at: STARTED, last_message_at: LAST, turns: [
  { seq: 1, role: "person", at: STARTED, outcome: "ANSWER_GROUNDED", text: PERSON, sources: [], actions: [], link: null },
  { seq: 2, role: "helper", at: STARTED, outcome: "ANSWER_GROUNDED", text: HELPER, sources: ["publish-a-debate"], actions: ["open-settings"], link: "/help" }] };

type World = Readonly<{
  designation?: string; current?: boolean; capable?: boolean; absent?: boolean; locked?: boolean; proven?: boolean;
  listed?: HelpChatListPage; listFails?: Error; opened?: HelpChatOpenResult; openFails?: Error; confirmed?: string;
  decrypt?: "MAY" | "MUST_NOT" | "FAILS"; changeFails?: string;
}>;

function world(input: World = {}) {
  const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const steps: string[] = [];
  const lists: Array<Record<string, unknown>> = [];
  const opens: Array<Record<string, unknown>> = [];
  const confirms: Array<Record<string, unknown>> = [];
  const changes: Array<Record<string, unknown>> = [];
  const alerts: Array<Record<string, unknown>> = [];
  const authorities: Array<Record<string, unknown>> = [];
  const headers: Record<string, string> = {};
  const decrypted: string[] = [];
  const authentication = { context: { userId: "c3000000-0000-4000-8000-000000000003", staffId: "d4000000-0000-4000-8000-000000000004",
    designation: input.designation ?? "OWNER" }, baseSession: { tokenHash: "t" } };
  registerHelpChatReadRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => input.absent === true ? undefined : ({
      repository: {
        list: async (args: Record<string, unknown>) => { steps.push("list"); lists.push(args); if (input.listFails) throw input.listFails; return input.listed ?? LIST; },
        open: async (args: Record<string, unknown>) => { steps.push("audit"); opens.push(args); if (input.openFails) throw input.openFails; return input.opened ?? OPENED; },
        confirm: async (args: Record<string, unknown>) => { steps.push("confirm"); confirms.push(args); return (input.confirmed ?? "OPEN") as never; },
        readReaders: async () => { steps.push("readers"); return [{ staffId: MEMBER, pseudonym: `staff-${MEMBER.replaceAll("-", "")}`, since: null }]; },
        change: async (args: Record<string, unknown>) => {
          steps.push("change"); changes.push(args);
          if (input.changeFails !== undefined) throw new Error(input.changeFails);
          return { operationId: OPERATION, outcome: "COMPLETED", recordedAt: new Date("2026-12-11T04:00:00.000Z") };
        }
      },
      openTurns: async (conversationId: string, wrappedKey: string, turns: readonly { turn_id: string }[]) => {
        decrypted.push(conversationId);
        // An opening port that fails the test if it is called where nothing may be opened.
        if ((input.decrypt ?? "MAY") === "MUST_NOT") throw new Error("TEST_FAILED: the turns were opened");
        // Called only once the database wrote the opening down.
        if (!steps.includes("audit")) throw new Error("TEST_FAILED: opened before the audit");
        steps.push(`open ${conversationId} ${wrappedKey} ${turns.map((turn) => turn.turn_id).join(",")}`);
        if (input.decrypt === "FAILS") throw Object.assign(new Error("CONTENT_AUTHENTICATION_FAILED"), { code: "CONTENT_AUTHENTICATION_FAILED" });
        return [{ turnId: TURN_A, seq: 1, role: "person", outcome: "ANSWER_GROUNDED", at: STARTED, text: PERSON, sources: [], actions: [], link: null },
          { turnId: TURN_B, seq: 2, role: "helper", outcome: "ANSWER_GROUNDED", at: STARTED, text: HELPER, sources: ["publish-a-debate"], actions: ["open-settings"], link: "/help" }];
      }
    }),
    () => ({
      assertCurrent: async () => { steps.push("session"); if (input.current === false) throw new Error("STAFF_AUTHORITY_INVALID"); },
      requireCapability: async (_authentication: unknown, capability: string) => {
        steps.push("owner");
        if (capability !== "TEAM_GRANT" || input.capable === false) throw new HelpChatReadHttpError(403, "STAFF_REQUEST_REFUSED");
      },
      readActionProof: async () => { steps.push("proof"); return input.proven === false ? null : { proofId: "p", binding: {} }; }
    }) as never,
    () => ({ mutation: async (metadata: Record<string, unknown>) => { steps.push("alert"); alerts.push(metadata); return { schema: "staff-alert-v1", event: metadata.event, operationId: metadata.operationId, envelope: ENVELOPE }; } }) as never,
    () => authentication as never,
    async () => input.locked !== true,
    async (_request, intent) => {
      steps.push("authority"); authorities.push(intent as never);
      if (input.capable === false || authentication.context.designation !== "OWNER") throw new HelpChatReadHttpError(403, "STAFF_REQUEST_REFUSED");
      return { authentication: authentication as never, binding: canonicalHelpChatReaderBinding(intent) };
    });
  const reply = { header: (name: string, value: string) => { headers[name] = value; return reply; } };
  const list = (query: object = {}) => handlers.get("GET /v1/admin/help-chats")!({ params: {}, query }, reply);
  const call = (request: object = {}) => handlers.get("POST /v1/admin/help-chats/:id/read")!({ params: { id: CHAT }, query: {}, body: {}, ...request }, reply);
  const readers = () => handlers.get("GET /v1/admin/help-chats/readers")!({ params: {}, query: {} }, reply);
  const give = (request: object = {}) => handlers.get("POST /v1/admin/help-chats/readers/:staffId")!(
    { params: { staffId: MEMBER }, query: {}, body: { operation_id: OPERATION, proof_handle: HANDLE }, ...request }, reply);
  const takeBack = () => handlers.get("DELETE /v1/admin/help-chats/readers/:staffId")!(
    { params: { staffId: MEMBER }, query: {}, body: { operation_id: OPERATION, proof_handle: HANDLE } }, reply);
  return { list, call, readers, give, takeBack, steps, lists, opens, confirms, changes, alerts, authorities, headers, decrypted };
}
const mustNotOpen = (more: World = {}) => world({ decrypt: "MUST_NOT", ...more });

describe("Help chats: the list", () => {
  it("asks for a current session, then the database, and answers the page with no text, never cached", async () => {
    const here = world();
    const page = await here.list();
    expect(page).toEqual({ conversations: [{ id: CHAT, reference: "A1000000", started_at: STARTED, last_message_at: LAST, language: "en", signed_in: true, turns: 2 }],
      next_before: "2026-12-10T09:01:00.123456+00:00" });
    expect(HelpChatsPageSchema.safeParse(page).success).toBe(true);
    expect(here.steps).toEqual(["session", "list"]);
    expect(here.headers["Cache-Control"]).toBe("no-store");
    expect(here.lists).toEqual([{ context: expect.objectContaining({ designation: "OWNER" }), tokenHash: "t", before: null, limit: 50, reference: null }]);
    // Nothing is written in the audit trail for the list, and no alert is asked.
    expect(here.alerts).toEqual([]);
  });

  it("passes the cursor back as it came, the limit as a number and the reference in upper case; a member is the database's to judge", async () => {
    const here = world({ designation: "DELEGATED" });
    await here.list({ before: "2026-12-10T09:01:00.123456+00:00", limit: "10", reference: "a1b" });
    expect(here.lists[0]).toMatchObject({ before: "2026-12-10T09:01:00.123456+00:00", limit: 10, reference: "A1B" });
    expect(here.steps).not.toContain("owner");
  });

  it("refuses a query that does not fit with 422 before the database; a stale session first of all", async () => {
    for (const query of [{ limit: "0" }, { limit: "101" }, { limit: "ten" }, { reference: "XYZ" }, { reference: "123456789" }, { before: "yesterday" }, { more: "1" }]) {
      const here = world();
      await expect(here.list(query), JSON.stringify(query)).rejects.toMatchObject({ status: 422, code: "STAFF_INPUT_INVALID" });
      expect(here.lists).toEqual([]);
    }
    const stale = world({ current: false });
    await expect(stale.list()).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(stale.steps).toEqual(["session"]);
    await expect(world({ absent: true }).list()).rejects.toEqual(new HelpChatReadHttpError(404, "NOT_FOUND"));
  });

  it("names the database's own input refusal and its time limit; a refusal of authority stays the staff routes' generic one", async () => {
    await expect(world({ listFails: Object.assign(new Error("HELP_CHAT_INPUT_INVALID"), { code: "22023" }) }).list()).rejects.toMatchObject({ status: 422 });
    await expect(world({ listFails: Object.assign(new Error("canceling statement"), { code: "57014" }) }).list()).rejects.toMatchObject({ status: 503, code: "STAFF_UNAVAILABLE" });
    await expect(world({ listFails: new TypeError("HELP_CHAT_LIST_INVALID") }).list()).rejects.toMatchObject({ status: 503 });
    await expect(world({ listFails: new Error("STAFF_AUTHORITY_INVALID") }).list()).rejects.toThrow("STAFF_AUTHORITY_INVALID");
  });
});

describe("Help chats: an opening", () => {
  it("opens in order: the session, the team tools' alert, the database's audit row, then the turns, then the database again", async () => {
    const here = world();
    expect(await here.call()).toEqual(ANSWER);
    expect(HelpChatReadResponseSchema.safeParse(ANSWER).success).toBe(true);
    expect(here.steps).toEqual(["session", "alert", "audit", `open ${CHAT} 01ab ${TURN_A},${TURN_B}`, "confirm"]);
    expect(here.headers["Cache-Control"]).toBe("no-store");
    expect(here.opens).toEqual([{ context: expect.objectContaining({ staffId: "d4000000-0000-4000-8000-000000000004" }), tokenHash: "t", conversationId: CHAT,
      operationId: expect.stringMatching(/^[0-9a-f-]{36}$/u), alert: expect.objectContaining({ event: "GRANT" }) }]);
    expect(here.confirms).toEqual([{ context: expect.anything(), tokenHash: "t", conversationId: CHAT, operationId: here.opens[0]!.operationId }]);
    const again = world();
    await again.call(); await again.call();
    expect(new Set(again.opens.map((open) => open.operationId)).size).toBe(2);
  });

  it("asks the database for a member who is not the Owner: whether they may read is the database's to say", async () => {
    const here = world({ designation: "DELEGATED" });
    expect(await here.call()).toEqual(ANSWER);
    expect(here.steps).not.toContain("owner");
  });

  it("the independent alert names the opening by the audit row's own reference, under the operation the database is handed", async () => {
    const here = world();
    await here.call({ params: { id: CHAT.toUpperCase() } });
    expect(here.alerts).toEqual([{ event: "GRANT", operationId: here.opens[0]!.operationId, keyUserId: "c3000000-0000-4000-8000-000000000003",
      actorStaffId: "d4000000-0000-4000-8000-000000000004", subjectStaffId: "d4000000-0000-4000-8000-000000000004",
      reason: { code: "SECURITY_RESPONSE", ticketRef: `help-chat-read:${CHAT}` } }]);
    expect(helpChatReadReference(CHAT)).toBe(`help-chat-read:${CHAT}`);
    expect(here.opens[0]!.conversationId).toBe(CHAT);
  });

  it("refuses a stale session before anything else, a body that is not empty and an id that is not one with 422", async () => {
    const stale = mustNotOpen({ current: false });
    await expect(stale.call()).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(stale.steps).toEqual(["session"]);
    for (const body of [{ reason: "HELP" }, null, "yes"]) {
      const here = mustNotOpen();
      await expect(here.call({ body }), JSON.stringify(body)).rejects.toMatchObject({ status: 422, code: "STAFF_INPUT_INVALID" });
      expect(here.opens).toEqual([]);
    }
    await expect(mustNotOpen().call({ params: { id: "A1000000" } })).rejects.toMatchObject({ status: 422 });
  });

  it("waits for the team tools, before any alert or row; an absent service answers 404", async () => {
    const locked = mustNotOpen({ locked: true });
    await expect(locked.call()).rejects.toMatchObject({ status: 503, code: "STAFF_ALERT_UNAVAILABLE" });
    expect(locked.alerts).toEqual([]);
    expect(locked.opens).toEqual([]);
    await expect(mustNotOpen({ absent: true }).call()).rejects.toEqual(new HelpChatReadHttpError(404, "NOT_FOUND"));
  });

  it("a conversation that is not there (or past its 12 months) answers HELP_CHAT_READ_NOT_FOUND, and nothing is opened", async () => {
    const here = mustNotOpen({ opened: { outcome: "NOT_FOUND" } });
    await expect(here.call()).rejects.toMatchObject({ status: 404, code: "HELP_CHAT_READ_NOT_FOUND" });
    expect(here.steps).not.toContain("confirm");
    expect(here.decrypted).toEqual([]);
  });

  it("deleted while being opened, or opened too slowly: the confirmation refuses and nothing is shown", async () => {
    for (const [confirmed, code] of [["GONE", "HELP_CHAT_READ_GONE"], ["EXPIRED", "HELP_CHAT_READ_EXPIRED"]] as const) {
      const here = world({ confirmed });
      await expect(here.call(), confirmed).rejects.toMatchObject({ status: 409, code });
      expect(here.steps.at(-1)).toBe("confirm");
    }
  });

  it("turns that do not open, an answer that does not fit and a permission taken back: never a word of the conversation", async () => {
    const failed = world({ decrypt: "FAILS" });
    const error = await failed.call().catch((caught: unknown) => caught);
    expect(error).toEqual(new HelpChatReadHttpError(503, "STAFF_UNAVAILABLE"));
    expect(JSON.stringify(error)).not.toContain(PERSON);
    expect(failed.steps).not.toContain("confirm");
    await expect(mustNotOpen({ openFails: new TypeError("HELP_CHAT_ANSWER_INVALID") }).call()).rejects.toMatchObject({ status: 503 });
    // The database's refusal of a reader whose permission was taken back stays the staff routes' generic refusal.
    const taken = mustNotOpen({ openFails: new Error("STAFF_AUTHORITY_INVALID") });
    await expect(taken.call()).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(taken.decrypted).toEqual([]);
  });
});

describe("Who may read help chats: the Owner's list and changes", () => {
  it("the list is the Owner's alone, asked before the database", async () => {
    expect(await world().readers()).toEqual({ members: [{ staff_id: MEMBER, pseudonym: `staff-${MEMBER.replaceAll("-", "")}`, since: null }] });
    for (const refused of [world({ designation: "DELEGATED" }), world({ capable: false })]) {
      await expect(refused.readers()).rejects.toMatchObject({ status: 403 });
      expect(refused.steps).not.toContain("readers");
    }
  });

  it("a gift and a taking back: the Owner's authority and the proof first, then the alert naming the change, then the database", async () => {
    const here = world();
    expect(await here.give()).toEqual({ operation_id: OPERATION, outcome: "COMPLETED", recorded_at: "2026-12-11T04:00:00.000Z" });
    expect(here.steps).toEqual(["authority", "proof", "alert", "change"]);
    expect(here.authorities).toEqual([{ action: "HELP_CHAT_READER_GIVE", target_staff_id: MEMBER, operation_id: OPERATION }]);
    expect(here.alerts).toEqual([expect.objectContaining({ event: "GRANT", subjectStaffId: MEMBER, reason: { code: "GRANT_CHANGE", ticketRef: "help-chat-reader:give" } })]);
    expect(here.changes).toEqual([expect.objectContaining({ intent: "HELP_CHAT_READER_GIVE", targetStaffId: MEMBER, operationId: OPERATION })]);
    const back = world();
    await back.takeBack();
    expect(back.alerts[0]).toMatchObject({ reason: { code: "GRANT_CHANGE", ticketRef: "help-chat-reader:take-back" } });
    expect(back.changes[0]).toMatchObject({ intent: "HELP_CHAT_READER_TAKE_BACK" });
  });

  it("refuses a member who is not the Owner, a proof that does not fit and a bad body, before the database", async () => {
    for (const refused of [world({ designation: "DELEGATED" }), world({ proven: false })]) {
      await expect(refused.give()).rejects.toMatchObject({ status: 403 });
      expect(refused.changes).toEqual([]);
    }
    await expect(world().give({ body: { operation_id: OPERATION } })).rejects.toMatchObject({ status: 422 });
    await expect(world().give({ params: { staffId: "nobody" } })).rejects.toMatchObject({ status: 422 });
  });

  it("names the database's own refusals", async () => {
    for (const [message, status, code] of [["HELP_CHAT_READER_ALREADY", 409, "HELP_CHAT_READER_ALREADY"], ["HELP_CHAT_READER_NOT_GIVEN", 409, "HELP_CHAT_READER_NOT_GIVEN"],
      ["STAFF_TARGET_INVALID", 404, "HELP_CHAT_READER_NOT_A_MEMBER"]] as const) {
      await expect(world({ changeFails: message }).give(), message).rejects.toMatchObject({ status, code });
    }
    await expect(world({ changeFails: "STAFF_PROOF_INVALID" }).give()).rejects.toThrow("STAFF_PROOF_INVALID");
  });

  it("binds the proof to the change, the member and the operation, in the canonical body the database digests", () => {
    const binding = canonicalHelpChatReaderBinding({ action: "HELP_CHAT_READER_GIVE", target_staff_id: MEMBER, operation_id: OPERATION });
    const body = { action: "TEAM_GRANT", intent: "HELP_CHAT_READER_GIVE", target_id: MEMBER, expected_revision: 0, operation_id: OPERATION };
    expect(binding).toEqual({ action: "TEAM_GRANT", targetId: MEMBER, expectedRevision: 0, operationId: OPERATION,
      bodySha256: createHash("sha256").update(parseCanonicalRegisterJson(Buffer.from(JSON.stringify(body)))).digest("hex") });
    expect(canonicalHelpChatReaderBinding({ action: "HELP_CHAT_READER_TAKE_BACK", target_staff_id: MEMBER, operation_id: OPERATION }).bodySha256).not.toBe(binding.bodySha256);
  });
});

describe("the contract's reply kinds", () => {
  it("are exactly the outcomes the help chat saves", () => {
    expect([...HELP_CHAT_OUTCOMES].sort()).toEqual([...HELP_CHAT_SAVED_OUTCOMES].sort());
  });
});
