// tests/unit/ai-work-read-routes.test.ts
// Reading the AIs' work over HTTP, on fake ports. "Read this reply": a current staff session (the database decides whether it is the
// Owner or a reader), the server's setting, the team tools, whose alert names the reading; then the database's opening, and only after
// it the seal is opened and the database asked again. The decrypt port fails the test whenever it is called in a case where nothing may
// be opened, and records the order of every step where it may. Each refusal answers its own code; the answer is never cached and holds
// the reply, the check's words, what allowed it and the facts. The Owner's list of readers and a gift or a taking back: the Owner only,
// a proof bound to the change and the member, the alert naming the change. Data is made up.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AI_WORK_READ_REFUSALS, AiWorkReadResponseSchema } from "@debateai/contract";
import type { AiWorkOpenResult } from "@debateai/db";
import { parseCanonicalRegisterJson } from "@debateai/register";
import { AI_WORK_READ_REFUSAL_CODES, AiWorkReadHttpError, canonicalAiWorkReaderBinding, openedReplyOf, registerAiWorkReadRoutes,
  sealedReplyGone } from "../../apps/api/src/staff/ai-work-read.js";

const REPLY_REF = "a1000000-0000-4000-8000-000000000001";
const RUN = "b2000000-0000-4000-8000-000000000002";
const MEMBER = "e5000000-0000-4000-8000-000000000005";
const OPERATION = "f6000000-0000-4000-8000-000000000006";
const HANDLE = "A".repeat(43);
const SEALED = { v: 1, keyId: "run-content:fixture", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" };
const REPLY = "A reply only a model wrote";
const DETAIL = "The check's own words about it";
const FACTS = { parseStatus: "SCHEMA_FAILED", failureClass: null, finishReason: "stop", limit: 8192, thinkingTokens: 512, issues: ["TOO_LONG@problem"],
  site: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: "preview:glm-test", outcome: "FAILED", level: "low",
  startedAt: "2026-12-08T02:59:00.000Z", finishedAt: "2026-12-08T03:00:00.000Z" } as const;
const OPENED: AiWorkOpenResult = { outcome: "OPEN", basis: "PAID", runId: RUN, openedAt: "2026-12-08T03:00:00.000Z", sealed: SEALED as never, plain: null, facts: FACTS };
const ANSWER = { reply: REPLY, refusal_detail: DETAIL, basis: "PAID", facts: { site: FACTS.site, model: FACTS.model, outcome: FACTS.outcome, level: FACTS.level,
  started_at: FACTS.startedAt, finished_at: FACTS.finishedAt, parse_status: FACTS.parseStatus, failure_class: null, finish_reason: "stop", limit: 8192,
  thinking_tokens: 512, issues: ["TOO_LONG@problem"] } };

type World = Readonly<{
  designation?: string; current?: boolean; capable?: boolean; absent?: boolean; offered?: boolean; locked?: boolean; proven?: boolean;
  opened?: AiWorkOpenResult; confirmed?: string; decrypt?: "MAY" | "MUST_NOT" | "GONE" | "FAILS" | "SHAPELESS"; changeFails?: string;
}>;

function world(input: World = {}) {
  const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const steps: string[] = [];
  const opens: Array<Record<string, unknown>> = [];
  const changes: Array<Record<string, unknown>> = [];
  const alerts: Array<Record<string, unknown>> = [];
  const authorities: Array<Record<string, unknown>> = [];
  const headers: Record<string, string> = {};
  const decrypted: string[] = [];
  const authentication = { context: { userId: "c3000000-0000-4000-8000-000000000003", staffId: "d4000000-0000-4000-8000-000000000004",
    designation: input.designation ?? "OWNER" }, baseSession: { tokenHash: "t" } };
  registerAiWorkReadRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => input.absent === true ? undefined : ({
      offered: input.offered ?? true,
      repository: {
        open: async (args: Record<string, unknown>) => { steps.push("audit-and-row"); opens.push(args); return input.opened ?? OPENED; },
        confirm: async () => { steps.push("confirm"); return (input.confirmed ?? "OPEN") as never; },
        readReaders: async () => { steps.push("readers"); return [{ staffId: MEMBER, pseudonym: `staff-${MEMBER.replaceAll("-", "")}`, since: null }]; },
        change: async (args: Record<string, unknown>) => {
          steps.push("change"); changes.push(args);
          if (input.changeFails !== undefined) throw new Error(input.changeFails);
          return { operationId: OPERATION, outcome: "COMPLETED", recordedAt: new Date("2026-12-08T04:00:00.000Z") };
        }
      },
      openSealed: async (args: Readonly<{ runId: string; artifactId: string }>) => {
        decrypted.push(args.artifactId);
        // A decrypt port that fails the test if it is called where nothing may be opened.
        if ((input.decrypt ?? "MAY") === "MUST_NOT") throw new Error("TEST_FAILED: the seal was opened");
        // Called only once the database wrote the opening down.
        if (!steps.includes("audit-and-row")) throw new Error("TEST_FAILED: opened before the audit");
        steps.push(`open ${args.runId} ${args.artifactId}`);
        if (input.decrypt === "GONE") throw Object.assign(new Error("RUN_CONTENT_KEY_UNRESOLVED"), { code: "RUN_CONTENT_KEY_UNRESOLVED" });
        if (input.decrypt === "FAILS") throw Object.assign(new Error("DECRYPT_FAILED"), { code: "CONTENT_AUTHENTICATION_FAILED" });
        if (input.decrypt === "SHAPELESS") return openedReplyOf({ text: REPLY });
        return openedReplyOf({ rawText: REPLY, parseErrorDetail: DETAIL });
      }
    }),
    () => ({
      assertCurrent: async () => { steps.push("session"); if (input.current === false) throw new Error("STAFF_AUTHORITY_INVALID"); },
      requireCapability: async (_authentication: unknown, capability: string) => {
        steps.push("owner");
        if (capability !== "TEAM_GRANT" || input.capable === false) throw new AiWorkReadHttpError(403, "STAFF_REQUEST_REFUSED");
      },
      readActionProof: async () => { steps.push("proof"); return input.proven === false ? null : { proofId: "p", binding: {} }; }
    }) as never,
    () => ({ mutation: async (metadata: Record<string, unknown>) => { steps.push("alert"); alerts.push(metadata); return { schema: "staff-alert-v1", event: metadata.event, operationId: metadata.operationId, envelope: SEALED }; } }) as never,
    () => authentication as never,
    async () => input.locked !== true,
    async (_request, intent) => {
      steps.push("authority"); authorities.push(intent as never);
      if (input.capable === false || authentication.context.designation !== "OWNER") throw new AiWorkReadHttpError(403, "STAFF_REQUEST_REFUSED");
      return { authentication: authentication as never, binding: canonicalAiWorkReaderBinding(intent) };
    });
  const reply = { header: (name: string, value: string) => { headers[name] = value; return reply; } };
  const call = (request: object = {}) => handlers.get("POST /v1/admin/ai-work/:ref/read")!({ params: { ref: REPLY_REF }, query: {}, body: {}, ...request }, reply);
  const readers = () => handlers.get("GET /v1/admin/ai-work/readers")!({ params: {}, query: {} }, reply);
  const give = (request: object = {}) => handlers.get("POST /v1/admin/ai-work/readers/:staffId")!(
    { params: { staffId: MEMBER }, query: {}, body: { operation_id: OPERATION, proof_handle: HANDLE }, ...request }, reply);
  const takeBack = () => handlers.get("DELETE /v1/admin/ai-work/readers/:staffId")!(
    { params: { staffId: MEMBER }, query: {}, body: { operation_id: OPERATION, proof_handle: HANDLE } }, reply);
  return { call, readers, give, takeBack, steps, opens, changes, alerts, authorities, headers, decrypted };
}
const mustNotOpen = (more: World = {}) => world({ decrypt: "MUST_NOT", ...more });

describe("Read this reply: a current staff session, the server's setting, the team tools, then the database", () => {
  it("opens in order: the session, the team tools' alert, the database's rows and audit, then the seal, then the database again", async () => {
    const here = world();
    expect(await here.call()).toEqual(ANSWER);
    expect(AiWorkReadResponseSchema.safeParse(ANSWER).success).toBe(true);
    expect(here.steps).toEqual(["session", "alert", "audit-and-row", `open ${RUN} ${REPLY_REF}`, "confirm"]);
    expect(here.headers["Cache-Control"]).toBe("no-store");
    expect(here.opens).toEqual([expect.objectContaining({ artifactId: REPLY_REF, offered: true, tokenHash: "t",
      operationId: expect.stringMatching(/^[0-9a-f-]{36}$/u), alert: expect.objectContaining({ event: "GRANT" }) })]);
    expect(here.opens[0]).not.toHaveProperty("reason");
    const again = world();
    await again.call(); await again.call();
    expect(new Set(again.opens.map((open) => open.operationId)).size).toBe(2);
  });

  it("asks the database for a member who is not the Owner: whether they may read is the database's to say", async () => {
    const here = world({ designation: "DELEGATED" });
    expect(await here.call()).toEqual(ANSWER);
    expect(here.steps).not.toContain("owner");
  });

  it("the independent alert names the reading by the audit row's own reference, under the operation the database is handed", async () => {
    const here = world();
    await here.call({ params: { ref: REPLY_REF.toUpperCase() } });
    expect(here.alerts).toEqual([{ event: "GRANT", operationId: here.opens[0]!.operationId, keyUserId: "c3000000-0000-4000-8000-000000000003",
      actorStaffId: "d4000000-0000-4000-8000-000000000004", subjectStaffId: "d4000000-0000-4000-8000-000000000004",
      reason: { code: "SECURITY_RESPONSE", ticketRef: `ai-work-read:${REPLY_REF}` } }]);
  });

  it("refuses a staff session that is not current before anything else, and a body that is not empty with 422", async () => {
    const stale = mustNotOpen({ current: false });
    await expect(stale.call()).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(stale.steps).toEqual(["session"]);
    for (const body of [{ reason: "CUT_OFF" }, { more: true }, null, "yes"]) {
      const here = mustNotOpen();
      await expect(here.call({ body }), JSON.stringify(body)).rejects.toMatchObject({ status: 422, code: "STAFF_INPUT_INVALID" });
      expect(here.opens).toEqual([]);
    }
    await expect(mustNotOpen().call({ params: { ref: "not-a-reply" } })).rejects.toMatchObject({ status: 422 });
  });

  it("refuses for everyone while the server does not offer the reading, before the team tools or the database", async () => {
    const here = mustNotOpen({ offered: false });
    await expect(here.call()).rejects.toMatchObject({ status: 409, code: "AI_WORK_READ_NOT_OFFERED" });
    expect(here.steps).toEqual(["session"]);
    expect(here.decrypted).toEqual([]);
  });

  it("waits for the team tools, and an absent service answers 404", async () => {
    const locked = mustNotOpen({ locked: true });
    await expect(locked.call()).rejects.toMatchObject({ status: 503, code: "STAFF_ALERT_UNAVAILABLE" });
    expect(locked.opens).toEqual([]);
    await expect(mustNotOpen({ absent: true }).call()).rejects.toEqual(new AiWorkReadHttpError(404, "NOT_FOUND"));
  });
});

describe("Read this reply: the database's refusals open nothing", () => {
  it("answers each refusal with its own code, and the seal is never opened", async () => {
    const expected = { NOT_OFFERED: [409, "AI_WORK_READ_NOT_OFFERED"], NOT_AI_WORK: [404, "AI_WORK_READ_NOT_FOUND"], ACCOUNT_CLOSED: [409, "AI_WORK_READ_ACCOUNT_CLOSED"],
      CHANGED_HANDS: [409, "AI_WORK_READ_CHANGED_HANDS"], DEBATE_GONE: [409, "AI_WORK_READ_DEBATE_GONE"], TURNED_OFF: [409, "AI_WORK_READ_TURNED_OFF"],
      EXPIRED: [409, "AI_WORK_READ_EXPIRED"] } as const;
    for (const [outcome, [status, code]] of Object.entries(expected)) {
      const here = mustNotOpen({ opened: { outcome } as AiWorkOpenResult });
      await expect(here.call(), outcome).rejects.toMatchObject({ status, code });
      expect(here.steps).not.toContain("confirm");
      expect(here.decrypted).toEqual([]);
    }
    // Every refusal the database can give has a code the page knows.
    expect(Object.values(AI_WORK_READ_REFUSAL_CODES).sort()).toEqual([...AI_WORK_READ_REFUSALS].sort());
  });

  it("a person who turned \"Help us improve\" off while the reply was being opened: the confirmation refuses and nothing is shown", async () => {
    for (const confirmed of ["TURNED_OFF", "ACCOUNT_CLOSED", "CHANGED_HANDS", "DEBATE_GONE", "NOT_OFFERED", "EXPIRED"] as const) {
      const here = world({ confirmed });
      await expect(here.call(), confirmed).rejects.toMatchObject({ status: 409, code: AI_WORK_READ_REFUSAL_CODES[confirmed] });
      expect(here.steps.at(-1)).toBe("confirm");
    }
  });

  it("an erased debate or a lost key answers AI_WORK_READ_DEBATE_GONE; any other failure 503, never a word of the reply", async () => {
    await expect(world({ decrypt: "GONE" }).call()).rejects.toMatchObject({ status: 409, code: "AI_WORK_READ_DEBATE_GONE" });
    const failed = world({ decrypt: "FAILS" });
    await expect(failed.call()).rejects.toEqual(new AiWorkReadHttpError(503, "STAFF_UNAVAILABLE"));
    expect(failed.steps).not.toContain("confirm");
    await expect(world({ decrypt: "SHAPELESS" }).call()).rejects.toMatchObject({ code: "AI_WORK_READ_DEBATE_GONE" });
    expect(sealedReplyGone(Object.assign(new Error("x"), { code: "PRIVATE_CONTENT_ERASED" }))).toBe(true);
    expect(sealedReplyGone(new Error("RUN_CONTENT_KEY_UNRESOLVED"))).toBe(false);
  });

  it("a reply stored before sealing is shown as stored, without opening a seal", async () => {
    const here = mustNotOpen({ opened: { ...OPENED, basis: "FREE", sealed: null, plain: REPLY } as AiWorkOpenResult });
    expect(await here.call()).toEqual({ ...ANSWER, refusal_detail: null, basis: "FREE" });
    expect(here.decrypted).toEqual([]);
  });
});

describe("Who may read AI work: the Owner's list and changes", () => {
  it("the list is the Owner's alone, asked before the database", async () => {
    expect(await world().readers()).toEqual({ members: [{ staff_id: MEMBER, pseudonym: `staff-${MEMBER.replaceAll("-", "")}`, since: null }] });
    for (const refused of [world({ designation: "DELEGATED" }), world({ capable: false })]) {
      await expect(refused.readers()).rejects.toMatchObject({ status: 403 });
      expect(refused.steps).not.toContain("readers");
    }
  });

  it("a gift and a taking back: the Owner's authority and the proof first, then the alert naming the change, then the database", async () => {
    const here = world();
    expect(await here.give()).toEqual({ operation_id: OPERATION, outcome: "COMPLETED", recorded_at: "2026-12-08T04:00:00.000Z" });
    expect(here.steps).toEqual(["authority", "proof", "alert", "change"]);
    expect(here.authorities).toEqual([{ action: "AI_WORK_READER_GIVE", target_staff_id: MEMBER, operation_id: OPERATION }]);
    expect(here.alerts).toEqual([expect.objectContaining({ event: "GRANT", subjectStaffId: MEMBER, reason: { code: "GRANT_CHANGE", ticketRef: "ai-work-reader:give" } })]);
    expect(here.changes).toEqual([expect.objectContaining({ intent: "AI_WORK_READER_GIVE", targetStaffId: MEMBER, operationId: OPERATION })]);
    const back = world();
    await back.takeBack();
    expect(back.alerts[0]).toMatchObject({ reason: { code: "GRANT_CHANGE", ticketRef: "ai-work-reader:take-back" } });
    expect(back.changes[0]).toMatchObject({ intent: "AI_WORK_READER_TAKE_BACK" });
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
    for (const [message, status, code] of [["AI_WORK_READER_ALREADY", 409, "AI_WORK_READER_ALREADY"], ["AI_WORK_READER_NOT_GIVEN", 409, "AI_WORK_READER_NOT_GIVEN"],
      ["STAFF_TARGET_INVALID", 404, "AI_WORK_READER_NOT_A_MEMBER"]] as const) {
      await expect(world({ changeFails: message }).give(), message).rejects.toMatchObject({ status, code });
    }
    await expect(world({ changeFails: "STAFF_PROOF_INVALID" }).give()).rejects.toThrow("STAFF_PROOF_INVALID");
  });

  it("binds the proof to the change, the member and the operation, in the canonical body the database digests", () => {
    const binding = canonicalAiWorkReaderBinding({ action: "AI_WORK_READER_GIVE", target_staff_id: MEMBER, operation_id: OPERATION });
    const body = { action: "TEAM_GRANT", intent: "AI_WORK_READER_GIVE", target_id: MEMBER, expected_revision: 0, operation_id: OPERATION };
    expect(binding).toEqual({ action: "TEAM_GRANT", targetId: MEMBER, expectedRevision: 0, operationId: OPERATION,
      bodySha256: createHash("sha256").update(parseCanonicalRegisterJson(Buffer.from(JSON.stringify(body)))).digest("hex") });
    expect(canonicalAiWorkReaderBinding({ action: "AI_WORK_READER_TAKE_BACK", target_staff_id: MEMBER, operation_id: OPERATION }).bodySha256).not.toBe(binding.bodySha256);
  });
});
