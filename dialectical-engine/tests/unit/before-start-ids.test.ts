import { afterEach, describe, expect, it } from "vitest";
import type { AskClarifyChargeEntry, PreStartChargeEntry } from "@debateai/budget";
import { startTryRefOfId } from "../../apps/api/src/start-step/signing.js";
import { beforeStartServer, type BeforeStartServer } from "../support/before-start-server.js";
import { TEST_APP_ORIGIN } from "../support/httpSession.js";

/**
 * A question has its id from Next on, and every small paid call made for it says so: the clarifying questions and the lists alike, through the
 * site's own server with only the AIs stood in. A page of the release before sends no id and is served as it was.
 */
const QUESTION = "77777777-7777-4777-8777-777777777777";
const SECOND = "88888888-8888-4888-8888-888888888888";
const LINE = "Should the town build a second pier by the harbour?";
const RUN = "99999999-9999-4999-8999-999999999999";
type Entry = AskClarifyChargeEntry | PreStartChargeEntry;
let server: BeforeStartServer | null = null;
afterEach(async () => { await server?.close(); server = null; });

async function open(publicTree?: unknown) {
  const entries: Entry[] = [];
  const ended: string[] = [];
  const started: string[][] = [];
  const owners: string[] = [];
  const here = await beforeStartServer({ ...(publicTree === undefined ? {} : { publicTree }), money: { record: async (entry) => { entries.push(entry); },
    application: { submit: async () => ({ run_ref: RUN, status: "QUEUED" }) } as never,
    beforeStart: { started: async ({ ownerRef, tryRefs }) => { started.push([...tryRefs]); owners.push(ownerRef); }, making: (tryRef) => async () => { ended.push(tryRef); }, reused: () => undefined } } });
  server = here;
  const fetchHere = here.fetchAs(here.maria);
  const post = async (path: string, body: unknown): Promise<Response> => fetchHere(`http://127.0.0.1${path}`, { method: "POST",
    headers: { "content-type": "application/json", origin: TEST_APP_ORIGIN }, body: JSON.stringify(body) });
  const tryOf = (id: string): string => startTryRefOfId(here.key, { ownerScope: `owner:${here.maria.authenticated.ownerRef}`, id });
  return { entries, ended, started, owners, post, tryOf, maria: here.maria.authenticated.ownerRef };
}
const check = (over: Record<string, unknown> = {}) => ({ question_line: LINE, reading_level: "plain", site_language: "en", ...over });
/** The signed check of a check's stream, as the page posts it back with the lists. */
const checkOf = (stream: string): string => /"check_ref":"([^"]+)"/u.exec(stream)![1]!;
const lists = (ref: string) => check({ check: ref, box_line: LINE, said: { answers: [] } });

describe("every small call before Start says which question it was made for", () => {
  it("the clarifying questions and the lists of one question carry one and the same try", async () => {
    const w = await open();
    expect((await (await w.post("/v1/asks/clarify", { question_line: LINE, before_start_id: QUESTION })).json() as { source: string }).source).toBe("AI");
    // The check at Next names it; the lists carry on what the check signed.
    const checked = await w.post("/v1/asks/paths/check", check({ before_start_id: QUESTION }));
    expect(checked.status).toBe(200);
    const read = await w.post("/v1/asks/paths/lists", lists(checkOf(await checked.text())));
    expect(read.status).toBe(200);
    await read.text();
    expect(w.entries.map((entry) => "kind" in entry ? entry.kind : "CLARIFY").sort()).toEqual(["ANGLES", "CLARIFY", "LIST", "LIST", "LIST", "LIST", "LIST"]);
    expect(new Set(w.entries.map((entry) => entry.tryRef))).toEqual(new Set([w.tryOf(QUESTION)]));
    // Each says, once its charge is written, that it is: a Start that came meanwhile takes it then.
    expect(w.ended).toEqual(w.entries.map(() => w.tryOf(QUESTION)));
  });

  it("the same words in another tab: the reply already paid for is given again, and nothing is charged to the second question", async () => {
    const w = await open();
    await w.post("/v1/asks/clarify", { question_line: LINE, before_start_id: QUESTION });
    await w.post("/v1/asks/clarify", { question_line: LINE, before_start_id: SECOND });
    expect(w.entries.map((entry) => entry.tryRef)).toEqual([w.tryOf(QUESTION)]);
  });

  it("a page of the release before: served as ever, the clarifying questions with no try, the lists with one of their own", async () => {
    const w = await open();
    expect((await w.post("/v1/asks/clarify", { question_line: LINE })).status).toBe(200);
    expect(w.entries.map((entry) => entry.tryRef)).toEqual([null]);
    const checked = await w.post("/v1/asks/paths/check", check());
    await (await w.post("/v1/asks/paths/lists", lists(checkOf(await checked.text())))).text();
    const made = new Set(w.entries.slice(1).map((entry) => entry.tryRef));
    expect(made.size).toBe(1);
    expect([...made][0]).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("the questions asked inside a Start (\"Just answer it\") are of the question it names, or of one made there for a page that named none; that debate takes them", async () => {
    const w = await open();
    const ask = (over: Record<string, unknown>) => w.post("/v1/asks", { question_line: LINE, risk_tier: "casual", tier_source: "ASKER",
      tier_provenance_ref: "asker:just-answer", composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "just answer it",
      as_of: "2026-12-21T00:00:00.000Z", steering_presets: [], plan_tier: "premium", steering_annotations: [], ...over });
    expect((await ask({ before_start_id: QUESTION })).status).toBe(202);
    expect(w.entries.map((entry) => entry.tryRef)).toEqual([w.tryOf(QUESTION)]);
    expect(new Set(w.started[0])).toEqual(new Set([w.tryOf(QUESTION)]));
    expect((await ask({ question_line: `${LINE} And when?` })).status).toBe(202);
    expect(w.entries).toHaveLength(2);
    expect(w.entries[1]!.tryRef).toMatch(/^[0-9a-f]{64}$/u);
    expect(w.started[1]).toEqual([w.entries[1]!.tryRef]);
  });

  it("a stranger's points put together on somebody else's public debate: counted on the stranger at once, for the box they are in, and that box's dig takes them", async () => {
    const PAGE = "1a2b3c4d-5e6f-4a70-8b81-c2d3e4f50617";
    const AUTHORS_RUN = "5e6f7081-92a3-4ab4-8bc5-061728394a5b";
    const w = await open({ tree: { readTreeOfRun: async () => null, readCardState: async () => "FREE",
        readDigParent: async () => ({ root_run_id: AUTHORS_RUN, parent_run_id: AUTHORS_RUN, level: 1, writing: false }) },
      contributions: {}, readPublicDebate: async () => ({ question: LINE, language: "en", story_short: { change: { text: "Five full winters." }, paths: [{ position_ref: "b2", node_refs: [] }] },
        answer: { residual_objections: ["Storms."], reversal_point: "x" }, contributions: [] }) });
    const place = { public_ref: PAGE, places: ["path:b2"] };
    const picks = ["Do rents rise faster than wages?", "Does the study count people who left?"];
    const combine = (over: Record<string, unknown>, question = picks[1]!) => w.post("/v1/asks/paths/combine", { context: { kind: "PUBLIC_DIG", ...place, ...over }, reading_level: "plain",
      members: [picks[0]!, question].map((text, at) => ({ viewpoint_id: null, pick_no: at + 1, title: null, question: text })) });
    expect((await (await combine({ before_start_id: QUESTION })).json() as { source: string }).source).toBe("AI");
    // The stranger's own charge, written with the press and before any Start; nothing names the author or the run behind the page.
    expect(w.entries).toEqual([expect.objectContaining({ kind: "COMBINE", ownerRef: w.maria, grant: null, tryRef: w.tryOf(QUESTION) })]);
    expect(JSON.stringify(w.entries)).not.toContain(AUTHORS_RUN);
    // Another box on the same debate: its own.
    await combine({ before_start_id: SECOND }, "Would the fares change it?");
    expect(w.entries.map((entry) => entry.tryRef)).toEqual([w.tryOf(QUESTION), w.tryOf(SECOND)]);
    // The first box's dig is started: its calls are given to the stranger's debate, and the other box's are not.
    const asked = await w.post("/v1/asks", { question_line: picks[0]!, risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:just-answer", composition_budget_tier: "low",
      depth_params: { depth: 1 }, decision_scope: "a dig", as_of: "2026-12-21T00:00:00.000Z", steering_presets: [], plan_tier: "premium", steering_annotations: [],
      public_parent: { ...place, mode: "quick" }, before_start_id: QUESTION });
    expect(asked.status).toBe(202);
    expect([w.owners, w.started]).toEqual([[w.maria], [[w.tryOf(QUESTION)]]]);
  });

  it("an id that is no id is refused before anything is asked", async () => {
    const w = await open();
    expect((await w.post("/v1/asks/clarify", { question_line: LINE, before_start_id: "mine" })).status).toBe(400);
    expect((await w.post("/v1/asks/paths/check", check({ before_start_id: "mine" }))).status).toBe(400);
    expect(w.entries).toEqual([]);
  });
});
