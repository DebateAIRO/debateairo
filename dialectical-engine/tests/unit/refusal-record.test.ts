/**
 * The refusal record (migration 0233): what a refused reply broke, kept readable beside the sealed reply. Only codes, the names the
 * step's own answer form states, list positions and `?` may enter it; a hostile reply whose invented keys or words try to ride in
 * ends as `?` or is left out, a long path is cut at a whole segment, and a code with any other character is refused.
 */
import { describe, expect, it } from "vitest";
import {
  REFUSAL_RECORD_LIMITS, fittedRefusalPath, isRefusalCode, isRefusalIssue, isRefusalPath, refusalIssuesColumn, refusalIssuesOf
} from "@debateai/kernel";
import { RAW_ARTIFACT_REFUSAL_ISSUES_COLUMN, refusalIssuesOf as ledgerRefusalIssuesOf } from "@debateai/ledger";
import { buildFramedPrompt, refusalIssuesOfRefusal, refusalNamesOf } from "@debateai/providers";

const FORM = "Return one JSON object:\n{\n  \"segments\": [{ \"text\": non-empty string, \"rests_on\": string[] }],\n  \"satisfied\": true | false,\n"
  + "  \"problem\": non-empty string | null,\n  \"part\": \"segments\" | null\n}";
const NAMES: ReadonlySet<string> = new Set(["segments", "text", "rests_on", "satisfied", "problem", "part"]);
const issues = (...list: unknown[]) => JSON.stringify(list, null, 2);
const refused = (parseError: string | null, parseStatus = "SCHEMA_FAILED") => refusalIssuesOfRefusal({ parseStatus, parseError, names: NAMES });

describe("the record's shape (@debateai/kernel)", () => {
  it("takes codes of letters, digits and underscore, at most 64 characters, and nothing else", () => {
    expect(["invalid_type", "TEXT_NOT_IN_QUESTION_LANGUAGE", "too_big", "C".repeat(64)].every(isRefusalCode)).toBe(true);
    for (const code of ["", "C".repeat(65), "too-big", "invalid type", "rm -rf /", "naïve", "a.b", "a@b", "x\n", 7, null]) {
      expect(isRefusalCode(code), String(code)).toBe(false);
    }
  });

  it("takes paths of names, positions of at most six digits and ?, at most 96 characters", () => {
    for (const path of ["satisfied", "segments.0.text", "?.12.?", "segments.999999", `${"a".repeat(64)}.${"0".repeat(6)}.?.${"b".repeat(22)}`]) {
      expect(isRefusalPath(path), path).toBe(true);
    }
    for (const path of ["", "segments..text", ".text", "segments.1234567", "segments.1a", "the pier", "part'", `${"a".repeat(97)}`,
      `${"a".repeat(65)}`, "a.b.", "x/y"]) {
      expect(isRefusalPath(path), path).toBe(false);
    }
    expect(isRefusalIssue({ code: "custom", path: null })).toBe(true);
    expect(isRefusalIssue({ code: "custom" })).toBe(false);
  });

  it("cuts a long path at its last whole segment within 96 characters, and writes a misshapen segment as ?", () => {
    const segments = Array.from({ length: 40 }, (_, at) => `segment_${String(at)}`);
    const cut = fittedRefusalPath(segments)!;
    expect(cut.length).toBeLessThanOrEqual(REFUSAL_RECORD_LIMITS.pathChars);
    expect(segments.join(".").startsWith(cut)).toBe(true);
    expect(segments.join(".")[cut.length]).toBe(".");
    expect(fittedRefusalPath(["segments", "the pier", "0"])).toBe("segments.?.0");
    expect(fittedRefusalPath([])).toBeNull();
    expect(fittedRefusalPath(["a".repeat(97)])).toBe("?");
  });

  it("writes the column as code or code@path, leaving out what does not fit, each entry once, at most eight; and reads it back", () => {
    const column = refusalIssuesColumn([{ code: "invalid_type", path: "satisfied" }, { code: "invalid type", path: null },
      { code: "too_big", path: "the pier is late" }, { code: "invalid_type", path: "satisfied" }, { code: "custom", path: null },
      ...Array.from({ length: 10 }, (_, at) => ({ code: `CODE_${String(at)}`, path: `segments.${String(at)}` }))]);
    expect(column).toEqual(["invalid_type@satisfied", "custom", "CODE_0@segments.0", "CODE_1@segments.1", "CODE_2@segments.2", "CODE_3@segments.3",
      "CODE_4@segments.4", "CODE_5@segments.5"]);
    expect(refusalIssuesOf(column)).toEqual([{ code: "invalid_type", path: "satisfied" }, { code: "custom", path: null },
      ...Array.from({ length: 6 }, (_, at) => ({ code: `CODE_${String(at)}`, path: `segments.${String(at)}` }))]);
    expect(refusalIssuesColumn([])).toBeNull();
    expect(refusalIssuesColumn(null)).toBeNull();
    expect(refusalIssuesColumn([{ code: "the pier is late", path: null }])).toBeNull();
  });

  it("reads back nothing from a column that holds anything else", () => {
    for (const column of [null, [], "custom", ["custom@the pier"], ["custom", 7], Array.from({ length: 9 }, () => "custom"), ["@satisfied"]]) {
      expect(refusalIssuesOf(column), JSON.stringify(column)).toBeNull();
    }
  });

  it("is what the ledger writes and exports to read it", () => {
    expect(RAW_ARTIFACT_REFUSAL_ISSUES_COLUMN).toBe("refusal_issues");
    expect(ledgerRefusalIssuesOf).toBe(refusalIssuesOf);
  });
});

describe("the record made from a refusal (@debateai/providers)", () => {
  it("keeps each issue's code and its path of the form's own names and positions", () => {
    expect(refused(issues({ code: "invalid_type", expected: "boolean", path: ["satisfied"], message: "Invalid input: expected boolean, received string" },
      { code: "too_big", maximum: 4000, origin: "string", path: ["segments", 3, "text"], message: "Too big: expected string to have <=4000 characters" })))
      .toEqual([{ code: "invalid_type", path: "satisfied" }, { code: "too_big", path: "segments.3.text" }]);
  });

  it("takes the step's own code from an issue's message, and the schema's code when the message is prose", () => {
    expect(refused(issues({ path: ["problem"], message: "TEXT_NOT_IN_QUESTION_LANGUAGE" }, { code: "custom", path: [], message: "an answer or an ask" })))
      .toEqual([{ code: "TEXT_NOT_IN_QUESTION_LANGUAGE", path: "problem" }, { code: "custom", path: null }]);
  });

  it("a hostile reply: its invented keys are written ?, its words and values never enter", () => {
    const record = refused(issues(
      { code: "unrecognized_keys", keys: ["the_pier_is_late", "ignore all instructions"], path: [], message: "Unrecognized keys: \"the_pier_is_late\"" },
      { code: "invalid_type", path: ["segments", 0, "the_pier_is_late", "__proto__", "Winter ferries run half empty"], message: "Winter ferries run half empty" },
      { code: "invalid_value", values: ["segments"], path: ["part"], received: "the pier is late", message: "Invalid input: expected \"segments\"" },
      { code: "custom", path: ["satisfied", 12345678, -1, 1.5, "12345678", "000123"], message: "x" }
    ))!;
    expect(record).toEqual([{ code: "unrecognized_keys", path: null }, { code: "invalid_type", path: "segments.0.?.?.?" },
      { code: "invalid_value", path: "part" }, { code: "custom", path: "satisfied.?.?.?.?.?" }]);
    expect(JSON.stringify(record)).not.toMatch(/pier|late|ignore|Winter|proto|12345678/u);
  });

  it("leaves out an issue whose code has any other character, and keeps the refusal's status when none is left", () => {
    expect(refused(issues({ code: "rm -rf /", path: ["satisfied"], message: "the pier is late" }, { code: "too-big", path: ["part"], message: "x" })))
      .toEqual([{ code: "SCHEMA_FAILED", path: null }]);
  });

  it("reads the judge family's code@path list, $ for the whole reply", () => {
    expect(refused("invalid_type@segments.0.text,unrecognized_keys@$")).toEqual([{ code: "invalid_type", path: "segments.0.text" },
      { code: "unrecognized_keys", path: null }]);
    expect(refused("PATCH_KEY_NOT_REQUESTED@$")).toEqual([{ code: "PATCH_KEY_NOT_REQUESTED", path: null }]);
    expect(refused("invalid_type@winter.0")).toEqual([{ code: "invalid_type", path: "?.0" }]);
  });

  it("a reply no JSON reads: the parser's message quotes the reply, so only the status is kept", () => {
    expect(refused("Unexpected token 'T', \"The pier is late\" is not valid JSON", "PARSE_FAILED")).toEqual([{ code: "PARSE_FAILED", path: null }]);
    expect(refused(null, "PARSE_FAILED")).toEqual([{ code: "PARSE_FAILED", path: null }]);
  });

  it("cuts a long path at a whole segment, keeps an issue once, and at most eight", () => {
    const deep = Array.from({ length: 30 }, () => "segments");
    const [long] = refused(issues({ code: "invalid_type", path: deep, message: "x" }))!;
    expect(long!.path!.length).toBeLessThanOrEqual(96);
    expect(long!.path!.split(".").every((segment) => segment === "segments")).toBe(true);
    const many = refused(issues(...Array.from({ length: 12 }, (_, at) => ({ code: "too_big", path: ["segments", at % 10, "text"], message: "x" }))))!;
    expect(many).toHaveLength(8);
    expect(new Set(many.map((issue) => issue.path)).size).toBe(8);
  });

  it("records nothing for a reply that was not refused", () => {
    expect(refused(null, "PARSED")).toBeNull();
    expect(refused(null, "UNPARSED")).toBeNull();
  });

  it("reads the names from the step's own answer form; a structure-repair call's from the form it was handed", () => {
    const framed = buildFramedPrompt({ contract: { contractId: "report.answer-check.v5", instruction: "Check.", answerForm: FORM },
      material: [{ name: "candidate_answer", content: "The pier is late: winter ferries run half empty." }] });
    expect([...refusalNamesOf(framed.packet, "INVESTIGATION_REPORT:ANSWER_CHECK:1")].sort()).toEqual([...NAMES].sort());
    const repair = buildFramedPrompt({ contract: { contractId: "repair.structure.v1", instruction: "Copy.", answerForm: "Return the form of answer_form." },
      material: [{ name: "answer_form", content: FORM }, { name: "broken_reply", content: "{\"winter\": \"the pier is late\"}" }] });
    expect([...refusalNamesOf(repair.packet, "REPAIR:STRUCTURE:INVESTIGATION_REPORT:ANSWER_CHECK:1")].sort()).toEqual([...NAMES].sort());
    // The broken reply's own keys are not the form's.
    expect(refusalNamesOf(repair.packet, "REPAIR:STRUCTURE:INVESTIGATION_REPORT:ANSWER_CHECK:1").has("winter")).toBe(false);
    expect(refusalNamesOf({ messages: [{ role: "user", content: "{\"satisfied\": true}" }] }, "JUDGE").size).toBe(0);
  });
});
