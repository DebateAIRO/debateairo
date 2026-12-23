import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RightNowPageSchema } from "@debateai/contract";

/**
 * The counts of each minute (migration 0277) can hold no question, no answer, no person, no account, no debate's or call's id and no
 * amount of money, because no column has room for one. Every column of the five tables is named here with its type and, for a text, the
 * rule that closes it; a column added, renamed or loosened fails, and whoever adds it must say here what it is.
 */
const sql = readFileSync(fileURLToPath(new URL("../../migrations/0277_right_now_counts.sql", import.meta.url)), "utf8");
const COLUMNS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  right_now_minute: { minute: "timestamptz", written_at: "timestamptz", release_key: "text", release_since: "timestamptz", running: "integer", places: "integer" },
  right_now_waiting: { minute: "timestamptz", reason: "text", debates: "integer", digs: "integer", people: "integer", oldest_seconds: "integer" },
  right_now_gate: { minute: "timestamptz", gate: "text", day: "date", status: "text", status_since: "timestamptz", seen_at: "timestamptz", stop_reason: "text", may_reopen: "boolean",
    used_share: "integer", held_share: "integer", at_limit: "boolean", near_limit: "boolean", tight_minutes: "integer", calls_today: "integer", calls_max: "integer", calls_out: "integer", unbilled_refusals: "integer", models: "text[]", usual_seconds: "integer",
    now_seconds: "integer", check_at: "timestamptz", check_answered: "boolean", check_why: "text" },
  right_now_calls: { minute: "timestamptz", gate: "text", answered: "integer", timed_out: "integer", refused: "integer", failed: "integer" },
  right_now_mail: { mail_no: "bigint", kind: "text", gate: "text", day: "date", tries: "smallint", claimed_at: "timestamptz", sent_at: "timestamptz", failed_at: "timestamptz" }
};
/** What closes each text: a list of words, or a pattern too narrow for a sentence, an address or an id. */
const CLOSED: Readonly<Record<string, string>> = {
  "right_now_minute.release_key": "release_key ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'",
  "right_now_waiting.reason": "reason IN ('AIS','SITE','PERSON','SITE_BUSY','SWITCHING','OTHER')",
  "right_now_gate.gate": "gate ~ '^[a-z][a-z0-9]{1,31}$'",
  "right_now_gate.status": "('ANSWERING','NO_CALLS','AT_LIMIT','TOO_SLOW','BUSY','FAILING','GATE_STOPPED','GATE_CLOSED','GATE_SILENT')",
  "right_now_gate.stop_reason": "stop_reason ~ '^[a-z][a-z0-9_]{0,63}$'",
  "right_now_gate.models": "pg_catalog.array_to_string(models, ',', '?') ~ '^[A-Za-z0-9._:/,-]*$'",
  "right_now_gate.check_why": "check_why IN ('TOO_SLOW','BUSY','AT_LIMIT','GATE','FAILED')",
  "right_now_calls.gate": "gate ~ '^[a-z][a-z0-9]{1,31}$'",
  "right_now_mail.kind": "kind IN ('EARLY','TEN_MINUTES','ONE_HOUR','DAILY','ALL_CLEAR')",
  "right_now_mail.gate": "gate ~ '^[a-z][a-z0-9]{1,31}$'"
};

/** Each table's text between its opening line and its end. */
const tables = [...sql.matchAll(/^CREATE TABLE IF NOT EXISTS core\.(\w+) \(\n([\s\S]*?)^\);/gmu)].map((match) => [match[1]!, match[2]!.replace(/--[^\n]*/gu, "")] as const);
/** A column's declaration starts a line at two spaces with its name and its type. */
const columnsOf = (body: string): Record<string, string> => Object.fromEntries([...body.matchAll(/^ {2}([a-z_]+) ([a-z]+(?:\[\])?)/gmu)].map((match) => [match[1]!, match[2]!]));

describe("the counts of each minute hold no content", () => {
  it("has exactly these tables with exactly these columns", () => {
    expect(Object.fromEntries(tables.map(([name, body]) => [name, columnsOf(body)]))).toEqual(COLUMNS);
    expect(sql.replace(/--[^\n]*/gu, "")).not.toMatch(/ALTER TABLE|ADD COLUMN|CREATE (?:UNLOGGED |TEMP |TEMPORARY )?TABLE (?!IF NOT EXISTS core\.right_now_)/u);
  });
  it("closes every text column by a rule of the database", () => {
    const texts = Object.entries(COLUMNS).flatMap(([table, columns]) => Object.entries(columns).filter(([, type]) => type.startsWith("text")).map(([column]) => `${table}.${column}`));
    expect(texts.sort()).toEqual(Object.keys(CLOSED).sort());
    for (const [column, rule] of Object.entries(CLOSED)) {
      const [table, name] = column.split(".") as [string, string];
      const body = tables.find(([candidate]) => candidate === table)![1];
      const declared = body.slice(body.search(new RegExp(`^ {2}${name} `, "mu")));
      const own = declared.slice(0, declared.slice(1).search(/^ {2}[A-Za-z]/mu) + 1);
      expect(own, column).toContain(rule);
    }
  });
  it("no column's type can hold an id or an amount, and no name speaks of one", () => {
    for (const [table, columns] of Object.entries(COLUMNS)) for (const [column, type] of Object.entries(columns)) {
      expect(["timestamptz", "date", "integer", "smallint", "bigint", "boolean", "text", "text[]"], `${table}.${column}`).toContain(type);
      expect(column, table).not.toMatch(/run_id|user|owner|account|person_|email|session|question|answer_text|usd|nano|micros|cost|price|spend|spent|pot|budget/u);
    }
  });
  it("the read has no key for one either", () => {
    const keys: string[] = [];
    const walk = (schema: unknown): void => {
      const def = (schema as { _zod?: { def?: Record<string, unknown> } })._zod?.def;
      if (def === undefined) return;
      if (def.type === "object") for (const [key, value] of Object.entries(def.shape as Record<string, unknown>)) { keys.push(key); walk(value); }
      for (const inner of ["element", "innerType"]) if (def[inner] !== undefined) walk(def[inner]);
    };
    walk(RightNowPageSchema);
    expect(keys.length).toBeGreaterThan(60);
    expect(keys.filter((key) => /(?:^|_)(?:id|ids|user|owner|account|session|question|usd|cost|price|spent|spend|pot|amount)(?:_|$)/u.test(key))).toEqual([]);
  });
});
