// tests/unit/reply-read-routes.test.ts
// "Read this reply" on the AI problems tab over HTTP, on fake ports: only the Owner; the Owner's reason; the server's setting; the
// team tools; then the database's opening, and only after it the seal is opened and the database asked again. The decrypt port
// fails the test whenever it is called in a case where nothing may be opened, and records the order of every step where it may.
// Each refusal answers its own code; the answer is never cached and holds no more than the reply, the check's words and the status.
// Data is made up.
import { describe, expect, it } from "vitest";
import { REPLY_READ_REFUSALS, ReplyReadRequestSchema } from "@debateai/contract";
import type { ReplyReadOpenResult } from "@debateai/db";
import { REPLY_READ_REFUSAL_CODES, ReplyReadHttpError, openedReplyOf, registerReplyReadRoutes, sealedReplyGone } from "../../apps/api/src/staff/reply-read.js";

const REPLY_REF = "a1000000-0000-4000-8000-000000000001";
const RUN = "b2000000-0000-4000-8000-000000000002";
const SEALED = { v: 1, keyId: "run-content:fixture", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" };
const REPLY = "A reply only a model wrote";
const DETAIL = "The check's own words about it";
const REASON = "The report check keeps refusing";
const OPENED: ReplyReadOpenResult = { outcome: "OPEN", runId: RUN, readAt: "2026-12-08T03:00:00.000Z", sealed: SEALED as never, plain: null, parseStatus: "SCHEMA_FAILED" };

type World = Readonly<{
  designation?: string; capable?: boolean; absent?: boolean; offered?: boolean; locked?: boolean;
  opened?: ReplyReadOpenResult; confirmed?: string; decrypt?: "MAY" | "MUST_NOT" | "GONE" | "FAILS" | "SHAPELESS";
}>;

function world(input: World = {}) {
  const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const steps: string[] = [];
  const opens: Array<Record<string, unknown>> = [];
  const headers: Record<string, string> = {};
  const decrypted: string[] = [];
  const authentication = { context: { userId: "c3000000-0000-4000-8000-000000000003", staffId: "d4000000-0000-4000-8000-000000000004",
    designation: input.designation ?? "OWNER" }, baseSession: { tokenHash: "t" } };
  registerReplyReadRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => input.absent === true ? undefined : ({
      offered: input.offered ?? true,
      repository: {
        open: async (args: Record<string, unknown>) => { steps.push("audit-and-record"); opens.push(args); return input.opened ?? OPENED; },
        confirm: async () => { steps.push("confirm"); return (input.confirmed ?? "OPEN") as never; }
      },
      openSealed: async (args: Readonly<{ runId: string; artifactId: string }>) => {
        decrypted.push(args.artifactId);
        // A decrypt port that fails the test if it is called where nothing may be opened.
        if ((input.decrypt ?? "MAY") === "MUST_NOT") throw new Error("TEST_FAILED: the seal was opened");
        // Called only once the database wrote the opening down.
        if (!steps.includes("audit-and-record")) throw new Error("TEST_FAILED: opened before the audit");
        steps.push(`open ${args.runId} ${args.artifactId}`);
        if (input.decrypt === "GONE") throw Object.assign(new Error("RUN_CONTENT_KEY_UNRESOLVED"), { code: "RUN_CONTENT_KEY_UNRESOLVED" });
        if (input.decrypt === "FAILS") throw Object.assign(new Error("DECRYPT_FAILED"), { code: "CONTENT_AUTHENTICATION_FAILED" });
        if (input.decrypt === "SHAPELESS") return openedReplyOf({ text: REPLY });
        return openedReplyOf({ rawText: REPLY, parseErrorDetail: DETAIL });
      }
    }),
    () => ({ requireCapability: async (_authentication: unknown, capability: string) => {
      steps.push("owner");
      if (capability !== "TEAM_GRANT" || input.capable === false) throw new ReplyReadHttpError(403, "STAFF_REQUEST_REFUSED");
    } }) as never,
    () => ({ mutation: async (metadata: Record<string, unknown>) => { steps.push("alert"); return { schema: "staff-alert-v1", event: metadata.event, operationId: metadata.operationId, envelope: SEALED }; } }) as never,
    () => authentication as never,
    async () => input.locked !== true);
  const reply = { header: (name: string, value: string) => { headers[name] = value; return reply; } };
  const call = (request: object = {}) => handlers.get("POST /v1/admin/ai-problems/replies/:ref/read")!(
    { params: { ref: REPLY_REF }, query: {}, body: { reason: REASON }, ...request }, reply);
  return { call, steps, opens, headers, decrypted };
}
const mustNotOpen = (more: World = {}) => world({ decrypt: "MUST_NOT", ...more });

describe("Read this reply: only the Owner, only with a reason, only while offered", () => {
  it("opens for the Owner in order: the Owner, the reason, the team tools, the database's record and audit row, then the seal, then the database again", async () => {
    const here = world();
    expect(await here.call()).toEqual({ reply: REPLY, refusal_detail: DETAIL, parse_status: "SCHEMA_FAILED" });
    expect(here.steps).toEqual(["owner", "alert", "audit-and-record", `open ${RUN} ${REPLY_REF}`, "confirm"]);
    expect(here.headers["Cache-Control"]).toBe("no-store");
    // The database is handed the reason, a fresh operation, the alert and the server's setting.
    expect(here.opens).toEqual([expect.objectContaining({ artifactId: REPLY_REF, reason: REASON, offered: true, tokenHash: "t",
      operationId: expect.stringMatching(/^[0-9a-f-]{36}$/u), alert: expect.objectContaining({ event: "GRANT" }) })]);
    const again = world();
    await again.call(); await again.call();
    expect(new Set(again.opens.map((open) => open.operationId)).size).toBe(2);
  });

  it("refuses without TEAM_GRANT and for a staff member who is not the Owner, before anything else", async () => {
    for (const refused of [mustNotOpen({ designation: "DELEGATED" }), mustNotOpen({ capable: false })]) {
      await expect(refused.call()).rejects.toMatchObject({ status: 403, code: "STAFF_REQUEST_REFUSED" });
      await expect(refused.call({ body: {} })).rejects.toMatchObject({ status: 403 });
      expect(refused.opens).toEqual([]);
      expect(refused.decrypted).toEqual([]);
      expect(refused.steps.filter((step) => step !== "owner")).toEqual([]);
    }
  });

  it("needs a reason of a few plain words and a reply id; anything else answers 422 and nothing is asked of the database", async () => {
    for (const body of [{}, { reason: "" }, { reason: "no" }, { reason: " padded " }, { reason: "two\nlines" }, { reason: "x".repeat(201) },
      { reason: REASON, more: true }, null]) {
      const here = mustNotOpen();
      await expect(here.call({ body }), JSON.stringify(body)).rejects.toMatchObject({ status: 422, code: "STAFF_INPUT_INVALID" });
      expect(here.opens).toEqual([]);
      expect(here.decrypted).toEqual([]);
    }
    await expect(mustNotOpen().call({ params: { ref: "not-a-reply" } })).rejects.toMatchObject({ status: 422 });
    expect(ReplyReadRequestSchema.safeParse({ reason: "ok!" }).success).toBe(true);
  });

  it("refuses for everyone while the server does not offer the switch, before the team tools or the database", async () => {
    const here = mustNotOpen({ offered: false });
    await expect(here.call()).rejects.toMatchObject({ status: 409, code: "REPLY_READ_NOT_OFFERED" });
    expect(here.steps).toEqual(["owner"]);
    expect(here.decrypted).toEqual([]);
  });

  it("waits for the team tools, and an absent service answers 404", async () => {
    const locked = mustNotOpen({ locked: true });
    await expect(locked.call()).rejects.toMatchObject({ status: 503, code: "STAFF_ALERT_UNAVAILABLE" });
    expect(locked.opens).toEqual([]);
    await expect(mustNotOpen({ absent: true }).call()).rejects.toEqual(new ReplyReadHttpError(404, "NOT_FOUND"));
  });
});

describe("Read this reply: the database's refusals open nothing", () => {
  it("answers each refusal with its own code, and the seal is never opened", async () => {
    const expected = { NOT_ALLOWED: [409, "REPLY_READ_NOT_ALLOWED"], NOT_OFFERED: [409, "REPLY_READ_NOT_OFFERED"], DEBATE_GONE: [409, "REPLY_READ_DEBATE_GONE"],
      NOT_A_PROBLEM: [404, "REPLY_READ_NOT_A_PROBLEM"], ACCOUNT_CLOSED: [409, "REPLY_READ_ACCOUNT_CLOSED"] } as const;
    for (const [outcome, [status, code]] of Object.entries(expected)) {
      const here = mustNotOpen({ opened: { outcome } as ReplyReadOpenResult });
      await expect(here.call(), outcome).rejects.toMatchObject({ status, code });
      expect(here.steps).not.toContain("confirm");
      expect(here.decrypted).toEqual([]);
    }
    // Every refusal the database can give has a code the page knows.
    expect(Object.values(REPLY_READ_REFUSAL_CODES).sort()).toEqual([...REPLY_READ_REFUSALS].sort());
  });

  it("a person who turned the switch off while the reply was being opened: the confirmation refuses and nothing is shown", async () => {
    for (const confirmed of ["NOT_ALLOWED", "ACCOUNT_CLOSED", "DEBATE_GONE", "NOT_OFFERED"] as const) {
      const here = world({ confirmed });
      await expect(here.call(), confirmed).rejects.toMatchObject({ status: 409, code: REPLY_READ_REFUSAL_CODES[confirmed] });
      expect(here.steps.at(-1)).toBe("confirm");
    }
  });

  it("an erased debate or a lost key answers REPLY_READ_DEBATE_GONE; any other failure 503, never a word of the reply", async () => {
    await expect(world({ decrypt: "GONE" }).call()).rejects.toMatchObject({ status: 409, code: "REPLY_READ_DEBATE_GONE" });
    const failed = world({ decrypt: "FAILS" });
    await expect(failed.call()).rejects.toEqual(new ReplyReadHttpError(503, "STAFF_UNAVAILABLE"));
    expect(failed.steps).not.toContain("confirm");
    await expect(world({ decrypt: "SHAPELESS" }).call()).rejects.toMatchObject({ code: "REPLY_READ_DEBATE_GONE" });
    expect(sealedReplyGone(Object.assign(new Error("x"), { code: "PRIVATE_CONTENT_ERASED" }))).toBe(true);
    expect(sealedReplyGone(new Error("RUN_CONTENT_KEY_UNRESOLVED"))).toBe(false);
  });

  it("a reply stored before sealing is shown as stored, without opening a seal", async () => {
    const here = mustNotOpen({ opened: { ...OPENED, sealed: null, plain: REPLY, parseStatus: "PARSE_FAILED" } });
    expect(await here.call()).toEqual({ reply: REPLY, refusal_detail: null, parse_status: "PARSE_FAILED" });
    expect(here.decrypted).toEqual([]);
  });
});
