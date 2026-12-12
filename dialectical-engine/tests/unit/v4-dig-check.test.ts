import { describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { DigCheckVersionRequestSchema, OwnDigCheckSchema, PublicDebateSchema, type OwnDigCheck } from "../../packages/contract/src/index.js";
import { createContractClient } from "../../packages/contract/src/client.js";
import {
  choicesFor, digCheckWhyKey, draftProblems, draftsForRead, firstDrafts, holdsOwnWords, nextRound, pressBasisPoints, readDigCheck, sendDigCheckVersion,
  versionRequestOf, versionWasSent, DIG_CHECK_SEND_GIVE_UP_MS, type DigCheckDrafts
} from "../../apps/ui/lib/v4/digCheck.js";
import { digCheckShareLine } from "../../apps/ui/lib/v4/money.js";
import { DIG_SEND_GIVE_UP_MS } from "../../apps/ui/lib/v4/digUndo.js";
import { authorEdits, publicPathViews } from "../../apps/ui/lib/v4/publicPage.js";
import { digCheckReadOf } from "../../tools/v4-mock-api/dig-check-seed.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * The dig's page side of the one check on a dig of a public debate (migration 0250): what the person may choose for each named text, what
 * the page sends for their choices (by the server's own rules: a text left as proposed is sent as nothing, own words equal to the proposal
 * are the proposal's, a removal the check did not offer is theirs), which share of the month the press is expected to take, every answer
 * of the POST named, and the public page's "edited by its author" marks. Made-up texts and shares (the mock's seed, multiples of eleven).
 */

const REFUSED = OwnDigCheckSchema.parse(digCheckReadOf("REFUSED"));
const NO_TRIES = OwnDigCheckSchema.parse(digCheckReadOf("NO_TRIES"));
const proposal = REFUSED.proposal!;
const [summary, whatChanged] = proposal.texts as [typeof proposal.texts[number], typeof proposal.texts[number]];

describe("the choices for each named text", () => {
  it("offers the proposed version, own words, and taking out only where the page can do without the text and the check did not offer it", () => {
    expect(choicesFor(summary, 3)).toEqual(["OFFER", "OWN"]);
    // The check offers to take this one out: that is the proposed version, so taking it out is not a choice of its own.
    expect(choicesFor(whatChanged, 3)).toEqual(["OFFER", "OWN"]);
    expect(choicesFor({ ...whatChanged, remove_offered: false, after: "A shorter sentence." }, 3)).toEqual(["OFFER", "OWN", "REMOVE"]);
  });

  it("with no tries of their own left, offers only the proposed version", () => {
    expect(choicesFor(summary, 0)).toEqual(["OFFER"]);
    expect(choicesFor(whatChanged, 0)).toEqual(["OFFER"]);
  });

  it("starts each text at the proposed version, its own-words box at the check's wording or the text as it was", () => {
    expect(firstDrafts(proposal)).toEqual({ summary: { choice: "OFFER", own: summary.after }, "what_changed/0": { choice: "OFFER", own: whatChanged.before } });
  });
});

describe("what the page sends", () => {
  const drafts = (over: DigCheckDrafts): DigCheckDrafts => ({ ...firstDrafts(proposal), ...over });

  it("sends nothing for texts left as proposed, so the server takes the proposed version (round: the one after the newest refusal)", () => {
    expect(nextRound(REFUSED)).toBe(2);
    expect(nextRound(NO_TRIES)).toBe(5);
    expect(versionRequestOf(REFUSED, firstDrafts(proposal))).toEqual({ round: 2, texts: [] });
    expect(holdsOwnWords(proposal, firstDrafts(proposal))).toBe(false);
  });

  it("sends own words trimmed, and counts them as the person's only when they are not the proposal's wording", () => {
    const own = drafts({ summary: { choice: "OWN", own: "  A driver says the bus runs emptier.  " } });
    expect(versionRequestOf(REFUSED, own)).toEqual({ round: 2, texts: [{ pointer: "summary", text: "A driver says the bus runs emptier." }] });
    expect(holdsOwnWords(proposal, own)).toBe(true);
    expect(holdsOwnWords(proposal, drafts({ summary: { choice: "OWN", own: ` ${summary.after!} ` } }))).toBe(false);
    expect(DigCheckVersionRequestSchema.safeParse(versionRequestOf(REFUSED, own)).success).toBe(true);
  });

  it("sends a removal; one the check did not offer is the person's own", () => {
    const offered = { ...proposal, texts: [summary, { ...whatChanged, remove_offered: false, after: "A shorter sentence." }] };
    const read = { ...REFUSED, proposal: offered };
    const removed = { ...firstDrafts(offered), "what_changed/0": { choice: "REMOVE" as const, own: "" } };
    expect(versionRequestOf(read, removed)).toEqual({ round: 2, texts: [], remove: ["what_changed/0"] });
    expect(holdsOwnWords(offered, removed)).toBe(true);
  });

  it("refuses before sending own words left empty or longer than the text may be, beside that text", () => {
    const problems = draftProblems(proposal, drafts({ summary: { choice: "OWN", own: "   " }, "what_changed/0": { choice: "OWN", own: "x".repeat(1001) } }));
    expect([...problems]).toEqual([["summary", "EMPTY_TEXT"], ["what_changed/0", "TOO_LONG"]]);
    expect(draftProblems(proposal, firstDrafts(proposal)).size).toBe(0);
  });

  it("with no tries of the person's own left, sends the proposed version whatever was chosen before, and shows no own words", () => {
    const chosen = drafts({ summary: { choice: "OWN", own: "A driver says the bus runs emptier." } });
    const none = { ...REFUSED, own_edits_left: 0 };
    expect(versionRequestOf(none, chosen)).toEqual({ round: 2, texts: [] });
    expect(Object.values(draftsForRead(none, chosen)).map((draft) => draft.choice)).toEqual(["OFFER", "OFFER"]);
    expect(draftsForRead(REFUSED, chosen)).toBe(chosen);
  });

  it("gives no version when the words together pass what one version may carry", () => {
    const long = { ...proposal, texts: [1, 2, 3, 4].map((n) => ({ ...summary, pointer: `dig_paths/${String(n)}/points/0` })) };
    const read = { ...REFUSED, proposal: long };
    const all = Object.fromEntries(long.texts.map((text) => [text.pointer, { choice: "OWN" as const, own: "y".repeat(3500) }]));
    expect(versionRequestOf(read, all)).toBeNull();
  });
});

describe("the share before the press, and the reason", () => {
  it("takes the full check's figure for own words, the small check's for the proposed version, and says when the server cannot", () => {
    expect(pressBasisPoints(REFUSED, true)).toBe(121);
    expect(pressBasisPoints(REFUSED, false)).toBe(11);
    expect(pressBasisPoints({ ...REFUSED, recheck_month_basis_points: undefined } as OwnDigCheck, true)).toBeNull();
    expect(digCheckShareLine(121, "en")).toEqual({ key: "v4.digCheck.share", values: { percent: "1.2" } });
    expect(digCheckShareLine(9, "en")).toEqual({ key: "v4.digCheck.shareTiny", values: {} });
    expect(digCheckShareLine(null, "en")).toBeNull();
  });

  it("says the newest refusal's reason in the site's refusal words, and nothing for a round with none", () => {
    expect(digCheckWhyKey(REFUSED)).toBe("v4.refusal.why.PERSONAL_DATA");
    expect(digCheckWhyKey(OwnDigCheckSchema.parse(digCheckReadOf("OFF_TOPIC")))).toBe("v4.refusal.why.OFF_TOPIC");
    expect(digCheckWhyKey({ ...REFUSED, rounds: [{ round: 1, verdict: "REFUSED", reason: "UNSURE", recorded_at: REFUSED.rounds[0]!.recorded_at }] }))
      .toBe("v4.refusal.why.UNSURE");
    expect(digCheckWhyKey(OwnDigCheckSchema.parse(digCheckReadOf("UNAVAILABLE")))).toBeNull();
    expect(versionWasSent(REFUSED)).toBe(false);
    expect(versionWasSent(OwnDigCheckSchema.parse(digCheckReadOf("CHECKING")))).toBe(true);
  });
});

describe("reading and sending", () => {
  const http = (status: number, code: string | null) => new ContractHttpError(status === 404 ? "NOT_FOUND" : "SERVER_FAILURE", status, "x", code);

  it("reads the check, nothing for a run that is not the person's dig on a public debate, and a failure otherwise", async () => {
    await expect(readDigCheck("r", { readOwnDigCheck: async () => REFUSED })).resolves.toEqual({ kind: "READ", read: REFUSED });
    await expect(readDigCheck("r", { readOwnDigCheck: async () => { throw http(404, "RUN_NOT_FOUND"); } })).resolves.toEqual({ kind: "NONE" });
    await expect(readDigCheck("r", { readOwnDigCheck: async () => { throw http(503, null); } })).resolves.toEqual({ kind: "FAILED" });
  });

  it("names every answer the POST gives", async () => {
    const sent = (answer: () => Promise<unknown>) => sendDigCheckVersion("r", { round: 2, texts: [] }, { sendDigCheckVersion: answer as never });
    await expect(sent(async () => ({ state: "CHECKING", round: 2 }))).resolves.toEqual({ kind: "ACCEPTED", state: "CHECKING" });
    await expect(sent(async () => ({ state: "WAITING_FOR_ROOM", round: 2 }))).resolves.toEqual({ kind: "ACCEPTED", state: "WAITING_FOR_ROOM" });
    await expect(sent(async () => ({ error: "DIG_CHECK_VERSION_INVALID", message: "m", pointer: "summary", guard: "NEW_DETAIL" })))
      .resolves.toEqual({ kind: "TEXT_REFUSED", pointer: "summary", guard: "NEW_DETAIL" });
    await expect(sent(async () => ({ error: "DIG_CHECK_VERSION_INVALID", message: "m" }))).resolves.toEqual({ kind: "REFUSED", why: "INVALID" });
    const cases: ReadonlyArray<readonly [number, string | null, string]> = [
      [400, "MALFORMED_REQUEST", "INVALID"], [409, "DIG_CHECK_NO_OWN_EDITS_LEFT", "NO_OWN_EDITS_LEFT"], [409, "DIG_CHECK_NO_PROPOSAL", "NO_PROPOSAL"],
      [409, "DIG_CHECK_VERSION_SENT", "ALREADY_SENT"], [409, "DIG_CHECK_NOT_SEALED", "NOT_SAVED"], [404, "RUN_NOT_FOUND", "NOT_FOUND"],
      [429, "ADMISSION_RATE_LIMITED", "TOO_MANY"], [503, null, "NOT_CONFIRMED"]
    ];
    for (const [status, code, why] of cases) {
      await expect(sent(async () => { throw http(status, code); })).resolves.toEqual({ kind: "REFUSED", why });
    }
    await expect(sent(async () => { throw new TypeError("lost"); })).resolves.toEqual({ kind: "REFUSED", why: "NOT_CONFIRMED" });
    // The route's policy refuses these before its handler runs: nothing was taken, whatever the code.
    for (const [status, code, why] of [[401, "SESSION_REQUIRED", "SIGNED_OUT"], [401, null, "SIGNED_OUT"], [403, "CSRF_INVALID", "NOT_ACCEPTED"],
      [403, "FORBIDDEN", "NOT_ACCEPTED"], [413, "FST_ERR_CTP_BODY_TOO_LARGE", "TOO_MUCH"]] as const) {
      await expect(sent(async () => { throw http(status, code); })).resolves.toEqual({ kind: "REFUSED", why });
    }
  });

  it("stops waiting for a send after its limit, the dig send's own", async () => {
    vi.useFakeTimers();
    try {
      const waiting = sendDigCheckVersion("r", { round: 2, texts: [] }, { sendDigCheckVersion: () => new Promise<never>(() => undefined) }, 1_000);
      await vi.advanceTimersByTimeAsync(1_001);
      await expect(waiting).resolves.toEqual({ kind: "REFUSED", why: "NOT_CONFIRMED" });
    } finally {
      vi.useRealTimers();
    }
    expect(DIG_CHECK_SEND_GIVE_UP_MS).toBe(DIG_SEND_GIVE_UP_MS);
  });

  it("goes through the typed client: the CSRF header on the POST, a refused text as data, every other refusal thrown with its code", async () => {
    const answers: Array<[number, unknown]> = [
      [200, digCheckReadOf("REFUSED")],
      [202, { state: "CHECKING", round: 2 }],
      [400, { error: "DIG_CHECK_VERSION_INVALID", message: "DIG_CHECK_VERSION_INVALID", pointer: "summary", guard: "TOO_LONG" }],
      [409, { error: "DIG_CHECK_NO_PROPOSAL", message: "DIG_CHECK_NO_PROPOSAL" }]
    ];
    const calls: Array<{ url: string; method: string; csrf: string | null; body: string | null }> = [];
    const fetcher = vi.fn(async (url: URL, init: RequestInit) => {
      const headers = new Headers(init.headers);
      calls.push({ url: url.pathname, method: init.method ?? "GET", csrf: headers.get("x-csrf-token"), body: typeof init.body === "string" ? init.body : null });
      const [status, body] = answers.shift()!;
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    });
    const client = createContractClient("http://api.test", fetcher as unknown as typeof fetch, { mode: "cookie", csrfToken: () => "token-1" });
    await expect(client.readOwnDigCheck("c1")).resolves.toEqual(REFUSED);
    await expect(client.sendDigCheckVersion("c1", { round: 2, texts: [] })).resolves.toEqual({ state: "CHECKING", round: 2 });
    await expect(client.sendDigCheckVersion("c1", { round: 2, texts: [{ pointer: "summary", text: "x" }] }))
      .resolves.toEqual({ error: "DIG_CHECK_VERSION_INVALID", message: "DIG_CHECK_VERSION_INVALID", pointer: "summary", guard: "TOO_LONG" });
    await expect(client.sendDigCheckVersion("c1", { round: 2, texts: [] })).rejects.toMatchObject({ status: 409, serverCode: "DIG_CHECK_NO_PROPOSAL" });
    expect(calls.map((call) => [call.url, call.method, call.csrf])).toEqual([
      ["/v1/runs/c1/dig-check", "GET", null], ["/v1/runs/c1/dig-check", "POST", "token-1"], ["/v1/runs/c1/dig-check", "POST", "token-1"],
      ["/v1/runs/c1/dig-check", "POST", "token-1"]
    ]);
    expect(JSON.parse(calls[2]!.body!)).toEqual({ round: 2, texts: [{ pointer: "summary", text: "x" }] });
  });
});

describe("the public page's marks of what a dig's author edited", () => {
  const page = PublicDebateSchema.parse(seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF));
  const contribution = page.contributions![0]!;
  const marked = PublicDebateSchema.parse({ ...page, contributions: [{ ...contribution, edited: [
    { pointer: "summary", by: "AUTHOR" }, { pointer: "what_changed/0", by: "AUTHOR" }, { pointer: "dig_paths/0/points/0", by: "AUTHOR" },
    { pointer: "dig_paths/0/line", by: "AUTHOR" }, { pointer: "line", by: "CHECK" }
  ] }] });

  it("keeps the author's edits only, never the check's proposed wording", () => {
    expect([...authorEdits(marked.contributions![0]!)]).toEqual(["summary", "what_changed/0", "dig_paths/0/points/0", "dig_paths/0/line"]);
  });

  it("marks the path's summary, the sentence of what changed and the dig path's line and point, and nothing on a page without marks", () => {
    const fares = publicPathViews(marked).find((view) => view.ref === contribution.position_ref)!;
    expect(fares.edited).toEqual({ summary: true });
    expect(fares.additions[0]!.whatChangedEdited).toEqual([0]);
    expect(fares.digs[0]!.paths[0]!.edited).toEqual({ line: true, points: [0] });
    const plain = publicPathViews(page).find((view) => view.ref === contribution.position_ref)!;
    expect(plain.edited).toBeUndefined();
    expect("whatChangedEdited" in plain.additions[0]!).toBe(false);
    expect(plain.digs[0]!.paths[0]!.edited).toBeUndefined();
  });
});
