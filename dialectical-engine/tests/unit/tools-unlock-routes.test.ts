// tests/unit/tools-unlock-routes.test.ts
// The key touch unlocks the team tools (migration 0245) over HTTP, on fakes: without the server's request service both routes
// answer 404 and nothing is read or asked; the lock reads LOCKED, UNLOCKING or UNLOCKED (until when, for an hour asked this way);
// an ask writes the database's note only while the tools are locked, then wakes root's service once, and every refusal has its
// own code. The port to root's socket reads one strict line and tries again only when the socket closed with no answer. The
// note's audit row and alert are written only once the alert proof is fresh, sealed for the member who touched the key.
import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolsUnlockStateSchema } from "@debateai/contract";
import { createToolsUnlockSocketPoke, registerToolsUnlockRoutes, TOOLS_UNLOCK_AUDIT_REFERENCE, TOOLS_UNLOCK, ToolsUnlockAlertRecorder,
  toolsUnlockAnswerOf, toolsUnlockDatabaseDown, ToolsUnlockHttpError, type ToolsUnlockAnswer, type ToolsUnlockStaffService } from "../../apps/api/src/staff/tools-unlock.js";
import { staffAuthorizationPolicyInventory, typedReasonTakesSiteReference } from "../../apps/api/src/staff/routes.js";

const NOW = new Date("2026-12-09T10:00:00.000Z");
const MINUTE = 60_000;
type Event = readonly unknown[];
type Standing = Readonly<{ pending: boolean; startedAt: Date | null; until: Date | null; usedToday: number; dayLimit: number; now: Date }>;
const standing = (change: Partial<Standing> = {}): Standing => ({ pending: false, startedAt: null, until: null, usedToday: 0, dayLimit: 10, now: NOW, ...change });
const pgRefusal = (message: string) => Object.assign(new Error(message), { code: "P0001" });

function world(input: Readonly<{ absent?: boolean; ready?: boolean | (() => boolean); standing?: Standing | (() => Standing); requested?: "REQUESTED" | "PENDING" | "STARTING" | Error;
  answer?: ToolsUnlockAnswer; current?: Error }> = {}) {
  const events: Event[] = [];
  const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const headers: Record<string, string> = {};
  const authentication = { context: { userId: "u", staffId: "s", designation: "DELEGATED" }, baseSession: { tokenHash: "sha256:t" } };
  const service: ToolsUnlockStaffService = {
    repository: {
      request: async (context, tokenHash) => {
        events.push(["request", context, tokenHash]);
        const requested = input.requested ?? "REQUESTED";
        if (requested instanceof Error) throw requested;
        return requested;
      },
      read: async (context, tokenHash) => {
        events.push(["read", context, tokenHash]);
        const value = input.standing ?? standing();
        return typeof value === "function" ? value() : value;
      }
    },
    poke: async () => { events.push(["poke"]); return input.answer ?? { outcome: "STARTED" }; }
  };
  const access = { assertCurrent: async () => { events.push(["current"]); if (input.current !== undefined) throw input.current; } };
  const ready = async () => { events.push(["ready"]); const value = input.ready ?? false; return typeof value === "function" ? value() : value; };
  registerToolsUnlockRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => input.absent === true ? undefined : service, () => access as never, () => authentication as never, ready);
  const reply = { header: (name: string, value: string) => { headers[name] = value; return reply; } };
  const call = (key: string, request: object = {}) => handlers.get(key)!({ params: {}, query: {}, ...request }, reply);
  return { read: () => call("GET /v1/admin/tools-unlock"), ask: (body: unknown = {}) => call("POST /v1/admin/tools-unlock", { body }), events, headers, authentication };
}

describe("without the server's request service the page is as before", () => {
  it("both routes answer 404 and nothing is read, written or asked", async () => {
    const off = world({ absent: true });
    await expect(off.read()).rejects.toEqual(new ToolsUnlockHttpError(404, "NOT_FOUND"));
    await expect(off.ask()).rejects.toEqual(new ToolsUnlockHttpError(404, "NOT_FOUND"));
    expect(off.events).toEqual([]);
  });

  it("the routes are staff routes of the policy inventory, read and ask, for any member with a current staff session", () => {
    expect(staffAuthorizationPolicyInventory.filter((policy) => policy.route.endsWith("/v1/admin/tools-unlock"))).toEqual([
      { route: "GET /v1/admin/tools-unlock", auth: "staff", resource: "staff-self", action: "tools-unlock-read" },
      { route: "POST /v1/admin/tools-unlock", auth: "staff", resource: "staff-self", action: "tools-unlock-request" }
    ]);
  });
});

describe("the lock as the page reads it", () => {
  it("locked, being unlocked (a note waits, or root took one moments ago), and unlocked until the end of an hour asked this way", async () => {
    expect(await world().read()).toEqual({ state: "LOCKED", until: null, used_today: 0, day_limit: 10 });
    expect(await world({ standing: standing({ pending: true }) }).read()).toMatchObject({ state: "UNLOCKING", until: null });
    expect(await world({ standing: standing({ startedAt: new Date(NOW.getTime() - MINUTE) }) }).read()).toMatchObject({ state: "UNLOCKING" });
    const until = new Date(NOW.getTime() + 40 * MINUTE);
    const unlocked = world({ ready: true, standing: standing({ until, usedToday: 3 }) });
    expect(await unlocked.read()).toEqual({ state: "UNLOCKED", until: until.toISOString(), used_today: 3, day_limit: 10 });
    expect(unlocked.headers["Cache-Control"]).toBe("no-store");
    // The staff session is checked before anything is read, and the read names the member's own context and session.
    expect(unlocked.events[0]).toEqual(["current"]);
    expect(unlocked.events).toContainEqual(["read", unlocked.authentication.context, "sha256:t"]);
  });

  it("an hour started by hand shows as unlocked with no end, and a note's hour that is over is never shown as its end", async () => {
    expect(await world({ ready: true }).read()).toMatchObject({ state: "UNLOCKED", until: null });
    expect(await world({ ready: true, standing: standing({ until: NOW }) }).read()).toMatchObject({ state: "UNLOCKED", until: null });
    // Not ready: a note's hour still ahead does not make it unlocked.
    expect(await world({ standing: standing({ until: new Date(NOW.getTime() + MINUTE) }) }).read()).toMatchObject({ state: "LOCKED" });
  });

  it("every answer is the contract's", async () => {
    for (const here of [world(), world({ ready: true, standing: standing({ until: new Date(NOW.getTime() + MINUTE) }) }), world({ standing: standing({ pending: true }) })])
      expect(ToolsUnlockStateSchema.safeParse(await here.read()).success).toBe(true);
  });
});

describe("the ask after a key touch", () => {
  it("while locked: the database writes the note, root is woken once, and the page reads it being unlocked", async () => {
    let woken = false;
    const here = world({ answer: { outcome: "STARTED" }, standing: () => standing({ pending: !woken }) });
    const answer = await here.ask();
    woken = true;
    expect(answer).toMatchObject({ state: "UNLOCKING" });
    expect(here.events.map((event) => event[0])).toEqual(["current", "ready", "request", "poke", "ready", "read"]);
    expect(here.events).toContainEqual(["request", here.authentication.context, "sha256:t"]);
  });

  it("already unlocked: nothing is asked and root is not woken", async () => {
    const here = world({ ready: true });
    expect(await here.ask()).toMatchObject({ state: "UNLOCKED" });
    expect(here.events.filter((event) => event[0] === "request" || event[0] === "poke")).toEqual([]);
  });

  it("an hour root took a note for is starting: root is not woken again; a note that already waits wakes it once more", async () => {
    const starting = world({ requested: "STARTING", standing: standing({ startedAt: NOW }) });
    expect(await starting.ask()).toMatchObject({ state: "UNLOCKING" });
    expect(starting.events.filter((event) => event[0] === "poke")).toEqual([]);
    const pending = world({ requested: "PENDING", standing: standing({ pending: true }) });
    await pending.ask();
    expect(pending.events.filter((event) => event[0] === "poke")).toHaveLength(1);
  });

  it("a key touch older than the database allows is 409 TOOLS_UNLOCK_TOUCH_STALE, the day's limit 429, and root is not woken", async () => {
    const stale = world({ requested: pgRefusal("TOOLS_UNLOCK_TOUCH_STALE") });
    await expect(stale.ask()).rejects.toEqual(new ToolsUnlockHttpError(409, "TOOLS_UNLOCK_TOUCH_STALE"));
    const limit = world({ requested: pgRefusal("TOOLS_UNLOCK_DAY_LIMIT") });
    await expect(limit.ask()).rejects.toEqual(new ToolsUnlockHttpError(429, "TOOLS_UNLOCK_DAY_LIMIT"));
    for (const here of [stale, limit]) expect(here.events.filter((event) => event[0] === "poke")).toEqual([]);
    // Any other refusal of the database stays the staff routes' own (their wrapper answers it).
    const other = Object.assign(new Error("STAFF_AUTHORITY_INVALID"), { code: "42501" });
    await expect(world({ requested: other }).ask()).rejects.toBe(other);
  });

  it("root's refusal: its day's limit is 429, any other refusal or no answer is 503 TOOLS_UNLOCK_UNAVAILABLE", async () => {
    await expect(world({ answer: { outcome: "REFUSED", code: "DAY_LIMIT" } }).ask()).rejects.toEqual(new ToolsUnlockHttpError(429, "TOOLS_UNLOCK_DAY_LIMIT"));
    for (const answer of [{ outcome: "REFUSED", code: "NO_REQUEST" }, { outcome: "REFUSED", code: "START_FAILED" }, { outcome: "UNREACHABLE" }] as const)
      await expect(world({ answer }).ask()).rejects.toEqual(new ToolsUnlockHttpError(503, "TOOLS_UNLOCK_UNAVAILABLE"));
    // Already running is fine: the page reads the lock again.
    expect(await world({ answer: { outcome: "RUNNING" }, standing: standing({ pending: true }) }).ask()).toMatchObject({ state: "UNLOCKING" });
  });

  it("the ask names nothing, and a staff session that is not current writes nothing", async () => {
    const extra = world();
    await expect(extra.ask({ staff_id: "someone else" })).rejects.toEqual(new ToolsUnlockHttpError(422, "STAFF_INPUT_INVALID"));
    expect(extra.events).toEqual([]);
    const ended = new Error("STAFF_AUTHORITY_INVALID");
    const gone = world({ current: ended });
    await expect(gone.ask()).rejects.toBe(ended);
    await expect(gone.read()).rejects.toBe(ended);
    expect(gone.events.filter((event) => event[0] !== "current")).toEqual([]);
  });
});

describe("a database that does not answer is the server's fault, never the person's", () => {
  it("the read's and the ask's outages are 503 STAFF_UNAVAILABLE; the database's own refusals keep their answers", async () => {
    const outages = [new Error("AUTHORITY_CHECK_UNAVAILABLE"), Object.assign(new Error("terminating connection"), { code: "57P01" }),
      Object.assign(new Error("connection failure"), { code: "08006" }), Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
      Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" })];
    for (const outage of outages) {
      await expect(world({ requested: outage }).ask(), outage.message).rejects.toEqual(new ToolsUnlockHttpError(503, "STAFF_UNAVAILABLE"));
      await expect(world({ standing: () => { throw outage; } }).read(), outage.message).rejects.toEqual(new ToolsUnlockHttpError(503, "STAFF_UNAVAILABLE"));
      expect(toolsUnlockDatabaseDown(outage)).toBe(true);
    }
    const refused = Object.assign(new Error("STAFF_AUTHORITY_INVALID"), { code: "42501" });
    expect(toolsUnlockDatabaseDown(refused)).toBe(false);
    await expect(world({ requested: refused }).ask()).rejects.toBe(refused);
    await expect(world({ requested: pgRefusal("TOOLS_UNLOCK_TOUCH_STALE") }).ask()).rejects.toEqual(new ToolsUnlockHttpError(409, "TOOLS_UNLOCK_TOUCH_STALE"));
  });
});

describe("a reason a person types never takes the site's own reference", () => {
  it("the one check every typed reason passes refuses team-tools-unlock exactly, and nothing else", () => {
    expect(typedReasonTakesSiteReference({ action: "TEAM_GRANT", reason: { code: "GRANT_CHANGE", ticket_ref: TOOLS_UNLOCK_AUDIT_REFERENCE } })).toBe(true);
    for (const intent of [{ action: "TEAM_GRANT", reason: { code: "GRANT_CHANGE", ticket_ref: "ticket-42" } }, { action: "TEAM_GRANT", reason: { code: "GRANT_CHANGE" } },
      { action: "GATE_REOPEN", reason: "provider_unreachable" }, { action: "TEAM_GRANT" }, null])
      expect(typedReasonTakesSiteReference(intent), JSON.stringify(intent)).toBe(false);
  });
});

describe("root's one line", () => {
  it("is read strictly: the three shapes, nothing more", () => {
    expect(toolsUnlockAnswerOf('{"outcome":"STARTED"}')).toEqual({ outcome: "STARTED" });
    expect(toolsUnlockAnswerOf('{"outcome":"RUNNING"}')).toEqual({ outcome: "RUNNING" });
    expect(toolsUnlockAnswerOf('{"outcome":"REFUSED","code":"DAY_LIMIT"}')).toEqual({ outcome: "REFUSED", code: "DAY_LIMIT" });
    for (const line of ["", "STARTED", "{}", '{"outcome":"STARTED","until":"later"}', '{"outcome":"REFUSED"}', '{"outcome":"REFUSED","code":"no such code!"}',
      '{"outcome":"OPEN"}', "[]", "null"])
      expect(toolsUnlockAnswerOf(line), line).toEqual({ outcome: "UNREACHABLE" });
  });
});

describe("the port to root's socket", () => {
  const folder = mkdtempSync(join(tmpdir(), "tools-unlock-"));
  let count = 0;
  /** A socket on this machine that answers each connection with `answers[n]` (a line, null to close at once, or "silent"). */
  async function root(answers: readonly (string | null | "silent")[]): Promise<{ path: string; server: Server; received: string[] }> {
    const path = join(folder, `s${++count}.sock`), received: string[] = [];
    let at = 0;
    const server = createServer((socket: Socket) => {
      const answer = answers[Math.min(at++, answers.length - 1)];
      socket.on("data", (chunk) => received.push(chunk.toString("utf8")));
      if (answer === null) { socket.destroy(); return; }
      if (answer === "silent") return;
      socket.end(`${answer}\n`);
    });
    await new Promise<void>((resolve) => server.listen(path, resolve));
    return { path, server, received };
  }

  it("one connection, one line back", async () => {
    const here = await root(['{"outcome":"STARTED"}']);
    expect(await createToolsUnlockSocketPoke(here.path, { spacingMs: 10 })()).toEqual({ outcome: "STARTED" });
    here.server.close();
  });

  it("a connection closed with no answer (root busy with another) is tried again, at most three times in all", async () => {
    const busyOnce = await root([null, '{"outcome":"RUNNING"}']);
    expect(await createToolsUnlockSocketPoke(busyOnce.path, { spacingMs: 10 })()).toEqual({ outcome: "RUNNING" });
    busyOnce.server.close();
    const busy = await root([null]);
    let connections = 0;
    busy.server.on("connection", () => { connections++; });
    expect(await createToolsUnlockSocketPoke(busy.path, { spacingMs: 10 })()).toEqual({ outcome: "UNREACHABLE" });
    expect(connections).toBe(3);
    busy.server.close();
  });

  it("no socket is no answer at once, a garbled line is no answer, and a silent root is no answer within the time limit", async () => {
    expect(await createToolsUnlockSocketPoke(join(folder, "missing.sock"), { spacingMs: 10 })()).toEqual({ outcome: "UNREACHABLE" });
    const garbled = await root(["yes, started"]);
    expect(await createToolsUnlockSocketPoke(garbled.path, { spacingMs: 10 })()).toEqual({ outcome: "UNREACHABLE" });
    garbled.server.close();
    const silent = await root(["silent"]);
    const started = Date.now();
    expect(await createToolsUnlockSocketPoke(silent.path, { timeoutMs: 200, spacingMs: 10 })()).toEqual({ outcome: "UNREACHABLE" });
    expect(Date.now() - started).toBeLessThan(2_000);
    silent.server.close();
  });
});

describe("the note's audit row and alert, once the hour has started", () => {
  const NOTE = { requestId: "a1000000-0000-4000-8000-000000000001", operationId: "b2000000-0000-4000-8000-000000000002",
    staffId: "c3000000-0000-4000-8000-000000000003", userId: "d4000000-0000-4000-8000-000000000004" };
  function recorder(input: Readonly<{ notes?: readonly typeof NOTE[]; ready?: boolean; recorded?: "RECORDED" | "ALREADY" | Error; unreadable?: boolean }> = {}) {
    const events: Event[] = [], lines: string[] = [];
    const value = new ToolsUnlockAlertRecorder({
      repository: {
        readUnalerted: async (limit) => { events.push(["unalerted", limit]); if (input.unreadable) throw new Error("down"); return input.notes ?? [NOTE]; },
        recordAlert: async (requestId, alert) => {
          events.push(["record", requestId, alert]);
          if (input.recorded instanceof Error) throw input.recorded;
          return input.recorded ?? "RECORDED";
        }
      },
      intents: { mutation: async (metadata) => { events.push(["seal", metadata]); return { schema: "staff-alert-v1", event: metadata.event, operationId: metadata.operationId, envelope: { made: "up" } } as never; } },
      readiness: async () => { events.push(["ready"]); return input.ready === false ? "UNAVAILABLE" : "READY"; },
      logEvent: (line) => lines.push(line)
    });
    return { value, events, lines };
  }

  it("seals the alert for the member who touched the key: GRANT, SECURITY_RESPONSE, the unlock's reference, the note's operation", async () => {
    const here = recorder();
    expect(await here.value.record()).toBe(1);
    // As many as the database offers at once and root takes in a day, so notes that cannot be written never hold an older one back.
    expect(here.events[0]).toEqual(["unalerted", 10]);
    expect(here.events[1]).toEqual(["ready"]);
    expect(here.events[2]).toEqual(["seal", { event: "GRANT", operationId: NOTE.operationId, keyUserId: NOTE.userId, actorStaffId: NOTE.staffId,
      subjectStaffId: NOTE.staffId, reason: { code: "SECURITY_RESPONSE", ticketRef: TOOLS_UNLOCK_AUDIT_REFERENCE } }]);
    expect(here.events[3]).toMatchObject(["record", NOTE.requestId, { event: "GRANT", operationId: NOTE.operationId }]);
    expect(TOOLS_UNLOCK_AUDIT_REFERENCE).toBe("team-tools-unlock");
  });

  it("while locked nothing is sealed or written; with no note the proof is not even read", async () => {
    const locked = recorder({ ready: false });
    expect(await locked.value.record()).toBe(0);
    expect(locked.events.map((event) => event[0])).toEqual(["unalerted", "ready"]);
    const none = recorder({ notes: [] });
    expect(await none.value.record()).toBe(0);
    expect(none.events.map((event) => event[0])).toEqual(["unalerted"]);
  });

  it("a note that cannot be written is logged with no id and the others go on; one already written is not counted", async () => {
    const failing = recorder({ notes: [NOTE, { ...NOTE, requestId: "e5000000-0000-4000-8000-000000000005" }], recorded: new Error("STAFF_ALERT_UNAVAILABLE") });
    expect(await failing.value.record()).toBe(0);
    expect(failing.events.filter((event) => event[0] === "record")).toHaveLength(2);
    expect(failing.lines).toEqual([JSON.stringify({ event: "api.staff.tools_unlock_alert_failed", reason: "NOT_RECORDED" }),
      JSON.stringify({ event: "api.staff.tools_unlock_alert_failed", reason: "NOT_RECORDED" })]);
    for (const line of failing.lines) for (const id of Object.values(NOTE)) expect(line).not.toContain(id);
    expect(await recorder({ recorded: "ALREADY" }).value.record()).toBe(0);
    const unreadable = recorder({ unreadable: true });
    expect(await unreadable.value.record()).toBe(0);
    expect(unreadable.lines).toEqual([JSON.stringify({ event: "api.staff.tools_unlock_alert_failed", reason: "UNREADABLE" })]);
  });
});

describe("one hour everywhere", () => {
  it("the API's window is the unlock service's WINDOW_MS, and the database counts the same 60 minutes", async () => {
    const unlock = await import("../../deploy/" + "preview-lifecycle/v1/unlock-team-tools.mjs") as { WINDOW_MS: number };
    expect(TOOLS_UNLOCK.windowMs).toBe(unlock.WINDOW_MS);
    const sql = await readFile("migrations/0245_team_tools_unlock.sql", "utf8");
    expect(sql).toContain(`max(r.taken_at)+interval '${unlock.WINDOW_MS / 60_000} minutes'`);
  });
});
