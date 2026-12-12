/**
 * THE TEAM ALARM LINE. Some checks of ours used to end a task a person had paid for; they now let the task go on in a softer way,
 * and each time that happens the team must hear of it. This writes one journal line of its own kind (`TEAM_ALARM_KIND`), which the
 * team's tools can list and send on. It carries codes, ids, counts and positions only: a value that does not look like one is
 * written as `UNSHOWN`, so nothing a person typed, no page text and no AI reply can reach the journal through it.
 */

/** The `kind` of every team alarm line. */
export const TEAM_ALARM_KIND = "DEBATEAI_TEAM_ALARM" as const;

/** What an alarm's facts may be: an id or code, a whole number, a yes or no, or nothing. */
export type TeamAlarmFact = string | number | boolean | null;

/** An alarm's own name: an upper-case code. */
const ALARM_NAME = /^[A-Z][A-Z0-9_]{0,95}$/u;
/** A fact's name: a lower camel-case word. */
const FACT_NAME = /^[a-z][A-Za-z0-9]{0,63}$/u;
/**
 * A string fact: an id, a code, a call-site key or a model's name as a vendor writes it (letters, digits and `. _ - : / @ + # >`,
 * the last for a cross-exchange's key such as `JUDGE:cross-root:0->1`), with no space, at most 200 characters.
 */
const FACT_STRING = /^[A-Za-z0-9._:/@+#>-]{0,200}$/u;

/** The fact as written on the line: a value that is not a code, an id or a whole number becomes `UNSHOWN`. */
function shownFact(value: TeamAlarmFact): TeamAlarmFact {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : "UNSHOWN";
  return typeof value === "string" && FACT_STRING.test(value) ? value : "UNSHOWN";
}

/** The line `teamAlarm` writes, as an object (for a test, or for a caller that keeps its own journal). */
export function teamAlarmLine(alarm: string, facts: Readonly<Record<string, TeamAlarmFact>> = {}): Readonly<Record<string, TeamAlarmFact>> {
  const line: Record<string, TeamAlarmFact> = { kind: TEAM_ALARM_KIND, alarm: ALARM_NAME.test(alarm) ? alarm : "UNSHOWN" };
  for (const [name, value] of Object.entries(facts)) {
    if (!FACT_NAME.test(name) || name === "kind" || name === "alarm") continue;
    line[name] = shownFact(value);
  }
  return Object.freeze(line);
}

/**
 * Where a process also hands each alarm line once it is in the journal: the runner and the API each install one at start, a bounded
 * background queue that keeps the line as a row the Team page lists (packages/db team-alarm-rows.ts). It must return at once and
 * never throw; it is handed the line exactly as the journal got it.
 */
export type TeamAlarmSink = (line: Readonly<Record<string, TeamAlarmFact>>) => void;

let installedSink: TeamAlarmSink | null = null;

/** Installs this process's one sink, or, with null, takes it away. A second install replaces the first. */
export function setTeamAlarmSink(sink: TeamAlarmSink | null): void {
  installedSink = sink;
}

/**
 * Writes one team alarm line to the journal, then hands the same line to the process's sink, if one is installed. It never throws: an
 * alarm that cannot be written must not end the task it reports, and the journal line comes first whatever the sink does.
 */
export function teamAlarm(alarm: string, facts: Readonly<Record<string, TeamAlarmFact>> = {}): void {
  let line: Readonly<Record<string, TeamAlarmFact>> | undefined;
  try {
    line = teamAlarmLine(alarm, facts);
    console.warn(JSON.stringify(line));
  } catch {
    // Nothing: the journal is the alarm's first way out, and the sink below its second.
  }
  const sink = installedSink;
  if (line === undefined || sink === null) return;
  try {
    sink(line);
  } catch {
    // Nothing: a sink that fails loses its row, never the task.
  }
}
