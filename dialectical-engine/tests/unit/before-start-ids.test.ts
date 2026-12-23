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
type Entry = AskClarifyChargeEntry | PreStartChargeEntry;
let server: BeforeStartServer | null = null;
afterEach(async () => { await server?.close(); server = null; });

async function open() {
  const entries: Entry[] = [];
  const ended: string[] = [];
  const here = await beforeStartServer({ money: { record: async (entry) => { entries.push(entry); },
    beforeStart: { started: async () => undefined, making: (tryRef) => async () => { ended.push(tryRef); } } } });
  server = here;
  const fetchHere = here.fetchAs(here.maria);
  const post = async (path: string, body: unknown): Promise<Response> => fetchHere(`http://127.0.0.1${path}`, { method: "POST",
    headers: { "content-type": "application/json", origin: TEST_APP_ORIGIN }, body: JSON.stringify(body) });
  const tryOf = (id: string): string => startTryRefOfId(here.key, { ownerScope: `owner:${here.maria.authenticated.ownerRef}`, id });
  return { entries, ended, post, tryOf };
}
const lists = (over: Record<string, unknown> = {}) => ({ question_line: LINE, reading_level: "plain", site_language: "en", ...over });

describe("every small call before Start says which question it was made for", () => {
  it("the clarifying questions and the lists of one question carry one and the same try", async () => {
    const w = await open();
    expect((await (await w.post("/v1/asks/clarify", { question_line: LINE, before_start_id: QUESTION })).json() as { source: string }).source).toBe("AI");
    const read = await w.post("/v1/asks/paths/lists", lists({ before_start_id: QUESTION }));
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
    expect(w.entries.map((entry) => entry.tryRef)).toEqual([undefined]);
    await (await w.post("/v1/asks/paths/lists", lists())).text();
    const made = new Set(w.entries.slice(1).map((entry) => entry.tryRef));
    expect(made.size).toBe(1);
    expect([...made][0]).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("an id that is no id is refused before anything is asked", async () => {
    const w = await open();
    expect((await w.post("/v1/asks/clarify", { question_line: LINE, before_start_id: "mine" })).status).toBe(400);
    expect((await w.post("/v1/asks/paths/lists", lists({ before_start_id: "mine" }))).status).toBe(400);
    expect(w.entries).toEqual([]);
  });
});
