// tests/unit/failed-task-door-routes.test.ts
// The door to a failed task's content over HTTP (0257), on fake ports. The list: a current staff session, then the database's door,
// whose answer the route shows with a stop that is not ours listing nothing. One opening: a current staff session, the server's
// setting, the team tools, the task's state and its stop judged by stopIsOurs, the alert naming the opening, the database's opening,
// and only then the seal, then the database again. The decrypt port fails the test whenever it is called where nothing may be opened.
// Each refusal answers its own code; the answer is never cached. The team alarms' list maps the door's answer. Data are made up.
import { describe, expect, it } from "vitest";
import { FAILED_TASK_READ_REFUSALS, FailedTaskContentSchema, FailedTaskOpenedSchema, TeamAlarmsPageSchema } from "@debateai/contract";
import type { FailedTaskHoldings, FailedTaskOpenResult, FailedTaskOpened } from "@debateai/db";
import { FAILED_TASK_READ_REFUSAL_CODES, failedTaskContentOf, failedTaskReadReference, openedItemOf, registerFailedTaskDoorRoutes,
  sealedValuesOf } from "../../apps/api/src/staff/failed-task-door.js";
import { registerTeamAlarmRoutes, teamAlarmsTabOf } from "../../apps/api/src/staff/team-alarms.js";

const RUN = "b2000000-0000-4000-8000-000000000002";
const WORK = "c3000000-0000-4000-8000-000000000003";
const ATTEMPT = "a1000000-0000-4000-8000-000000000001";
const REPLY_REF = "a1000000-0000-4000-8000-0000000000aa";
const PAGE = "a1000000-0000-4000-8000-0000000000bb";
const EXTRACT = "a1000000-0000-4000-8000-0000000000cc";
const STOPPED = "a1000000-0000-4000-8000-0000000000dd";
const SEALED = { v: 1, keyId: "run-content:fixture", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" };
const OURS = "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED";
const AT = "2026-12-12T03:00:00.000Z";
const HOLDINGS: FailedTaskHoldings = { runId: RUN, state: "OPEN", offered: true, workItemId: WORK, failedAt: AT, holdsUntil: "2027-01-11T03:00:00.000Z",
  terminalReason: OURS, failures: 2, callsTotal: 1,
  calls: [{ attemptId: ATTEMPT, at: AT, site: "JUDGE:#", model: "preview:glm-test", outcome: "FAILED", prompt: true, replyRef: REPLY_REF }],
  pages: [{ pageId: PAGE, at: AT, chars: 120, quotes: 1 }],
  refusedPrompts: [{ promptId: STOPPED, refusalNo: 1, at: AT, code: "PROVIDER_PAGE_TEXT_UNPLACED", site: "JUDGE", kept: true }] };
const FACTS = { site: "JUDGE:x", model: "preview:glm-test", outcome: "FAILED", code: null, at: AT, chars: null, parseStatus: null } as const;
const opened = (kind: FailedTaskOpened["kind"], itemId: string, more: Partial<FailedTaskOpened> = {}): FailedTaskOpened => ({ outcome: "OPEN", runId: RUN, kind,
  itemId, openedAt: AT, sealed: SEALED as never, plain: null, quotes: [], facts: FACTS, ...more });

type World = Readonly<{
  current?: boolean; absent?: boolean; offered?: boolean; locked?: boolean; holdings?: FailedTaskHoldings; opened?: FailedTaskOpenResult; confirmed?: string;
  decrypt?: "MAY" | "MUST_NOT" | "GONE" | "FAILS" | "SHAPELESS";
}>;

function world(input: World = {}) {
  const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const steps: string[] = [];
  const opens: Array<Record<string, unknown>> = [];
  const alerts: Array<Record<string, unknown>> = [];
  const headers: Record<string, string> = {};
  const authentication = { context: { userId: "c3000000-0000-4000-8000-0000000000e1", staffId: "d4000000-0000-4000-8000-000000000004", designation: "DELEGATED" },
    baseSession: { tokenHash: "t" } };
  const answerFor = (kind: string): unknown => kind === "PROMPT" ? { promptText: "The message sent", promptFingerprint: "f".repeat(64) }
    : kind === "REPLY" ? { rawText: "The reply", parseErrorDetail: "The check's words" } : kind === "PAGE" ? "The page's text" : { form: "BUILT", messages: [] };
  registerFailedTaskDoorRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => input.absent === true ? undefined : ({
      offered: input.offered ?? true,
      repository: {
        list: async () => { steps.push("list"); return input.holdings ?? HOLDINGS; },
        open: async (args: Record<string, unknown>) => { steps.push("audit-and-row"); opens.push(args);
          return input.opened ?? opened(args.kind as never, args.itemId as string, args.kind === "PAGE" ? { quotes: [{ extractId: EXTRACT, label: "S1-1", sealed: SEALED as never }] } : {}); },
        confirm: async () => { steps.push("confirm"); return (input.confirmed ?? "OPEN") as never; }
      },
      openSealed: async (args: Readonly<{ runId: string; values: readonly Readonly<{ carrier: string; key: string }>[] }>) => {
        if ((input.decrypt ?? "MAY") === "MUST_NOT") throw new Error("TEST_FAILED: the seal was opened");
        if (!steps.includes("audit-and-row")) throw new Error("TEST_FAILED: opened before the audit");
        steps.push(`open ${args.runId} ${args.values.map((value) => `${value.carrier}/${value.key}`).join(",")}`);
        if (input.decrypt === "GONE") return null;
        if (input.decrypt === "FAILS") throw Object.assign(new Error("DECRYPT_FAILED"), { code: "CONTENT_AUTHENTICATION_FAILED" });
        if (input.decrypt === "SHAPELESS") return args.values.map(() => 42);
        return args.values.map((value) => value.carrier === "identity.web_extract" ? { quote: "A quote" }
          : answerFor(value.carrier === "ledger.call_prompt" ? "PROMPT" : value.carrier === "ledger.raw_artifact" ? "REPLY" : value.carrier === "identity.web_page_text" ? "PAGE" : "REFUSED"));
      }
    }),
    () => ({ assertCurrent: async () => { steps.push("session"); if (input.current === false) throw new Error("STAFF_AUTHORITY_INVALID"); } }) as never,
    () => ({ mutation: async (metadata: Record<string, unknown>) => { steps.push("alert"); alerts.push(metadata); return { schema: "staff-alert-v1", event: metadata.event, operationId: metadata.operationId, envelope: SEALED }; } }) as never,
    () => authentication as never,
    async () => input.locked !== true);
  const reply = { header: (name: string, value: string) => { headers[name] = value; return reply; } };
  const read = (run = RUN) => handlers.get("GET /v1/admin/failed-task-content/:run")!({ params: { run }, query: {} }, reply);
  const open = (kind: string, item: string, request: object = {}) => handlers.get("POST /v1/admin/failed-task-content/:run/:kind/:item/open")!(
    { params: { run: RUN, kind, item }, query: {}, body: {}, ...request }, reply);
  return { read, open, steps, opens, alerts, headers };
}
const mustNotOpen = (more: World = {}) => world({ decrypt: "MUST_NOT", ...more });

describe("the failed task's door over HTTP: the list", () => {
  it("lists ids and kinds with no-store, and a task whose stop was not ours lists nothing", async () => {
    const here = world();
    const page = await here.read();
    expect(FailedTaskContentSchema.parse(page)).toMatchObject({ state: "OPEN", stop_code: OURS, calls: [{ attempt_id: ATTEMPT, reply_ref: REPLY_REF, prompt: true }],
      pages: [{ page_id: PAGE, quotes: 1 }], refused_prompts: [{ prompt_id: STOPPED, kept: true }] });
    expect(here.steps).toEqual(["session", "list"]);
    expect(here.headers["Cache-Control"]).toBe("no-store");
    for (const reason of ["INTERNAL_FUNDING_UNAVAILABLE", "RUN_SET_ASIDE:BACKSTOP", "RUN_SETUP_FAILED:WORK_QUEUE", "START_MENU_INVALID"]) {
      expect(failedTaskContentOf({ ...HOLDINGS, terminalReason: reason }), reason).toMatchObject({ state: "NOT_OURS", calls: [], pages: [], refused_prompts: [], calls_total: 0 });
    }
    // The person's switch off: nothing of what it holds is listed, whatever the answer carried.
    expect(failedTaskContentOf({ ...HOLDINGS, state: "TURNED_OFF" })).toMatchObject({ state: "TURNED_OFF", calls: [], pages: [], refused_prompts: [], calls_total: 0 });
    await expect(world({ current: false }).read()).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(world().read("not-a-run")).rejects.toMatchObject({ status: 422 });
    await expect(world({ absent: true }).read()).rejects.toMatchObject({ status: 404 });
  });
});

describe("the failed task's door over HTTP: one opening", () => {
  it("opens in order: the session, the task's state, the alert, the database's rows and audit, then the seal, then the database again", async () => {
    const here = world();
    const answer = FailedTaskOpenedSchema.parse(await here.open("PROMPT", ATTEMPT));
    expect(answer).toMatchObject({ kind: "PROMPT", item_id: ATTEMPT, text: "The message sent", detail: null, quotes: [] });
    expect(here.steps).toEqual(["session", "list", "alert", "audit-and-row", `open ${RUN} ledger.call_prompt/${ATTEMPT}`, "confirm"]);
    expect(here.headers["Cache-Control"]).toBe("no-store");
    expect(here.opens).toEqual([expect.objectContaining({ runId: RUN, kind: "PROMPT", itemId: ATTEMPT, reason: OURS, offered: true,
      operationId: expect.stringMatching(/^[0-9a-f-]{36}$/u), notOurs: expect.arrayContaining(["PERSON_ALLOWANCE_REACHED", "START_MENU_INVALID"]) })]);
    expect(here.alerts).toEqual([expect.objectContaining({ event: "GRANT", operationId: here.opens[0]!.operationId,
      reason: { code: "SECURITY_RESPONSE", ticketRef: `failed-task-read:${RUN}:prompt:${ATTEMPT}` } })]);
  });

  it("opens a reply with its check's words, a page with its quotes and a stopped message, each under its own carrier and key", async () => {
    const reply = world();
    expect(await reply.open("REPLY", REPLY_REF)).toMatchObject({ text: "The reply", detail: "The check's words" });
    const page = world();
    expect(await page.open("PAGE", PAGE)).toMatchObject({ text: "The page's text", quotes: [{ label: "S1-1", text: "A quote" }] });
    expect(page.steps).toContain(`open ${RUN} identity.web_page_text/${PAGE},identity.web_extract/${EXTRACT}`);
    const stopped = world();
    expect(JSON.parse((await stopped.open("REFUSED_PROMPT", STOPPED) as { text: string }).text)).toEqual({ form: "BUILT", messages: [] });
    expect(stopped.alerts[0]).toMatchObject({ reason: { ticketRef: `failed-task-read:${RUN}:refused-prompt:${STOPPED}` } });
    // Uppercase ids are read as the database writes them.
    const upper = world();
    await upper.open("PAGE", PAGE.toUpperCase());
    expect(upper.opens[0]).toMatchObject({ itemId: PAGE });
  });

  it("refuses before the database when the setting is off or the tools are locked, and before the audit when the stop is not ours or the task is not open", async () => {
    const off = mustNotOpen({ offered: false });
    await expect(off.open("PROMPT", ATTEMPT)).rejects.toMatchObject({ status: 409, code: "FAILED_TASK_READ_NOT_OFFERED" });
    expect(off.steps).toEqual(["session"]);
    const locked = mustNotOpen({ locked: true });
    await expect(locked.open("PROMPT", ATTEMPT)).rejects.toMatchObject({ status: 503, code: "STAFF_ALERT_UNAVAILABLE" });
    expect(locked.steps).toEqual(["session"]);
    const notOurs = mustNotOpen({ holdings: { ...HOLDINGS, terminalReason: "INTERNAL_FUNDING_UNAVAILABLE" } });
    await expect(notOurs.open("PROMPT", ATTEMPT)).rejects.toMatchObject({ status: 409, code: "FAILED_TASK_READ_NOT_OURS" });
    expect(notOurs.steps).toEqual(["session", "list"]);
    for (const state of ["TURNED_OFF", "NOT_FAILED", "GONE"] as const) {
      const here = mustNotOpen({ holdings: { ...HOLDINGS, state } });
      await expect(here.open("PROMPT", ATTEMPT), state).rejects.toMatchObject({ status: 409, code: FAILED_TASK_READ_REFUSAL_CODES[state] });
      expect(here.alerts).toEqual([]);
    }
    for (const body of [{ more: true }, null, "yes"]) await expect(mustNotOpen().open("PROMPT", ATTEMPT, { body }), JSON.stringify(body)).rejects.toMatchObject({ status: 422 });
    await expect(mustNotOpen().open("NOTE", ATTEMPT)).rejects.toMatchObject({ status: 422 });
  });

  it("answers the database's refusal with its own code and opens nothing; an erased debate or a key gone is GONE; a broken seal is the server's", async () => {
    for (const refusal of ["NOT_OFFERED", "GONE", "NOT_FAILED", "NOT_OURS", "NOT_FOUND", "TURNED_OFF"] as const) {
      const here = mustNotOpen({ opened: { outcome: refusal } });
      await expect(here.open("PROMPT", ATTEMPT), refusal).rejects.toMatchObject({ status: refusal === "NOT_FOUND" ? 404 : 409, code: FAILED_TASK_READ_REFUSAL_CODES[refusal] });
    }
    await expect(world({ decrypt: "GONE" }).open("PAGE", PAGE)).rejects.toMatchObject({ code: "FAILED_TASK_READ_GONE" });
    await expect(world({ decrypt: "FAILS" }).open("PAGE", PAGE)).rejects.toMatchObject({ status: 503, code: "STAFF_UNAVAILABLE" });
    await expect(world({ decrypt: "SHAPELESS" }).open("PAGE", PAGE)).rejects.toMatchObject({ code: "FAILED_TASK_READ_GONE" });
    for (const confirmed of ["TURNED_OFF", "EXPIRED", "NOT_FAILED", "NOT_OURS", "GONE", "NOT_OFFERED"]) {
      await expect(world({ confirmed }).open("PROMPT", ATTEMPT), confirmed).rejects.toMatchObject({ code: `FAILED_TASK_READ_${confirmed}` });
    }
    expect(Object.values(FAILED_TASK_READ_REFUSAL_CODES).sort()).toEqual([...FAILED_TASK_READ_REFUSALS].sort());
  });

  it("names the opening as the database's audit row does, and reads a value stored before sealing as it was", () => {
    expect(failedTaskReadReference(RUN, "REFUSED_PROMPT", STOPPED)).toBe(`failed-task-read:${RUN}:refused-prompt:${STOPPED}`);
    expect(failedTaskReadReference(RUN, "PAGE", PAGE)).toBe(`failed-task-read:${RUN}:page:${PAGE}`);
    // Within 0085's 128 characters of a reference, with its pattern.
    expect(failedTaskReadReference(RUN, "REFUSED_PROMPT", STOPPED)).toMatch(/^[A-Za-z0-9_:/.-]{1,128}$/u);
    const plain = opened("PROMPT", ATTEMPT, { sealed: null, plain: "A prompt kept in the clear" });
    expect(sealedValuesOf(plain)).toEqual([]);
    expect(openedItemOf(plain, [])).toEqual({ text: "A prompt kept in the clear", detail: null, quotes: [] });
    expect(openedItemOf(opened("REPLY", REPLY_REF), [{ rawText: "r", parseErrorDetail: 7 }])).toBeNull();
  });
});

describe("the team alarms over HTTP", () => {
  it("a current staff session, then the database's door; the answer as the page reads it, never cached", async () => {
    const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
    const asked: unknown[] = [];
    const headers: Record<string, string> = {};
    const page = { money: false, counted: [{ day: "2026-12-12", alarm: "PROVIDER_MODEL_NAME_DIFFERS", count: 4 }],
      alarms: [{ at: AT, alarm: "PROVIDER_MODEL_NAME_DIFFERS", runId: RUN, source: "API" as const, facts: { code: "PROVIDER_MODEL_IDENTITY_CHANGED", attempts: 2, repair: false, none: null } }] };
    registerTeamAlarmRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
      () => ({ readingOffered: true, repository: { read: async (...args: unknown[]) => { asked.push(args); return page; } } }),
      () => ({ assertCurrent: async () => undefined }) as never, () => ({ context: { staffId: "s" }, baseSession: { tokenHash: "t" } }) as never);
    const reply = { header: (name: string, value: string) => { headers[name] = value; return reply; } };
    const route = handlers.get("GET /v1/admin/team-alarms")!;
    expect(TeamAlarmsPageSchema.parse(await route({ query: { days: "30" } }, reply))).toEqual(teamAlarmsTabOf(page));
    expect(asked).toEqual([[{ staffId: "s" }, "t", 30, true]]);
    expect(headers["Cache-Control"]).toBe("no-store");
    await route({ query: {} }, reply);
    expect(asked[1]).toEqual([{ staffId: "s" }, "t", 7, true]);
    for (const days of ["2", "91", "x"]) await expect(route({ query: { days } }, reply), days).rejects.toMatchObject({ status: 422 });
  });
});
