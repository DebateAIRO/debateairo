// tests/unit/gates-routes.test.ts
// The Owner's spending gates over HTTP, on fake ports: only the Owner, and no gate is asked before that is known; every gate
// is read side by side and one that does not answer is a row that says so; a re-open is checked against the gate's current
// halt before any proof is read, needs the key proof bound to the gate, the halt's time and reason and the operation, uses
// the proof and writes the audit row BEFORE the gate is asked, and then answers the gate's new state, its REOPEN_* code, or
// that it did not answer, without ever asking again. Made-up data; no amount of money anywhere.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePreviewGateState, PREVIEW_GATE_REOPEN_REFUSALS, PreviewGateReopenRefusal, PREVIEW_GATE_UNREACHABLE, type PreviewGateState,
  type PreviewGateStatePort } from "@debateai/providers";
import { GateReopenRefusalSchema, GATE_NAMES } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import { canonicalGateReopenBinding, gateReopenAuditReference, gateReopenBinding, gateStatePortsOf, GatesHttpError, registerGateRoutes, type GateReopenIntent,
  type GatesStaffService } from "../../apps/api/src/staff/gates.js";
import { canonicalRecoveryPermitBinding } from "../../apps/api/src/staff/recovery-permits.js";
import { stubGateState } from "../support/preview-gate-stubs.js";

const OWNER_USER = "a1000000-0000-4000-8000-000000000001";
const OPERATION = "a2000000-0000-4000-8000-000000000002";
const HALTED_AT = "2026-12-06T09:14:03.123456+00:00";
const PROOF = "p".repeat(43);
const state = (raw: Readonly<Record<string, unknown>>): PreviewGateState => {
  const parsed = parsePreviewGateState(raw);
  if (parsed === undefined) throw new Error("FIXTURE_STATE_INVALID");
  return parsed;
};
const haltedRaw = (provider: string, changes: Readonly<Record<string, unknown>> = {}) => stubGateState(provider, {
  state: "halted", reason: "provider_unreachable", halted_at: HALTED_AT, window_open: false,
  reopen: { offered: true, allowed_now: true, refusal: null, used_today: 0, day_limit: 3 }, ...changes
});
const reopenedRaw = (provider: string) => stubGateState(provider, { reopen: { offered: true, allowed_now: false, refusal: "REOPEN_NOT_HALTED", used_today: 1, day_limit: 3 },
  reopens: [{ at: "2026-12-06T09:20:00+00:00", reason: "provider_unreachable" }] });

type Event = readonly unknown[];
/** A gate port that answers `answers.state` and `answers.reopen` (a value, an error to throw, or a pending promise) and logs each call. */
function gate(name: string, events: Event[], answers: Readonly<{ state?: unknown; reopen?: unknown }> = {}): PreviewGateStatePort {
  const answer = (value: unknown) => value instanceof Error ? Promise.reject(value) : value instanceof Promise ? value : Promise.resolve(value);
  return {
    state: async () => { events.push(["state", name]); return answer("state" in answers ? answers.state : state(haltedRaw(name))) as Promise<PreviewGateState>; },
    reopen: async (halt) => { events.push(["reopen", name, halt]); return answer("reopen" in answers ? answers.reopen : state(reopenedRaw(name))) as Promise<PreviewGateState>; }
  };
}

function world(input: Readonly<{ designation?: string; capable?: boolean; absent?: boolean; ports?: GatesStaffService["ports"]; proof?: "matching" | "none";
  recordFails?: Error; events?: Event[] }> = {}) {
  const events = input.events ?? [];
  const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const headers: Record<string, string> = {};
  const authentication = { context: { userId: OWNER_USER, staffId: "s", designation: input.designation ?? "OWNER" }, baseSession: { tokenHash: "t" } };
  const ports = input.ports ?? { anthropic: gate("anthropic", events) };
  const service: GatesStaffService = { ports, repository: { record: async (record) => {
    events.push(["record", record.gate, record.haltedAt, record.reason, record.operationId, record.proof.proofId, record.alertIntent]);
    if (input.recordFails !== undefined) throw input.recordFails;
    return { operationId: record.operationId, outcome: "COMPLETED", recordedAt: new Date("2026-12-06T09:20:00Z") };
  } } };
  // The proof the key ceremony made: for the binding of the request the test meant, unless it says there is none.
  const proven = canonicalGateReopenBinding("anthropic", HALTED_AT, "provider_unreachable", OWNER_USER, OPERATION);
  const access = {
    requireCapability: async (_authentication: unknown, capability: string) => {
      events.push(["authority", capability]);
      if (capability !== "TEAM_GRANT" || input.capable === false) throw new GatesHttpError(403, "STAFF_REQUEST_REFUSED");
    },
    readActionProof: async (_authentication: unknown, handle: string, binding: unknown) => {
      events.push(["proof", handle]);
      return input.proof === "none" || JSON.stringify(binding) !== JSON.stringify(proven) ? null
        : { proofId: "b3000000-0000-4000-8000-000000000003", binding, context: authentication.context };
    }
  };
  const intents = { mutation: async (intent: Readonly<Record<string, unknown>>) => {
    events.push(["alert", intent]);
    return { schema: "staff-alert-v1", event: intent.event, operationId: intent.operationId, envelope: { made: "up" } };
  } };
  // As routes.ts's actionAuthority does for this intent: the Owner first, then the gate asked, then the binding.
  const actionAuthority = async (_request: unknown, intent: GateReopenIntent) => {
    await access.requireCapability(authentication, "TEAM_GRANT");
    if (authentication.context.designation !== "OWNER") throw new GatesHttpError(403, "STAFF_REQUEST_REFUSED");
    return { authentication: authentication as never, binding: await gateReopenBinding(service, authentication as never, intent) };
  };
  registerGateRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => input.absent === true ? undefined : service, () => access as never, () => intents as never, () => authentication as never, actionAuthority as never);
  const reply = { header: (name: string, value: string) => { headers[name] = value; return reply; } };
  const call = (key: string, request: object = {}) => handlers.get(key)!({ params: {}, query: {}, ...request }, reply);
  const reopen = (body: Readonly<Record<string, unknown>> = {}, gateName = "anthropic") => call("POST /v1/admin/gates/:gate/reopen",
    { params: { gate: gateName }, body: { proof_handle: PROOF, operation_id: OPERATION, halted_at: HALTED_AT, reason: "provider_unreachable", ...body } });
  return { call, reopen, events, headers };
}

describe("every gate's state, for the Owner", () => {
  it("reads every gate the site has a socket for, side by side, in the tab's order, never cached", async () => {
    const events: Event[] = [];
    const here = world({ events, ports: { nanogpt: gate("nanogpt", events, { state: state(stubGateState("nanogpt")) }),
      deepinfra: gate("deepinfra", events, { state: state(stubGateState("deepinfra")) }), anthropic: gate("anthropic", events) } });
    const page = await here.call("GET /v1/admin/gates") as { gates: { gate: string; reachable: boolean; state?: string }[] };
    expect(page.gates.map((row) => [row.gate, row.reachable, row.state])).toEqual([["deepinfra", true, "active"], ["anthropic", true, "halted"], ["nanogpt", true, "active"]]);
    expect(here.headers["Cache-Control"]).toBe("no-store");
    // The Owner first, then the gates; nothing is written for a read.
    expect(events[0]).toEqual(["authority", "TEAM_GRANT"]);
    expect(events.filter((event) => event[0] === "record" || event[0] === "alert")).toEqual([]);
  });

  it("names the gates whose program does not clear its own count, for no debate waits in line while one of them answers", async () => {
    const newer = { ...state(stubGateState("anthropic")), trials: { clearsFrom: 1 } } as unknown as PreviewGateState;
    const read = async (ports: GatesStaffService["ports"]) => (await world({ ports }).call("GET /v1/admin/gates") as { waiting_off?: string[] }).waiting_off;
    const older = gate("deepinfra", [], { state: state(stubGateState("deepinfra")) });
    expect(await read({ deepinfra: older, anthropic: gate("anthropic", [], { state: newer }) })).toEqual(["deepinfra"]);
    expect(await read({ anthropic: gate("anthropic", [], { state: newer }) })).toBeUndefined();
    // One that does not answer switches nothing off, nor one whose socket answers as another gate.
    expect(await read({ deepinfra: gate("deepinfra", [], { state: new Error("made-up silence") }), nanogpt: older, anthropic: gate("anthropic", [], { state: newer }) })).toBeUndefined();
  });

  it("says when a halted gate next tries its vendor by itself, and nothing of it for a gate that waits for a person or does not say", async () => {
    const trials = (changes: object) => ({ holdingBack: false, waiting: true, nextAt: "2026-12-06T09:16:03+00:00", asked: 0, lastAt: null, lastResult: null, today: 0, reopened: [], ...changes });
    const nextTry = async (changes: object | null) => {
      const answer = { ...state(haltedRaw("anthropic")), ...(changes === null ? {} : { trials: trials(changes) }) };
      const page = await world({ ports: { anthropic: gate("anthropic", [], { state: answer }) } }).call("GET /v1/admin/gates") as { gates: { next_try_at?: string }[] };
      return "next_try_at" in page.gates[0]! ? page.gates[0].next_try_at : "absent";
    };
    expect(await nextTry({})).toBe("2026-12-06T09:16:03+00:00");
    expect(await nextTry({ waiting: false })).toBe("absent");
    expect(await nextTry({ waiting: false, nextAt: null })).toBe("absent");
    expect(await nextTry(null)).toBe("absent");
  });

  it("asks a gate for its details, where its next try is, only when told to: the other readers of the count ask as before", async () => {
    const asked: unknown[] = [];
    const folder = mkdtempSync(join(tmpdir(), "gates-")), socket = join(folder, "g.sock");
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk: Buffer) => { body += chunk.toString(); }).on("end", () => {
        asked.push(JSON.parse(body));
        response.writeHead(500).end("{}");
      });
    });
    await new Promise<void>((listening) => server.listen(socket, listening));
    try {
      const settings = { budget_socket: socket, scope_id: "made-up-scope" } as never;
      for (const ports of [gateStatePortsOf(settings, { details: true }), gateStatePortsOf(settings)]) {
        await expect(ports.deepinfra!.state()).rejects.toMatchObject({ code: PREVIEW_GATE_UNREACHABLE });
      }
      expect(asked).toEqual([{ scope_id: "made-up-scope", details: true }, { scope_id: "made-up-scope" }]);
      // The tab's own ports ask for them.
      expect(readFileSync(new URL("../../apps/api/src/main.ts", import.meta.url), "utf8")).toContain("gates: { ports: gateStatePortsOf(previewGate, { details: true })");
    } finally {
      await new Promise((closed) => server.close(closed));
      rmSync(folder, { recursive: true });
    }
  });

  it("one gate that does not answer, answers late, or answers as another gate never fails the page: it is a row that says so", async () => {
    const events: Event[] = [];
    const silent = new TypedDomainError(PREVIEW_GATE_UNREACHABLE, "made-up silence");
    const page = await world({ events, ports: {
      deepinfra: gate("deepinfra", events, { state: silent }),
      anthropic: gate("anthropic", events),
      perplexity: gate("perplexity", events, { state: state(stubGateState("nanogpt")) }),
      nanogpt: gate("nanogpt", events, { state: new Error("anything at all") })
    } }).call("GET /v1/admin/gates") as { gates: unknown[] };
    expect(page.gates).toEqual([{ gate: "deepinfra", reachable: false }, expect.objectContaining({ gate: "anthropic", reachable: true }),
      { gate: "perplexity", reachable: false }, { gate: "nanogpt", reachable: false }]);
  });

  it("only the Owner, and no gate is asked for anyone else; off the preview the route answers 404", async () => {
    for (const refused of [world({ designation: "MEMBER" }), world({ capable: false })]) {
      await expect(refused.call("GET /v1/admin/gates")).rejects.toMatchObject({ status: 403, code: "STAFF_REQUEST_REFUSED" });
      await expect(refused.reopen()).rejects.toMatchObject({ status: 403 });
      expect(refused.events.filter((event) => event[0] !== "authority")).toEqual([]);
    }
    await expect(world({ absent: true }).call("GET /v1/admin/gates")).rejects.toEqual(new GatesHttpError(404, "NOT_FOUND"));
  });
});

describe("a re-open", () => {
  it("checks the halt, reads the proof, writes the audit row and only then asks the gate, once; the answer is the gate's new state", async () => {
    const here = world();
    const answer = await here.reopen() as { gate: string; state: string; reopen: { used_today: number } };
    expect(answer).toMatchObject({ gate: "anthropic", reachable: true, state: "active", reopen: { used_today: 1 } });
    expect(here.headers["Cache-Control"]).toBe("no-store");
    expect(here.events.map((event) => event[0])).toEqual(["authority", "state", "proof", "alert", "record", "reopen"]);
    const alert = here.events.find((event) => event[0] === "alert")![1];
    expect(alert).toEqual({ event: "GRANT", operationId: OPERATION, keyUserId: OWNER_USER, actorStaffId: "s", subjectStaffId: "s",
      reason: { code: "SECURITY_RESPONSE", ticketRef: "gate-reopen:anthropic" } });
    expect(here.events.find((event) => event[0] === "record")!.slice(1, 5)).toEqual(["anthropic", HALTED_AT, "provider_unreachable", OPERATION]);
    expect(here.events.find((event) => event[0] === "reopen")).toEqual(["reopen", "anthropic", { haltedAt: HALTED_AT, reason: "provider_unreachable" }]);
    expect(gateReopenAuditReference("nanogpt")).toBe("gate-reopen:nanogpt");
  });

  it("needs the proof: without one nothing is written and the gate is not asked", async () => {
    const here = world({ proof: "none" });
    await expect(here.reopen()).rejects.toMatchObject({ status: 403, code: "STAFF_REQUEST_REFUSED" });
    expect(here.events.map((event) => event[0])).toEqual(["authority", "state", "proof"]);
  });

  it("the proof is bound to the gate, the halt's time and reason and the operation: each one changed binds another digest", () => {
    const bound = canonicalGateReopenBinding("anthropic", HALTED_AT, "provider_unreachable", OWNER_USER, OPERATION);
    expect(bound).toMatchObject({ action: "TEAM_GRANT", targetId: OWNER_USER, expectedRevision: 0, operationId: OPERATION });
    const others = [
      canonicalGateReopenBinding("deepinfra", HALTED_AT, "provider_unreachable", OWNER_USER, OPERATION),
      canonicalGateReopenBinding("anthropic", "2026-12-06T09:14:03.123457+00:00", "provider_unreachable", OWNER_USER, OPERATION),
      canonicalGateReopenBinding("anthropic", HALTED_AT, "operator_stop", OWNER_USER, OPERATION),
      canonicalGateReopenBinding("anthropic", HALTED_AT, "provider_unreachable", OWNER_USER, "a2000000-0000-4000-8000-000000000009"),
      canonicalGateReopenBinding("anthropic", HALTED_AT, "provider_unreachable", "a1000000-0000-4000-8000-000000000009", OPERATION),
      // 0188's decision under the same action, target, revision and operation never matches.
      canonicalRecoveryPermitBinding("RECOVERY_PERMIT_APPROVE", OWNER_USER, OPERATION, 1, OPERATION)
    ];
    for (const other of others) expect(other.bodySha256).not.toBe(bound.bodySha256);
    expect(new Set(others.map((other) => other.bodySha256)).size).toBe(others.length);
  });

  it("a proof made for another gate, reason or operation is refused, and nothing is written", async () => {
    const asked = [
      { gate: "nanogpt", body: {} },
      { gate: "anthropic", body: { reason: "operator_stop" } },
      { gate: "anthropic", body: { operation_id: "a2000000-0000-4000-8000-000000000009" } }
    ];
    for (const { gate: name, body } of asked) {
      const events: Event[] = [];
      // Each gate is halted exactly as the request says, so only the proof can refuse it.
      const raw = haltedRaw(name, "reason" in body ? { reason: body.reason } : {});
      const here = world({ events, ports: { [name]: gate(name, events, { state: state(raw) }) } });
      await expect(here.reopen(body, name)).rejects.toMatchObject({ status: 403 });
      expect(events.some((event) => event[0] === "record" || event[0] === "reopen"), JSON.stringify(body)).toBe(false);
    }
  });

  it("a gate that is not halted, whose halt changed, or that would refuse now, is refused with its code before any proof is read", async () => {
    const cases: readonly (readonly [Readonly<Record<string, unknown>>, Readonly<Record<string, unknown>>, string])[] = [
      [stubGateState("anthropic"), {}, "REOPEN_NOT_HALTED"],
      [haltedRaw("anthropic", { halted_at: "2026-12-06T10:00:00+00:00" }), {}, "REOPEN_HALT_CHANGED"],
      [haltedRaw("anthropic"), { reason: "operator_stop" }, "REOPEN_HALT_CHANGED"],
      [haltedRaw("anthropic", { reopen: { offered: true, allowed_now: false, refusal: "REOPEN_DAY_LIMIT_REACHED", used_today: 3, day_limit: 3 } }), {}, "REOPEN_DAY_LIMIT_REACHED"],
      [haltedRaw("anthropic", { reason: "charge_overrun", reopen: { offered: true, allowed_now: false, refusal: "REOPEN_REASON_NOT_ALLOWED", used_today: 0, day_limit: 3 } }),
        { reason: "charge_overrun" }, "REOPEN_REASON_NOT_ALLOWED"]
    ];
    for (const [raw, body, code] of cases) {
      const events: Event[] = [];
      const here = world({ events, ports: { anthropic: gate("anthropic", events, { state: state(raw) }) } });
      await expect(here.reopen(body)).rejects.toEqual(new GatesHttpError(409, code));
      expect(events.map((event) => event[0])).toEqual(["authority", "state"]);
    }
    // A gate that does not answer the check, a gate with no socket, and a name that is no gate.
    const silent = world({ ports: { anthropic: gate("anthropic", [], { state: new TypedDomainError(PREVIEW_GATE_UNREACHABLE, "made-up silence") }) } });
    await expect(silent.reopen()).rejects.toEqual(new GatesHttpError(503, "GATE_DID_NOT_ANSWER"));
    await expect(world({ ports: {} }).reopen()).rejects.toEqual(new GatesHttpError(404, "NOT_FOUND"));
    await expect(world().reopen({}, "google")).rejects.toMatchObject({ status: 422, code: "STAFF_INPUT_INVALID" });
    // OpenAI's gate is a gate: with no socket here it is simply not found.
    await expect(world().reopen({}, "openai")).rejects.toEqual(new GatesHttpError(404, "NOT_FOUND"));
  });

  it("after the audit row, the gate's refusal is its own code and a gate that does not answer says so; neither is asked again", async () => {
    const refusing: Event[] = [];
    const refused = world({ events: refusing, ports: { anthropic: gate("anthropic", refusing, { reopen: new PreviewGateReopenRefusal("REOPEN_DAY_LIMIT_REACHED") }) } });
    await expect(refused.reopen()).rejects.toEqual(new GatesHttpError(409, "REOPEN_DAY_LIMIT_REACHED"));
    expect(refusing.map((event) => event[0])).toEqual(["authority", "state", "proof", "alert", "record", "reopen"]);
    for (const failure of [new TypedDomainError(PREVIEW_GATE_UNREACHABLE, "made-up silence"), new Error("anything at all"), state(stubGateState("nanogpt"))]) {
      const events: Event[] = [];
      const here = world({ events, ports: { anthropic: gate("anthropic", events, { reopen: failure }) } });
      await expect(here.reopen()).rejects.toEqual(new GatesHttpError(503, "GATE_DID_NOT_ANSWER"));
      expect(events.filter((event) => event[0] === "reopen")).toHaveLength(1);
      expect(events.filter((event) => event[0] === "record")).toHaveLength(1);
    }
  });

  it("when the audit row cannot be written the gate is never asked", async () => {
    const here = world({ recordFails: Object.assign(new Error("STAFF_PROOF_INVALID"), { code: "42501" }) });
    await expect(here.reopen()).rejects.toThrow("STAFF_PROOF_INVALID");
    expect(here.events.map((event) => event[0])).toEqual(["authority", "state", "proof", "alert", "record"]);
  });

  it("the page knows every refusal code the port knows, and the gates in the tab's order", () => {
    expect([...PREVIEW_GATE_REOPEN_REFUSALS]).toEqual(GateReopenRefusalSchema.options);
    expect([...GATE_NAMES]).toEqual(["deepinfra", "anthropic", "perplexity", "nanogpt", "openai"]);
  });

  it("refuses a body that is not exactly the re-open's", async () => {
    for (const body of [{ halted_at: "yesterday" }, { reason: "Provider Down" }, { proof_handle: "short" }, { extra: true }]) {
      await expect(world().reopen(body)).rejects.toMatchObject({ status: 422, code: "STAFF_INPUT_INVALID" });
    }
  });
});
