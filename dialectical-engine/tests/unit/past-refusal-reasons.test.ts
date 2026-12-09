import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { TypedDomainError, refusalIssuesColumn } from "@debateai/kernel";
import { refusalIssuesOfRefusal } from "@debateai/providers";
import { parsePastRefusalReasonsEnvironment } from "@debateai/register";
import {
  PAST_REFUSALS_KNOWN_CODES,
  PAST_REFUSALS_MAX_RECORDS,
  PostgresPastRefusalsSource,
  SCHEMA_ISSUE_CODES,
  parsePastRefusalsArgs,
  pastRefusalCodesOf,
  pastRefusalKindOf,
  pastRefusalOpenFailureCode,
  refusalDetailOf,
  tallyPastRefusals,
  type OpenRefusalDetail,
  type PastRefusalRecord,
  type PastRefusalsRead,
  type PastRefusalsSource
} from "../../apps/runner/src/past-refusal-reasons.js";
import {
  assertPastRefusalsConnection,
  pastRefusalsKeySettingsOf,
  runPastRefusalsCli,
  type OpenPastRefusals
} from "../../apps/runner/src/past-refusal-reasons-cli.js";

/**
 * The owner's past refusal reasons, `pnpm ops:past-refusal-reasons`: why the AI replies refused before the refusal record (0233)
 * were refused, in the codes 0233 writes for the same note, by kind of call, AI and failure class; a reply sealed without the note
 * by its status only. These tests cover every decision without a database,
 * with made-up sealed records; the real read, the read-only connection and the real opening under a debate's key are in
 * tests/integration/past-refusal-reasons-database.test.ts.
 */

const ENVELOPE = Object.freeze({ v: 1 as const, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", ct: "YQ==", tag: "AAAAAAAAAAAAAAAAAAAAAA==" });
const RUN_A = "11111111-1111-4111-8111-111111111111";
const RUN_B = "22222222-2222-4222-8222-222222222222";

/** What a made-up reply and its check's note say. None of it may reach the output: only codes and counts. */
const REPLY = "{\"verdict_body\": \"Marisol rang the harbour bell twice at dawn\", \"lantern_count\": \"seventeen\"}";
const SECRETS = ["Marisol", "harbour", "dawn", "seventeen", "verdict_body", "lantern_count", "gullwing_secret", "Invalid input",
  "expected boolean", "received", "Unexpected token", RUN_A, RUN_B];
const issues = (...list: unknown[]) => JSON.stringify(list, null, 2);
const ZOD_NOTE = issues(
  { code: "invalid_type", expected: "boolean", received: "Marisol rang the harbour bell", path: ["verdict_body"],
    message: "Invalid input: expected boolean, received string" },
  { code: "custom", path: ["lantern_count", 3, "gullwing_secret"], message: "TEXT_NOT_IN_QUESTION_LANGUAGE" },
  { code: "unrecognized_keys", keys: ["gullwing_secret"], path: [], message: "Unrecognized key: \"gullwing_secret\"" },
  { code: "invalid_type", expected: "string", received: "seventeen", path: ["lantern_count"], message: "Invalid input: expected string" }
);
const JUDGE_NOTE = "too_big@verdict_body.0.lantern_count,invalid_union@$";
const PARSER_NOTE = "Unexpected token 'M', \"Marisol rang the harbour bell\" is not valid JSON";
/** The names the step's answer form states, as the gateway reads them from the prompt when it writes the codes. */
const FORM_NAMES: ReadonlySet<string> = new Set(["verdict_body", "lantern_count"]);

let artifacts = 0;
function record(extra: Partial<PastRefusalRecord> = {}): PastRefusalRecord {
  artifacts += 1;
  return Object.freeze({
    runId: RUN_A, artifactId: `00000000-0000-4000-8000-${String(artifacts).padStart(12, "0")}`, site: "JUDGE:review:#",
    providerRef: "preview:glm-test", failureClass: "CONTENT", parseStatus: "SCHEMA_FAILED" as const, sealed: ENVELOPE, ...extra
  });
}
function read(records: readonly PastRefusalRecord[], extra: Partial<PastRefusalsRead> = {}): PastRefusalsRead {
  return Object.freeze({
    considered: records.length, firstDay: "2026-11-02", lastDay: "2026-12-07", firstCodedDay: "2026-12-08",
    groups: [{ site: "JUDGE:review:#", providerRef: "preview:glm-test", failureClass: "CONTENT", sealed: records.length, count: records.length }],
    records, ...extra
  });
}
/** A made-up opening: the sealed record holds the reply and the note together, and only the note is taken from it. */
const opening = (notes: ReadonlyMap<string, string | null>, calls: string[] = []): OpenRefusalDetail => async (opened) => {
  calls.push(opened.artifactId);
  if (!notes.has(opened.artifactId)) throw new TypeError("NO_NOTE_FOR_THIS_RECORD");
  return refusalDetailOf({ rawText: REPLY, parseErrorDetail: notes.get(opened.artifactId) });
};
function recorder() {
  const stdout: string[] = [], stderr: string[] = [];
  return { stdout, stderr, output: { stdout: (text: string) => { stdout.push(text); }, stderr: (text: string) => { stderr.push(text); } } };
}
/** The command's seam: a source that serves `served`, the opening above, and a log of what was asked. */
function access(served: PastRefusalsRead, openDetail: OpenRefusalDetail) {
  const calls: string[] = [];
  const source: PastRefusalsSource = {
    read: async (span, max) => {
      calls.push(`read:${span.from ?? "start"}..${span.to ?? "first-coded"}:${String(max)}`);
      return { ...served, records: served.records.slice(0, max) };
    }
  };
  const open: OpenPastRefusals = async (dryRun) => {
    calls.push(`open:${dryRun ? "dry" : "real"}`);
    return { source, openDetail: dryRun ? null : openDetail, close: async () => { calls.push("close"); } };
  };
  return { open, calls };
}
/** What 0233's writer stores for this note, with the answer form's names, as codes alone (each once). */
const codesAs0233Writes = (parseStatus: string, note: string | null): readonly string[] =>
  [...new Set((refusalIssuesColumn(refusalIssuesOfRefusal({ parseStatus, parseError: note, names: FORM_NAMES })) ?? [])
    .map((entry) => entry.split("@")[0]!))];

describe("the past refusals' codes are the codes 0233 writes for the same note", () => {
  it("gives each note the same codes as the refusal record's own function and column, in the same order", () => {
    const cases: readonly (readonly [string, string | null])[] = [
      ["SCHEMA_FAILED", ZOD_NOTE], ["SCHEMA_FAILED", JUDGE_NOTE], ["PARSE_FAILED", PARSER_NOTE],
      ["SCHEMA_FAILED", issues({ code: "rm -rf /", path: ["verdict_body"], message: "harbour" })], ["SCHEMA_FAILED", "not a list at all"]
    ];
    for (const [status, note] of cases) expect(pastRefusalCodesOf(status, note), String(note)).toEqual(codesAs0233Writes(status, note));
    expect(pastRefusalCodesOf("SCHEMA_FAILED", ZOD_NOTE)).toEqual(["invalid_type", "TEXT_NOT_IN_QUESTION_LANGUAGE", "unrecognized_keys"]);
    expect(pastRefusalCodesOf("SCHEMA_FAILED", JUDGE_NOTE)).toEqual(["too_big", "invalid_union"]);
    // A reply no JSON reads: the parser's note quotes the reply, so 0233 writes the status alone, and so does this.
    expect(pastRefusalCodesOf("PARSE_FAILED", PARSER_NOTE)).toEqual(["PARSE_FAILED"]);
    // With no note the function gives the status alone; 0233 saw the note before sealing, so this is not its code (counted apart).
    expect(pastRefusalCodesOf("SCHEMA_FAILED", null)).toEqual(["SCHEMA_FAILED"]);
  });

  it("counts each rule once per reply, by kind of call, AI and failure class, and a reply sealed without the note by its status only", async () => {
    const one = record(), two = record({ site: "STORY:STORYTELLER:2", failureClass: "STRUCTURE", parseStatus: "PARSE_FAILED" });
    const three = record({ failureClass: null }), four = record();
    const notes = new Map([[one.artifactId, ZOD_NOTE], [two.artifactId, PARSER_NOTE], [three.artifactId, null], [four.artifactId, ZOD_NOTE]]);
    const tally = await tallyPastRefusals(read([one, two, three, four]), opening(notes));
    expect(tally.opened).toBe(4);
    expect(tally.withoutNote).toBe(1);
    expect(tally.otherCodes).toBe(0);
    expect(tally.lines).toEqual([
      { kind: "JUDGE:review", ai: "preview:glm-test", failureClass: "CONTENT", code: "TEXT_NOT_IN_QUESTION_LANGUAGE", replies: 2 },
      { kind: "JUDGE:review", ai: "preview:glm-test", failureClass: "CONTENT", code: "invalid_type", replies: 2 },
      { kind: "JUDGE:review", ai: "preview:glm-test", failureClass: "CONTENT", code: "unrecognized_keys", replies: 2 },
      { kind: "STORY:STORYTELLER", ai: "preview:glm-test", failureClass: "STRUCTURE", code: "PARSE_FAILED", replies: 1 }
    ]);
    expect(tally.byCode).toEqual([{ code: "TEXT_NOT_IN_QUESTION_LANGUAGE", replies: 2 }, { code: "invalid_type", replies: 2 },
      { code: "unrecognized_keys", replies: 2 }, { code: "PARSE_FAILED", replies: 1 }]);
    expect(tally.statusOnly).toEqual([{ kind: "JUDGE:review", ai: "preview:glm-test", failureClass: "-", status: "SCHEMA_FAILED", replies: 1 }]);
    expect(tally.notOpened).toEqual([]);
  });

  it("names the kind of call by the AI problems page's step, with every id masked", () => {
    expect(pastRefusalKindOf("JUDGE:defender:root0:r2:p3")).toBe("JUDGE:defender");
    expect(pastRefusalKindOf("WEB:read1:3:2")).toBe("WEB:read1");
    expect(pastRefusalKindOf("PANEL:JUDGE:critic:#")).toBe("PANEL");
    expect(pastRefusalKindOf("#:CHECK")).toBe("#:CHECK");
    expect(pastRefusalKindOf("odd key with spaces")).toBe("?");
  });
});

describe("the past refusals print counts and nothing else", () => {
  it("prints the header line, the tables and the totals, sorted, and no word, value, field name or id of a reply or a note", async () => {
    const one = record(), two = record({ runId: RUN_B, site: "STORY:STORYTELLER:2", failureClass: "STRUCTURE", parseStatus: "PARSE_FAILED" });
    const three = record({ providerRef: "nano:luna", failureClass: null }), four = record({ sealed: null });
    const five = record({ site: "WEB:read1:2:1", providerRef: "nano:luna", failureClass: "STRUCTURE", parseStatus: "PARSE_FAILED" });
    const notes = new Map<string, string | null>([[one.artifactId, ZOD_NOTE], [two.artifactId, PARSER_NOTE], [three.artifactId, JUDGE_NOTE],
      [five.artifactId, null]]);
    const { output, stdout, stderr } = recorder(), { open, calls } = access(read([one, two, three, four, five]), opening(notes));
    expect(await runPastRefusalsCli([], output, open)).toBe(0);
    expect(calls).toEqual(["open:real", `read:start..first-coded:${String(PAST_REFUSALS_MAX_RECORDS)}`, "close"]);
    expect(stderr).toEqual([]);
    const text = stdout.join("");
    expect(text).toBe([
      "Past refusal reasons: why AI replies were refused before the rule codes were kept in the clear. Counts only.",
      "Covered: 2026-11-02 to 2026-12-07 (UTC days); asked: the first day to before the first reply with rule codes in the clear (2026-12-08) | considered 5 | opened 4 | not opened 1",
      "Sealed without the check's note: 1 reply, shown by its status only, never as a rule.",
      "Rule codes outside the known list: 0 different, counted as OTHER.",
      "",
      "By kind of call, AI, failure class and rule (replies with the check's note; each rule counted once per reply)",
      "Kind               AI                Class      Rule                           Replies",
      "JUDGE:review       nano:luna         -          invalid_union                        1",
      "JUDGE:review       nano:luna         -          too_big                              1",
      "JUDGE:review       preview:glm-test  CONTENT    TEXT_NOT_IN_QUESTION_LANGUAGE        1",
      "JUDGE:review       preview:glm-test  CONTENT    invalid_type                         1",
      "JUDGE:review       preview:glm-test  CONTENT    unrecognized_keys                    1",
      "STORY:STORYTELLER  preview:glm-test  STRUCTURE  PARSE_FAILED                         1",
      "",
      "By rule",
      "Rule                           Replies",
      "PARSE_FAILED                         1",
      "TEXT_NOT_IN_QUESTION_LANGUAGE        1",
      "invalid_type                         1",
      "invalid_union                        1",
      "too_big                              1",
      "unrecognized_keys                    1",
      "",
      "Sealed without the check's note, by kind of call, AI, failure class and status (no rule can be read)",
      "Kind       AI         Class      Status        Replies",
      "WEB:read1  nano:luna  STRUCTURE  PARSE_FAILED        1",
      "",
      "Not opened, by reason",
      "Reason      Replies",
      "NOT_SEALED        1",
      "",
      "Totals: 4 replies opened, 3 with the check's note, 6 rule mentions (one reply can break more than one rule).",
      ""
    ].join("\n"));
    for (const secret of SECRETS) expect(text, secret).not.toContain(secret);
    for (const id of [one, two, three, four, five].map((made) => made.artifactId)) expect(text).not.toContain(id);
    expect(text).not.toMatch(/\d{2}:\d{2}/u);
  });

  it("prints a provider reference or a class that is not a plain code as ?", async () => {
    const odd = record({ providerRef: "Marisol's harbour model", failureClass: "seventeen bells" });
    const { output, stdout } = recorder(), { open } = access(read([odd]), opening(new Map([[odd.artifactId, ZOD_NOTE]])));
    expect(await runPastRefusalsCli([], output, open)).toBe(0);
    expect(stdout.join("")).toContain("JUDGE:review  ?   ?      invalid_type");
    for (const secret of SECRETS) expect(stdout.join(""), secret).not.toContain(secret);
  });

  it("prints a rule code only from the known list: any other is OTHER, counted by how many different, and its text never appears", async () => {
    const capitals = issues(
      { code: "custom", path: ["verdict_body"], message: "HARBOURBELLSECRET" },
      { code: "custom", path: [], message: "TEXT_NOT_IN_QUESTION_LANGUAGE" }
    );
    const one = record(), two = record(), three = record();
    const notes = new Map<string, string | null>([[one.artifactId, capitals], [two.artifactId, "LANTERN_KEEPER_WORD@$,too_big@$"],
      [three.artifactId, capitals]]);
    const { output, stdout } = recorder(), { open } = access(read([one, two, three]), opening(notes));
    expect(await runPastRefusalsCli([], output, open)).toBe(0);
    const text = stdout.join("");
    expect(text).toContain("Rule codes outside the known list: 2 different, counted as OTHER.");
    expect(text).toContain("JUDGE:review  preview:glm-test  CONTENT  OTHER                                3");
    expect(text).toContain("JUDGE:review  preview:glm-test  CONTENT  TEXT_NOT_IN_QUESTION_LANGUAGE        2");
    expect(text).toContain("JUDGE:review  preview:glm-test  CONTENT  too_big                              1");
    for (const secret of ["HARBOURBELLSECRET", "LANTERN_KEEPER_WORD", "HARBOUR", "LANTERN"]) expect(text, secret).not.toContain(secret);
  });

  it("knows the schema library's whole list of issue codes, the follow-up's step codes and the two statuses, and nothing else", () => {
    expect([...SCHEMA_ISSUE_CODES].sort()).toEqual(Object.values(z.ZodIssueCode).sort());
    for (const code of ["invalid_type", "custom", "TEXT_NOT_IN_QUESTION_LANGUAGE", "MAP_WRONG_LANGUAGE", "PARSE_FAILED", "SCHEMA_FAILED"]) {
      expect(PAST_REFUSALS_KNOWN_CODES.has(code), code).toBe(true);
    }
    for (const code of ["HARBOURBELLSECRET", "MISSING_FIELD", "OTHER", "Marisol"]) expect(PAST_REFUSALS_KNOWN_CODES.has(code), code).toBe(false);
  });

  it("says so when there is nothing to open", async () => {
    const { output, stdout } = recorder(), { open } = access(read([], { firstDay: null, lastDay: null, groups: [] }), opening(new Map()));
    expect(await runPastRefusalsCli([], output, open)).toBe(0);
    expect(stdout.join("")).toBe([
      "Past refusal reasons: why AI replies were refused before the rule codes were kept in the clear. Counts only.",
      "Covered: no refused reply without rule codes in this span; asked: the first day to before the first reply with rule codes in the clear (2026-12-08) | considered 0 | opened 0 | not opened 0",
      "Sealed without the check's note: 0 replies, shown by their status only, never as a rule.",
      "Rule codes outside the known list: 0 different, counted as OTHER.",
      "",
      "Totals: 0 replies opened, 0 with the check's note, 0 rule mentions (one reply can break more than one rule).",
      ""
    ].join("\n"));
  });
});

describe("a record that cannot be opened is counted, never fatal", () => {
  it("counts each failure by its code, never its message, and opens the rest", async () => {
    const good = record(), gone = record(), erased = record(), broken = record(), shapeless = record(), plain = record({ sealed: null });
    const failures = new Map<string, unknown>([
      [gone.artifactId, new TypedDomainError("RUN_CONTENT_KEY_UNRESOLVED", "RUN_CONTENT_KEY_UNRESOLVED")],
      [erased.artifactId, Object.assign(new Error("Private content is no longer available"), { code: "PRIVATE_CONTENT_ERASED" })],
      [broken.artifactId, new Error("connect ECONNREFUSED 10.0.0.1:5432 password=Marisol-harbour")]
    ]);
    const openDetail: OpenRefusalDetail = async (opened) => {
      const failure = failures.get(opened.artifactId);
      if (failure !== undefined) throw failure;
      if (opened.artifactId === shapeless.artifactId) return refusalDetailOf(["Marisol rang the harbour bell"]);
      return refusalDetailOf({ rawText: REPLY, parseErrorDetail: ZOD_NOTE });
    };
    const { output, stdout, stderr } = recorder(), { open } = access(read([good, gone, erased, broken, shapeless, plain]), openDetail);
    expect(await runPastRefusalsCli([], output, open)).toBe(0);
    expect(stderr).toEqual([]);
    const text = stdout.join("");
    expect(text).toContain("| considered 6 | opened 1 | not opened 5");
    expect(text).toContain([
      "Not opened, by reason",
      "Reason                      Replies",
      "NOT_SEALED                        1",
      "OPEN_FAILED                       1",
      "PRIVATE_CONTENT_ERASED            1",
      "RECORD_SHAPE_UNKNOWN              1",
      "RUN_CONTENT_KEY_UNRESOLVED        1"
    ].join("\n"));
    for (const secret of [...SECRETS, "ECONNREFUSED", "password", "no longer available"]) expect(text, secret).not.toContain(secret);
  });

  it("reads only the note from an opened record, and refuses a record of any other shape by its code", () => {
    expect(refusalDetailOf({ rawText: REPLY, parseErrorDetail: ZOD_NOTE })).toBe(ZOD_NOTE);
    expect(refusalDetailOf({ rawText: REPLY, parseErrorDetail: null })).toBeNull();
    for (const opened of [null, "text", [REPLY], { rawText: REPLY }, { rawText: REPLY, parseErrorDetail: 7 }]) {
      expect(() => refusalDetailOf(opened), JSON.stringify(opened)).toThrowError(TypedDomainError);
    }
  });

  it("turns a failure into a printable code, and anything else into OPEN_FAILED", () => {
    expect(pastRefusalOpenFailureCode(new TypedDomainError("CRYPTO_AUTHENTICATION_FAILED", "x"))).toBe("CRYPTO_AUTHENTICATION_FAILED");
    expect(pastRefusalOpenFailureCode(new Error("PRIVATE_STREAM_CLOSED"))).toBe("PRIVATE_STREAM_CLOSED");
    expect(pastRefusalOpenFailureCode(Object.assign(new Error("x"), { code: "57014" }))).toBe("OPEN_FAILED");
    expect(pastRefusalOpenFailureCode(new Error("Marisol rang the harbour bell"))).toBe("OPEN_FAILED");
    expect(pastRefusalOpenFailureCode("RUN_CONTENT_KEY_UNRESOLVED")).toBe("OPEN_FAILED");
  });
});

describe("a dry run opens nothing", () => {
  it("asks for no keys, reads the candidates' clear columns only, and never calls the opening", async () => {
    const opened: string[] = [];
    const served = read([record(), record({ sealed: null })], {
      groups: [
        { site: "JUDGE:review:#", providerRef: "preview:glm-test", failureClass: "CONTENT", sealed: 3, count: 3 },
        { site: "JUDGE:review:#", providerRef: "preview:glm-test", failureClass: "CONTENT", sealed: 0, count: 1 },
        { site: "STORY:STORYTELLER:1", providerRef: "nano:luna", failureClass: null, sealed: 2, count: 2 }
      ],
      considered: 6
    });
    const { output, stdout, stderr } = recorder(), { open, calls } = access(served, opening(new Map(), opened));
    expect(await runPastRefusalsCli(["--dry-run"], output, open)).toBe(0);
    expect(calls).toEqual(["open:dry", "read:start..first-coded:0", "close"]);
    expect(opened).toEqual([]);
    expect(stderr).toEqual([]);
    expect(stdout.join("")).toBe([
      "Past refusal reasons, dry run: nothing was opened. Counts only.",
      "Covered: 2026-11-02 to 2026-12-07 (UTC days); asked: the first day to before the first reply with rule codes in the clear (2026-12-08) | considered 6 | sealed 5 | not sealed 1 | a real run opens at most 6",
      "",
      "By kind of call, AI and failure class",
      "Kind               AI                Class    Replies",
      "JUDGE:review       preview:glm-test  CONTENT        4",
      "STORY:STORYTELLER  nano:luna         -              2",
      ""
    ].join("\n"));
  });
});

describe("the cap", () => {
  it("opens the oldest records up to the cap and counts the rest as OVER_CAP", async () => {
    const records = Array.from({ length: 7 }, () => record());
    const opened: string[] = [];
    const notes = new Map(records.map((made) => [made.artifactId, ZOD_NOTE] as const));
    const { output, stdout } = recorder(), { open, calls } = access(read(records), opening(notes, opened));
    expect(await runPastRefusalsCli(["--max", "3"], output, open)).toBe(0);
    expect(calls).toEqual(["open:real", "read:start..first-coded:3", "close"]);
    expect(opened).toEqual(records.slice(0, 3).map((made) => made.artifactId));
    expect(stdout.join("")).toContain("| considered 7 | opened 3 | not opened 4");
    expect(stdout.join("")).toContain("Reason    Replies\nOVER_CAP        4");
  });

  it("takes at most the hard cap, and the database read refuses more before it connects", async () => {
    expect(parsePastRefusalsArgs(["--max", String(PAST_REFUSALS_MAX_RECORDS)])?.max).toBe(PAST_REFUSALS_MAX_RECORDS);
    expect(parsePastRefusalsArgs(["--max", String(PAST_REFUSALS_MAX_RECORDS + 1)])).toBeNull();
    expect(parsePastRefusalsArgs([])?.max).toBe(PAST_REFUSALS_MAX_RECORDS);
    const pool = { connect: async () => { throw new Error("connected"); } } as never;
    await expect(new PostgresPastRefusalsSource(pool).read({ from: null, to: null }, PAST_REFUSALS_MAX_RECORDS + 1))
      .rejects.toThrowError(/^PAST_REFUSALS_USAGE$/u);
  });
});

describe("the past refusals command", () => {
  it("reads the arguments as one request, or none", () => {
    expect(parsePastRefusalsArgs([])).toEqual({ from: null, to: null, max: PAST_REFUSALS_MAX_RECORDS, dryRun: false });
    expect(parsePastRefusalsArgs(["--dry-run", "--from", "2026-11-02"])).toEqual({ from: "2026-11-02", to: null, max: PAST_REFUSALS_MAX_RECORDS, dryRun: true });
    expect(parsePastRefusalsArgs(["--from", "2026-11-02", "--to", "2026-11-02", "--max", "12"]))
      .toEqual({ from: "2026-11-02", to: "2026-11-02", max: 12, dryRun: false });
    for (const args of [["--json"], ["--from"], ["--from", "2026-02-30"], ["--from", "2026-11-07", "--to", "2026-11-01"], ["--max", "0"],
      ["--max", "1.5"], ["--max", "-3"], ["--dry-run", "--dry-run"], ["--to", "2026-11-01", "--to", "2026-11-02"], ["2026-11-01"]]) {
      expect(parsePastRefusalsArgs(args), args.join(" ")).toBeNull();
    }
  });

  it("refuses arguments it cannot read before anything is opened", async () => {
    const { output, stdout, stderr } = recorder(), { open, calls } = access(read([]), opening(new Map()));
    expect(await runPastRefusalsCli(["--days", "7"], output, open)).toBe(2);
    expect(stderr).toEqual(["PAST_REFUSALS_USAGE\n"]);
    expect(stdout).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("passes the days asked for to the read, and says them in the header line", async () => {
    const { output, stdout } = recorder(), { open, calls } = access(read([]), opening(new Map()));
    expect(await runPastRefusalsCli(["--from", "2026-11-02", "--to", "2026-11-30"], output, open)).toBe(0);
    expect(calls).toEqual(["open:real", `read:2026-11-02..2026-11-30:${String(PAST_REFUSALS_MAX_RECORDS)}`, "close"]);
    expect(stdout.join("")).toContain("; asked: 2026-11-02 to 2026-11-30 | considered 0");
  });

  it("prints a failure as one code and never its message, and still closes the connection", async () => {
    const cases: readonly [unknown, string][] = [
      [new TypedDomainError("PAST_REFUSALS_ROW_INVALID", "A count is not a whole number"), "PAST_REFUSALS_ROW_INVALID"],
      [new TypedDomainError("Marisol rang the harbour bell", "x"), "PAST_REFUSALS_FAILED"],
      [new TypeError("PAST_REFUSALS_CONNECTION_NOT_READ_ONLY"), "PAST_REFUSALS_CONNECTION_NOT_READ_ONLY"],
      [new TypeError("DATABASE_URL_TLS_REQUIRED:DATABASE_URL"), "DATABASE_URL_TLS_REQUIRED:DATABASE_URL"],
      [Object.assign(new Error("invalid"), { name: "ZodError" }), "PAST_REFUSALS_ENVIRONMENT_INVALID"],
      [Object.assign(new Error("Key file mode is wrong for /var/lib/debateai/keys"), { code: "CRYPTO_CUSTODY_MODE_INVALID" }), "CRYPTO_CUSTODY_MODE_INVALID"],
      [new Error("connect ECONNREFUSED 10.0.0.1:5432 password=secret"), "PAST_REFUSALS_FAILED"]
    ];
    for (const [error, code] of cases) {
      const calls: string[] = [];
      const open: OpenPastRefusals = async () => ({
        source: { read: async () => { throw error; } }, openDetail: null, close: async () => { calls.push("close"); }
      });
      const { output, stdout, stderr } = recorder();
      expect(await runPastRefusalsCli(["--dry-run"], output, open)).toBe(1);
      expect(stderr).toEqual([`${code}\n`]);
      expect(stdout).toEqual([]);
      expect(calls).toEqual(["close"]);
    }
    const { output, stderr } = recorder();
    expect(await runPastRefusalsCli([], output, async () => { throw new TypeError("PAST_REFUSALS_PRINCIPAL_INVALID"); })).toBe(1);
    expect(stderr).toEqual(["PAST_REFUSALS_PRINCIPAL_INVALID\n"]);
  });

  it("refuses a real run without the runner's key settings, and a dry run needs none", async () => {
    const { output, stderr } = recorder();
    const open: OpenPastRefusals = async () => ({ source: { read: async () => read([]) }, openDetail: null, close: async () => undefined });
    expect(await runPastRefusalsCli([], output, open)).toBe(1);
    expect(stderr).toEqual(["PAST_REFUSALS_KEYS_NOT_CONFIGURED\n"]);
    expect(pastRefusalsKeySettingsOf({ CONTENT_ENCRYPTION_ENABLED: "true", KEK_PATH: "/k", USER_DEK_STORE_PATH: "/s" }))
      .toEqual({ kekPath: "/k", userDekStorePath: "/s" });
    for (const environment of [{ CONTENT_ENCRYPTION_ENABLED: "false", KEK_PATH: "/k", USER_DEK_STORE_PATH: "/s" },
      { CONTENT_ENCRYPTION_ENABLED: "true", USER_DEK_STORE_PATH: "/s" }, { CONTENT_ENCRYPTION_ENABLED: "true", KEK_PATH: "/k" }]) {
      expect(() => pastRefusalsKeySettingsOf(environment)).toThrowError(/^PAST_REFUSALS_KEYS_NOT_CONFIGURED$/u);
    }
  });

  it("reads only through a read-only connection with a statement timeout, and in production only as the runner's own principal", async () => {
    const pool = (role: string, readOnly: string, timeout = "30s") =>
      ({ query: async () => ({ rows: [{ role, read_only: readOnly, statement_timeout: timeout }] }) }) as never;
    await expect(assertPastRefusalsConnection(pool("debateai_prod_runner_runtime", "on"), true)).resolves.toBeUndefined();
    await expect(assertPastRefusalsConnection(pool("anyone", "on"), false)).resolves.toBeUndefined();
    await expect(assertPastRefusalsConnection(pool("debateai_prod_runner_runtime", "off"), true))
      .rejects.toThrowError(/^PAST_REFUSALS_CONNECTION_NOT_READ_ONLY$/u);
    await expect(assertPastRefusalsConnection(pool("debateai_prod_runner_runtime", "on", "0"), true))
      .rejects.toThrowError(/^PAST_REFUSALS_STATEMENT_TIMEOUT_MISSING$/u);
    await expect(assertPastRefusalsConnection(pool("debateai_prod_api_system", "on"), true)).rejects.toThrowError(/^PAST_REFUSALS_PRINCIPAL_INVALID$/u);
  });

  it("takes the runner's settings through its own loader, with the production floors", () => {
    const host = "postgresql://runner@localhost/debateai?host=/var/run/postgresql";
    expect(parsePastRefusalReasonsEnvironment({
      DATABASE_URL: host, NODE_ENV: "production", CONTENT_ENCRYPTION_ENABLED: "true", KEK_PATH: "/etc/debateai/kek", USER_DEK_STORE_PATH: "/var/lib/debateai/keys",
      DEBATEAI_CUSTODY_GROUP: "debateai-keys", PROVIDER_REF: "x"
    })).toEqual({
      DATABASE_URL: host, NODE_ENV: "production", CONTENT_ENCRYPTION_ENABLED: "true", KEK_PATH: "/etc/debateai/kek", USER_DEK_STORE_PATH: "/var/lib/debateai/keys",
      DEBATEAI_CUSTODY_GROUP: "debateai-keys"
    });
    expect(() => parsePastRefusalReasonsEnvironment({ DATABASE_URL: "postgresql://runner:pw@db.example.test/debateai", NODE_ENV: "production",
      CONTENT_ENCRYPTION_ENABLED: "true" })).toThrowError(/^DATABASE_URL_TLS_REQUIRED:DATABASE_URL$/u);
    expect(() => parsePastRefusalReasonsEnvironment({ DATABASE_URL: host, NODE_ENV: "production" }))
      .toThrowError(/^CONTENT_ENCRYPTION_REQUIRED_IN_PRODUCTION$/u);
    expect(() => parsePastRefusalReasonsEnvironment({ NODE_ENV: "production" })).toThrow();
  });

  it("is a package script, reads no process.env itself, opens only the reply record's carrier, and states how it runs on the host", async () => {
    const [manifest, cli, core] = await Promise.all([
      readFile(new URL("../../package.json", import.meta.url), "utf8"),
      readFile(new URL("../../apps/runner/src/past-refusal-reasons-cli.ts", import.meta.url), "utf8"),
      readFile(new URL("../../apps/runner/src/past-refusal-reasons.ts", import.meta.url), "utf8")
    ]);
    const scripts = (JSON.parse(manifest) as { scripts: Record<string, string> }).scripts;
    expect(scripts["ops:past-refusal-reasons"]).toBe("tsx apps/runner/src/past-refusal-reasons-cli.ts");
    for (const source of [cli, core]) expect(source).not.toContain(["process", "env"].join("."));
    expect(cli).toContain("loadPastRefusalReasonsEnvironment()");
    expect(cli).toContain("--property=EnvironmentFile=/etc/debateai/runner.env");
    expect(cli).toContain("--property=SupplementaryGroups=debateai-custody");
    // The only sealed carrier it opens is the reply record's; it never reads the reply's clear column or a prompt.
    expect([...core.matchAll(/"(?:ledger|core|identity|serve)\.[a-z_]+"/gu)].map(([carrier]) => carrier)).toEqual(['"ledger.raw_artifact"']);
    expect(core).not.toMatch(/raw_text|call_prompt|rawText\b(?!, parseErrorDetail)/u);
    // Nothing is written: no statement that changes a row, a table or a setting outside the read-only transaction.
    expect(core).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY)\b/u);
  });
});
