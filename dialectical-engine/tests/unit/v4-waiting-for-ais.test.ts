/**
 * A debate or a dig that waits for its AIs, between the page and the server: what an ask from the V4 pages says, how it goes to a server of
 * an earlier release, what the page takes from the answer, which reads carry `waits_for_ais`, and the sentences in every language.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { ContractHttpError, createContractClient, type AskRequest, type ContractClient, type RunProjection } from "@debateai/contract";
import { AIS_WAIT } from "../../apps/api/src/ask-room.js";
import { createDebate } from "../../apps/ui/lib/askApi.js";
import { isAskWaitingLimit } from "../../apps/ui/lib/v4/aisWait.js";
import { loadDigView } from "../../apps/ui/lib/v4/load.js";
import type { DigLink } from "../../apps/ui/lib/v4/types.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const RUN = "55555555-5555-4555-8555-555555550281";
const messages = resolve(import.meta.dirname, "../../apps/ui/messages");
const catalog = (locale: string) => JSON.parse(readFileSync(resolve(messages, locale, "v4.json"), "utf8")) as Record<string, string>;

const SENTENCES: Readonly<Record<string, readonly [string, string]>> = {
  "v4.wait.ais.debate.busy": ["The AIs are busy right now. Your debate starts on its own when they are free. You can close this page.",
    "Modelele de IA sunt ocupate acum. Dezbaterea dumneavoastră pornește de la sine când se eliberează. Puteți închide această pagină."],
  "v4.wait.ais.debate.oneCompany": ["Only one company's AIs can be reached right now. Your debate starts on its own when others are back. You can close this page.",
    "Acum răspund doar modelele de IA ale unei singure companii. Dezbaterea dumneavoastră pornește de la sine când revin și altele. Puteți închide această pagină."],
  "v4.wait.ais.dig.busy": ["The AIs are busy right now. Your dig starts on its own when they are free. You can close this page.",
    "Modelele de IA sunt ocupate acum. Aprofundarea dumneavoastră pornește de la sine când se eliberează. Puteți închide această pagină."],
  "v4.wait.ais.dig.oneCompany": ["Only one company's AIs can be reached right now. Your dig starts on its own when others are back. You can close this page.",
    "Acum răspund doar modelele de IA ale unei singure companii. Aprofundarea dumneavoastră pornește de la sine când revin și altele. Puteți închide această pagină."],
  "v4.wait.ais.digs.busy": ["The AIs are busy right now. These digs start on their own when they are free. You can close this page.",
    "Modelele de IA sunt ocupate acum. Aceste aprofundări pornesc de la sine când se eliberează. Puteți închide această pagină."],
  "v4.wait.ais.digs.oneCompany": ["Only one company's AIs can be reached right now. These digs start on their own when others are back. You can close this page.",
    "Acum răspund doar modelele de IA ale unei singure companii. Aceste aprofundări pornesc de la sine când revin și altele. Puteți închide această pagină."],
  "v4.rewrite.digCard.waitingForAis": ["Dig · waiting for the AIs", "Aprofundare · așteaptă modelele de IA"],
  "v4.oneCompany.ask.wait": ["Wait for the others", "Așteptați și celelalte companii"],
  "v4.askError.waitingLimit": ["5 of your debates and digs are already waiting. You can add another when one of them starts.",
    "Aveți deja 5 dezbateri și aprofundări în așteptare. Puteți adăuga alta când pornește una dintre ele."]
};

describe("the sentences", () => {
  it("are the approved ones, word for word: English, Romanian, and the English in every other language until a release translates them", () => {
    const locales = readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    expect(locales).toHaveLength(35);
    for (const locale of locales) {
      const words = catalog(locale);
      for (const [key, [en, ro]] of Object.entries(SENTENCES)) expect(words[key], `${locale} ${key}`).toBe(locale === "ro" ? ro : en);
    }
  });

  it("the most that may wait is the number the server holds to", () => {
    expect(SENTENCES["v4.askError.waitingLimit"]![0].startsWith(`${String(AIS_WAIT.perPerson)} `)).toBe(true);
  });
});

// Imported by a name the root compiler does not follow: the module uses the website's own path aliases.
const ASK_CONFIG_MODULE = "@/lib/v4/askConfig";
const { v4AskConfig } = await import(/* @vite-ignore */ ASK_CONFIG_MODULE) as {
  v4AskConfig(mode: "quick", level: "plain", settings: Readonly<Record<string, unknown>>, at: Date, catalog: Readonly<Record<string, string>>): Record<string, unknown> };
const CONFIG = v4AskConfig("quick", "plain", { planTier: "premium", shapeSettings: false, lengthSettings: false }, new Date("2026-12-24T09:00:00.000Z"), {});
const refused = (code: string, status = 400) => new ContractHttpError(status === 400 ? "MALFORMED_REQUEST" : "UNPROCESSABLE", status, code, code);

/** A server that reads asks strictly: it refuses any ask with a member it does not know. */
function serverWithout(unknown: readonly string[]) {
  const asks: AskRequest[] = [];
  const submitAsk = vi.fn(async (ask: AskRequest) => {
    asks.push(ask);
    if (unknown.some((member) => member in ask)) throw refused("MALFORMED_REQUEST");
    return { run_ref: RUN, status: "QUEUED" };
  });
  return { asks, client: { submitAsk } as unknown as ContractClient };
}
const BEFORE_START = "44444444-4444-4444-8444-444444444444";
const ask = (client: ContractClient, waitForOthers = false) => createDebate("Should Harbour Town light the pier at night?", CONFIG, "cookie", client, undefined, undefined,
  undefined, waitForOthers ? { waitForOthers: true } : undefined, { digBriefRef: "brief.sig", digOnPublic: true });

describe("the ask", () => {
  it("of a V4 page says it can show the wait; an ask of any other page says nothing", async () => {
    const { asks, client } = serverWithout([]);
    await ask(client);
    expect(asks[0]).toMatchObject({ may_wait: true });
    expect(asks[0]).not.toHaveProperty("wait_for_others");
    const { may_wait: _said, ...older } = CONFIG;
    await createDebate("Should Harbour Town light the pier at night?", older, "cookie", client);
    expect(asks[1]).not.toHaveProperty("may_wait");
  });

  it("goes to a server that does not know the wait without it, keeping everything that server does know", async () => {
    const { asks, client } = serverWithout(["may_wait", "wait_for_others"]);
    expect(await ask(client, true)).toEqual({ id: RUN });
    expect(asks).toHaveLength(2);
    expect(asks[0]).toMatchObject({ may_wait: true, wait_for_others: true });
    const { may_wait: _wait, wait_for_others: _others, ...rest } = asks[0]!;
    expect(asks[1]).toEqual(rest);
    expect(asks[1]).toMatchObject({ dig_brief_ref: "brief.sig", reads_typed_texts: true });
  });

  it("goes to a still older server without the brief's members too, and no further: a third refusal is the person's", async () => {
    const older = serverWithout(["may_wait", "dig_brief_ref", "reads_typed_texts"]);
    expect(await ask(older.client)).toEqual({ id: RUN });
    expect(older.asks).toHaveLength(3);
    for (const member of ["may_wait", "dig_brief_ref", "reads_typed_texts"]) expect(older.asks[2]).not.toHaveProperty(member);
    const never = serverWithout(["question_line"]);
    await expect(ask(never.client)).rejects.toThrow("MALFORMED_REQUEST");
    expect(never.asks).toHaveLength(3);
  });

  it("a dig the page showed as one only the person sees says so in every shape it is sent again in (Task 31d): a server that would drop the word never gets the ask", async () => {
    const parent = { parent_run_id: RUN, places: ["eg:first:0"], mode: "quick" as const, only_you: true as const };
    const strict = serverWithout(["may_wait", "before_start_id", "dig_brief_ref"]);
    expect(await createDebate("Should Harbour Town light the pier at night?", CONFIG, "cookie", strict.client, undefined, parent, undefined, undefined,
      { digBriefRef: "brief.sig", digOnPublic: true, beforeStartId: BEFORE_START })).toEqual({ id: RUN });
    expect(strict.asks).toHaveLength(4);
    expect(strict.asks.map((sent) => sent.parent)).toEqual([parent, parent, parent, parent]);
    // A server that does not know the word refuses every shape: the dig is never started without it.
    const old: AskRequest[] = [];
    const submitAsk = async (sent: AskRequest) => { old.push(sent); throw refused("MALFORMED_REQUEST"); };
    await expect(createDebate("Should Harbour Town light the pier at night?", CONFIG, "cookie", { submitAsk } as unknown as ContractClient, undefined, parent)).rejects.toThrow("MALFORMED_REQUEST");
    expect(old.every((sent) => sent.parent?.only_you === true)).toBe(true);
  });

  it("refused for any other reason is never sent again", async () => {
    const submitAsk = vi.fn(async () => { throw refused("ASK_WAITING_LIMIT", 422); });
    await expect(ask({ submitAsk } as unknown as ContractClient)).rejects.toSatisfy(isAskWaitingLimit);
    expect(submitAsk).toHaveBeenCalledTimes(1);
    expect(isAskWaitingLimit(refused("ASK_ALREADY_WAITING", 422))).toBe(false);
  });

  it("taken to wait says why to the page", async () => {
    const submitAsk = async () => ({ run_ref: RUN, status: "WAITING", waits_until: "2026-12-24T09:01:00.000Z", waiting_scope: "PERSON_DAY", waits_for_ais: "BUSY" });
    expect(await ask({ submitAsk } as unknown as ContractClient)).toEqual({ id: RUN, waits_for_ais: "BUSY" });
  });
});

describe("a debate's own read", () => {
  const WAITING: RunProjection = Object.freeze({ run_ref: RUN, question_line: "Should the library open on Sundays?", state: "WAITING",
    terminal_reason: null, hold_until: null, waits_until: "2026-12-24T09:01:00.000Z", waits_for_ais: "BUSY" });
  const identity = testHttpIdentity("waiting-for-ais-read");
  const api = buildApi({ application: { readRun: async () => WAITING } as unknown as AskApplication, sessions: testSessionApplication([identity]),
    allowedOrigin: TEST_APP_ORIGIN } as never);
  const read = async (query: string) => (await api.inject({ method: "GET", url: `/v1/runs/${RUN}${query}`, headers: testSessionHeaders(identity) })).json() as Record<string, unknown>;

  it("carries why it waits only to a page that says it reads it: one from before could not read the answer at all", async () => {
    expect(await read("?reads_ais_wait=1")).toEqual(WAITING);
    const { waits_for_ais: _why, ...older } = WAITING;
    for (const query of ["", "?reads_ais_wait=0", "?reads_ais_wait=1&reads_ais_wait=1"]) expect(await read(query), query).toEqual(older);
  });

  it("is asked for by the page's own client", async () => {
    const asked: string[] = [];
    const client = createContractClient("https://app.example.test/api/", async (input) => {
      asked.push(String(input));
      return Response.json(WAITING);
    });
    expect((await client.readRun(RUN)).waits_for_ais).toBe("BUSY");
    expect(new URL(asked[0]!).search).toBe("?reads_ais_wait=1");
  });
});

describe("a dig on the map", () => {
  const link = { parentRunId: "p", childRunId: RUN, openQuestionIds: [], questions: [], mode: "quick", startedAt: null } as unknown as DigLink;
  it("keeps why it waits, only while it waits for its AIs", async () => {
    const view = (run: Record<string, unknown>) => loadDigView(link, { readRun: async () => run } as never);
    expect(await view({ state: "WAITING", waits_for_ais: "ONE_COMPANY" })).toMatchObject({ state: "WAITING", waitsForAis: "ONE_COMPANY" });
    expect(await view({ state: "WAITING" })).not.toHaveProperty("waitsForAis");
    expect(await view({ state: "RUNNING" })).not.toHaveProperty("waitsForAis");
  });
});
