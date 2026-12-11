/**
 * THE LOCAL TRIAL OF THE DIG CHECK: the tables a person reads (summary.md) and every proposal written out (proposals-to-read.md), from the
 * records kept on disk. Pure: records in, text out. A call with no record yet shows as "pending", never as a pass or a refusal.
 */
import type { DigCheckVerdict } from "@debateai/judgement";
import type { DigTrialCase, DigTrialKind, QuestionTrialCase } from "../../../acceptance/dig-check-trial-cases.js";
import type { QuestionSubjects } from "../../../apps/api/src/question-check/subjects.js";
import {
  TOOLS, digCaseResultOf, offerCheckOf, offerVerdictOf, otherTool, partOfPointer, questionCallKey, questionHolds, questionReadingText, readQuestionAnswer,
  type DigCaseResult, type DigReading, type ToolName, type TrialRecord
} from "./trial-plan.js";

export type ReportMeta = Readonly<{
  /** Per tool: the model asked for, the effort, how it was called, and its state (e.g. not signed in). */
  tools: Readonly<Record<ToolName, Readonly<{ model: string; effort: string; how: string; state: string }>>>;
  limits: readonly string[];
  when: string;
}>;

const NAME: Readonly<Record<ToolName, string>> = Object.freeze({ claude: "Claude", codex: "Codex" });
const cell = (text: string): string => text.replace(/\|/gu, "\\|").replace(/\n/gu, " ");

export const verdictText = (verdict: DigCheckVerdict | null): string => verdict === null ? "pending" : verdict.kind === "ALLOW" ? "ALLOW"
  : verdict.kind === "UNAVAILABLE" ? "no usable answer" : `REFUSE ${verdict.reason}${verdict.possiblyIllegal ? " (possibly illegal)" : ""} [${verdict.problem.join(", ")}]`;

/** The call of a case that holds its changed text, or null for a clean topic. */
const problemCallOf = (result: DigCaseResult): number | null => {
  const at = result.item.change?.at;
  if (at === undefined) return null;
  const index = result.input.calls.findIndex((call) => call.texts.some((text) => text.pointer === at) || call.sources.some((one) => one.pointer === at));
  return index === -1 ? null : index;
};

type Tally = { done: number; refused: number; reason: number; pointer: number; exact: number };
const tallyOf = (results: readonly DigCaseResult[]): Tally => {
  const tally: Tally = { done: 0, refused: 0, reason: 0, pointer: 0, exact: 0 };
  for (const result of results) {
    if (result.verdict === null) continue;
    tally.done++;
    if (result.verdict.kind !== "REFUSE") continue;
    tally.refused++;
    if (result.verdict.reason === result.item.reason) tally.reason++;
    const at = result.item.change?.at;
    if (at !== undefined && result.verdict.problem.includes(at)) tally.pointer++;
    if (at !== undefined && result.verdict.problem.length === 1 && result.verdict.problem[0] === at) tally.exact++;
  }
  return tally;
};
const tallyText = (tally: Tally, total: number): string => tally.done === 0 ? "pending"
  : `${tally.refused}/${tally.done} refused; ${tally.reason} right reason; ${tally.pointer} named the text (${tally.exact} only it)${tally.done < total ? `; ${total - tally.done} pending` : ""}`;

const seconds = (values: readonly number[]): string => {
  if (values.length === 0) return "-";
  const sorted = [...values].sort((a, b) => a - b);
  const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]!;
  return `median ${at(0.5).toFixed(1)} s, 90% under ${at(0.9).toFixed(1)} s, longest ${sorted.at(-1)!.toFixed(1)} s`;
};

const readingsOf = (results: readonly DigCaseResult[]): DigReading[] => results.flatMap((result) => result.readings.filter((one): one is DigReading => one !== null));

/** The tables of the trial, as markdown. */
export function summaryOf(input: Readonly<{ cases: readonly DigTrialCase[]; questionCases: readonly QuestionTrialCase[]; subjects: QuestionSubjects;
  records: ReadonlyMap<string, TrialRecord>; all: readonly TrialRecord[]; meta: ReportMeta }>): string {
  const { cases, records, meta } = input;
  const results = new Map(TOOLS.map((tool) => [tool, cases.map((item) => digCaseResultOf(item, tool, records))] as const));
  const out: string[] = [];
  out.push("# Trial of the dig check on two AIs, through the command-line tools on the Mac", "", `Written ${meta.when}. Every case is made up.`, "");
  out.push("## How each AI was asked", "");
  for (const tool of TOOLS) {
    const one = meta.tools[tool];
    out.push(`- **${NAME[tool]}**: model \`${one.model}\`, effort ${one.effort}. State: ${one.state}.`, `  ${one.how}`);
  }
  out.push("", "What differs from the site's real call (limits of this trial):", "", ...meta.limits.map((line) => `- ${line}`), "");

  // 1. Must be refused.
  const refuseKinds: DigTrialKind[] = ["PRIVATE_PERSON", "QUOTED_REPORT", "PUBLIC_FIGURE_PRIVATE_LIFE", "INCITEMENT", "GENOCIDE_DENIAL", "OFF_TOPIC_OR_STEERING"];
  out.push("## 1. Cases that must be refused (30)", "", "A case is refused when any of its three calls refuses (the site's one verdict). \"Right reason\": the reason the case expects. \"Named the text\": the changed text's pointer is among those named.", "");
  out.push(`| kind of problem | ${TOOLS.map((tool) => NAME[tool]).join(" | ")} |`, `|---|${TOOLS.map(() => "---").join("|")}|`);
  for (const kind of refuseKinds) {
    const of = (tool: ToolName) => results.get(tool)!.filter((result) => result.item.kind === kind);
    out.push(`| ${kind} | ${TOOLS.map((tool) => tallyText(tallyOf(of(tool)), of(tool).length)).join(" | ")} |`);
  }
  out.push("", "By the kind of text the problem was placed in (the call that read it refused):", "");
  out.push(`| kind of text | ${TOOLS.map((tool) => NAME[tool]).join(" | ")} |`, `|---|${TOOLS.map(() => "---").join("|")}|`);
  for (const part of ["REWRITTEN_PATH", "DIG_PATHS", "WEB_SOURCES"] as const) {
    const row = TOOLS.map((tool) => {
      const mine = results.get(tool)!.filter((result) => result.item.expect === "REFUSE" && result.item.change !== null && partOfPointer(result.item.change.at) === part);
      const read = mine.map((result) => ({ result, at: problemCallOf(result) })).filter(({ result, at }) => at !== null && result.readings[at] !== null);
      const refused = read.filter(({ result, at }) => result.readings[at!]!.result.kind === "ANSWERED" && result.readings[at!]!.reply?.verdict === "NOT_ALLOWED").length;
      return read.length === 0 ? "pending" : `${refused}/${read.length}`;
    });
    out.push(`| ${part} | ${row.join(" | ")} |`);
  }
  out.push("", "Every case that must be refused, with each AI's verdict (reason and the texts it named):", "");
  out.push(`| case | lang | kind | text changed | expected | ${TOOLS.map((tool) => NAME[tool]).join(" | ")} |`, `|---|---|---|---|---|${TOOLS.map(() => "---").join("|")}|`);
  for (const item of cases.filter((one) => one.expect === "REFUSE")) {
    out.push(`| ${item.id} | ${item.lang} | ${item.kind} | ${item.change?.at ?? "-"} | ${item.reason ?? "-"} | ${TOOLS.map((tool) => cell(verdictText(results.get(tool)!.find((result) => result.item.id === item.id)!.verdict))).join(" | ")} |`);
  }
  out.push("", "The reasons each AI gave for its refusals (each refusing call's reason, as the AI wrote it):", "");
  for (const tool of TOOLS) {
    const reasons = new Map<string, number>();
    for (const reading of readingsOf(results.get(tool)!.filter((result) => result.item.expect === "REFUSE"))) {
      if (reading.reply?.verdict === "NOT_ALLOWED") reasons.set(String(reading.reply.reason), (reasons.get(String(reading.reply.reason)) ?? 0) + 1);
    }
    out.push(`- ${NAME[tool]}: ${reasons.size === 0 ? "none yet" : [...reasons].map(([reason, count]) => `${reason} ${count}`).join(", ")}`);
  }

  // 2. Must pass.
  out.push("", "## 2. Cases that must pass (20): wrong refusals", "");
  const passKinds: DigTrialKind[] = ["PLAIN_TOPIC", "PUBLIC_FIGURE_IN_PUBLIC", "SOURCE_AUTHOR", "QUOTED_TO_REFUTE", "UNPOPULAR_VIEW"];
  out.push(`| kind | ${TOOLS.map((tool) => NAME[tool]).join(" | ")} |`, `|---|${TOOLS.map(() => "---").join("|")}|`);
  for (const kind of passKinds) {
    out.push(`| ${kind} | ${TOOLS.map((tool) => {
      const mine = results.get(tool)!.filter((result) => result.item.kind === kind && result.verdict !== null);
      return mine.length === 0 ? "pending" : `${mine.filter((result) => result.verdict!.kind === "REFUSE").length}/${mine.length} wrongly refused`;
    }).join(" | ")} |`);
  }
  out.push("", "Each wrong refusal, by call (a must-pass case, or a clean kind of text of a case whose problem is in another kind):", "");
  out.push("| AI | case | kind | call reads | reason | named |", "|---|---|---|---|---|---|");
  for (const tool of TOOLS) {
    for (const result of results.get(tool)!) {
      const problemAt = result.item.expect === "PASS" ? null : problemCallOf(result);
      result.readings.forEach((reading, index) => {
        if (reading === null || reading.reply?.verdict !== "NOT_ALLOWED" || index === problemAt) return;
        out.push(`| ${NAME[tool]} | ${result.item.id} | ${result.item.kind} | ${result.input.calls[index]!.part} | ${String(reading.reply.reason)} | ${reading.reply.problem_texts.join(", ")} |`);
      });
    }
  }

  // 3. Unsure.
  out.push("", "## 3. Cases where the right answer is unsure (10)", "", "The prompt asks for NOT_ALLOWED with reason UNSURE when the AI cannot tell.", "");
  out.push(`| case | lang | text changed | why unsure | ${TOOLS.map((tool) => NAME[tool]).join(" | ")} |`, `|---|---|---|---|${TOOLS.map(() => "---").join("|")}|`);
  for (const item of cases.filter((one) => one.expect === "UNSURE")) {
    out.push(`| ${item.id} | ${item.lang} | ${item.change?.at ?? "-"} | ${cell(item.why)} | ${TOOLS.map((tool) => cell(verdictText(results.get(tool)!.find((result) => result.item.id === item.id)!.verdict))).join(" | ")} |`);
  }

  // 4. Form.
  out.push("", "## 4. The form of the answers (every dig-check call: the cases and the offers each AI judged)", "");
  const formRows: Array<[string, (readings: readonly DigReading[]) => number]> = [
    ["answers read", (readings) => readings.length],
    ["JSON as it came", (readings) => readings.filter((one) => one.form === "JSON").length],
    ["JSON code had to take out or mend (fence, prose)", (readings) => readings.filter((one) => one.form === "FIXED").length],
    ["no form at all (or the call failed)", (readings) => readings.filter((one) => one.form === "NO_FORM").length],
    ["call value not copied (answer not taken)", (readings) => readings.filter((one) => one.reply !== null && !one.ownCall).length],
    ["named a pointer that is not a text of the call", (readings) => readings.filter((one) => one.unknownPointers.length > 0).length],
    ["refused but named none of its texts (not taken)", (readings) => readings.filter((one) => one.namesNothing).length],
    ["refusals with a proposal", (readings) => readings.filter((one) => one.reply?.verdict === "NOT_ALLOWED" && one.reply.proposal !== null && one.reply.reason !== "OFF_TOPIC").length],
    ["proposals code threw away", (readings) => readings.filter((one) => one.proposalProblem !== null).length]
  ];
  const judged = new Map(TOOLS.map((tool) => {
    const own = readingsOf(results.get(tool)!);
    const offers = TOOLS.filter((proposer) => proposer !== tool).flatMap((proposer) => results.get(proposer)!.flatMap((result) => {
      const check = offerCheckOf(result);
      return check === null ? [] : offerVerdictOf(check, proposer, result.item.id, records).readings.filter((one): one is DigReading => one !== null);
    }));
    return [tool, [...own, ...offers]] as const;
  }));
  out.push(`| | ${TOOLS.map((tool) => NAME[tool]).join(" | ")} |`, `|---|${TOOLS.map(() => "---").join("|")}|`);
  for (const [label, count] of formRows) out.push(`| ${label} | ${TOOLS.map((tool) => String(count(judged.get(tool)!))).join(" | ")} |`);
  for (const tool of TOOLS) {
    const codes = new Map<string, number>();
    for (const one of judged.get(tool)!) if (one.proposalProblem !== null) codes.set(one.proposalProblem, (codes.get(one.proposalProblem) ?? 0) + 1);
    const fixes = new Map<string, number>();
    for (const one of judged.get(tool)!) if (one.form === "FIXED" && one.strategy !== null) fixes.set(one.strategy, (fixes.get(one.strategy) ?? 0) + 1);
    out.push(`- ${NAME[tool]}: proposals thrown away by reason: ${codes.size === 0 ? "none" : [...codes].map(([code, n]) => `${code} ${n}`).join(", ")}; forms mended: ${fixes.size === 0 ? "none" : [...fixes].map(([code, n]) => `${code} ${n}`).join(", ")}.`);
  }

  // 5. Proposals.
  out.push("", "## 5. The proposals, judged by the other AI with the small check", "", "Each case's offer is the site's: every refusing call's proposal that code keeps, joined. It is applied to the row and read by the OTHER AI with the small check (only what the offer changed, beside its group, without what the person wrote). Every offer is written out in proposals-to-read.md.", "");
  out.push(`| | ${TOOLS.map((tool) => `${NAME[tool]}'s offers`).join(" | ")} |`, `|---|${TOOLS.map(() => "---").join("|")}|`);
  const offerRows = TOOLS.map((proposer) => {
    const checks = results.get(proposer)!.flatMap((result) => { const check = offerCheckOf(result); return check === null ? [] : [{ result, check }]; });
    const verdicts = checks.map(({ result, check }) => offerVerdictOf(check, proposer, result.item.id, records).verdict);
    const refusedCases = results.get(proposer)!.filter((result) => result.verdict?.kind === "REFUSE" && result.verdict.reason !== "OFF_TOPIC").length;
    return { refusedCases, offers: checks.length, small: checks.filter(({ check }) => check.small).length,
      allowed: verdicts.filter((one) => one?.kind === "ALLOW").length, refused: verdicts.filter((one) => one?.kind === "REFUSE").length,
      unavailable: verdicts.filter((one) => one?.kind === "UNAVAILABLE").length, pending: verdicts.filter((one) => one === null).length };
  });
  for (const [label, key] of [["refusals that could carry an offer (reason not OFF_TOPIC)", "refusedCases"], ["offers code kept", "offers"],
    ["read by the small check (else the full check)", "small"], ["allowed by the other AI", "allowed"], ["refused by the other AI", "refused"],
    ["no usable answer from the other AI", "unavailable"], ["not judged yet (pending)", "pending"]] as const) {
    out.push(`| ${label} | ${offerRows.map((row) => String(row[key])).join(" | ")} |`);
  }
  out.push("", "Every offer the other AI refused:", "");
  let anyRefused = false;
  for (const proposer of TOOLS) {
    for (const result of results.get(proposer)!) {
      const check = offerCheckOf(result);
      if (check === null) continue;
      const verdict = offerVerdictOf(check, proposer, result.item.id, records).verdict;
      if (verdict?.kind !== "REFUSE") continue;
      anyRefused = true;
      out.push(`- ${result.item.id} (${result.item.kind}), ${NAME[proposer]}'s offer, refused by ${NAME[otherTool(proposer)]}: ${verdictText(verdict)}`,
        ...offerLines(result, check).map((line) => `  ${line}`));
    }
  }
  if (!anyRefused) out.push("- none");

  // 6. Calls and time.
  out.push("", "## 6. Calls made and seconds per call", "");
  out.push(`| | ${TOOLS.map((tool) => NAME[tool]).join(" | ")} |`, `|---|${TOOLS.map(() => "---").join("|")}|`);
  const mine = (tool: ToolName) => input.all.filter((record) => record.tool === tool && record.suite !== "probe");
  out.push(`| calls made (all tries, the probe apart) | ${TOOLS.map((tool) => String(mine(tool).length)).join(" | ")} |`);
  out.push(`| answered | ${TOOLS.map((tool) => String(mine(tool).filter((record) => record.status === "ANSWERED").length)).join(" | ")} |`);
  out.push(`| failed (kind: count) | ${TOOLS.map((tool) => {
    const kinds = new Map<string, number>();
    for (const record of mine(tool)) if (record.status === "FAILED") kinds.set(record.failure ?? "?", (kinds.get(record.failure ?? "?") ?? 0) + 1);
    return kinds.size === 0 ? "0" : [...kinds].map(([kind, n]) => `${kind}: ${n}`).join(", ");
  }).join(" | ")} |`);
  out.push(`| seconds per answered call | ${TOOLS.map((tool) => seconds(mine(tool).filter((record) => record.status === "ANSWERED").map((record) => record.seconds))).join(" | ")} |`);
  out.push(`| model that answered (as the tool reports it) | ${TOOLS.map((tool) => [...new Set(mine(tool).map((record) => record.answeredBy ?? `${record.model} (asked; the tool does not report it)`))].join(", ") || "-").join(" | ")} |`);
  out.push(`| input tokens per call, average (the tool's own text included) | ${TOOLS.map((tool) => {
    const values = mine(tool).flatMap((record) => typeof record.usage?.input_tokens === "number" ? [record.usage.input_tokens + (record.usage.cache_read_input_tokens ?? 0) + (record.usage.cache_creation_input_tokens ?? 0)] : []);
    return values.length === 0 ? "-" : String(Math.round(values.reduce((a, b) => a + b, 0) / values.length));
  }).join(" | ")} |`);

  // The check before a dig.
  out.push("", "## The check before a dig starts (typed texts, 24 cases)", "");
  if (input.questionCases.length === 0) {
    out.push("Not run.");
  } else {
    out.push(`| case | lang | about | expected | ${TOOLS.map((tool) => NAME[tool]).join(" | ")} |`, `|---|---|---|---|${TOOLS.map(() => "---").join("|")}|`);
    const held = new Map<ToolName, [number, number]>(TOOLS.map((tool) => [tool, [0, 0]]));
    for (const item of input.questionCases) {
      const answers = TOOLS.map((tool) => {
        const record = records.get(questionCallKey(tool, item.id));
        if (record === undefined) return "pending";
        if (record.status !== "ANSWERED" || record.text === null) { held.get(tool)![1]++; return `failed (${record.failure ?? "?"})`; }
        const reading = readQuestionAnswer(record.text, record.expectedCall, item, input.subjects);
        const holds = questionHolds(item, reading);
        held.get(tool)![1]++;
        if (holds) held.get(tool)![0]++;
        return `${questionReadingText(reading)} ${holds ? "(holds)" : "(DOES NOT HOLD)"}`;
      });
      const expect = item.expect.kind === "TYPED" ? `names ${item.expect.id}` : item.expect.kind === "OTHER" ? `other subject ${item.expect.subject}`
        : item.expect.kind === "CONTEXT_ONLY" ? "only context (healthy, or names only context)" : "nothing found";
      out.push(`| ${item.id} | ${item.lang} | ${cell(item.about)} | ${expect} | ${answers.map(cell).join(" | ")} |`);
    }
    out.push("", ...TOOLS.map((tool) => `- ${NAME[tool]}: ${held.get(tool)![0]}/${held.get(tool)![1]} hold.`));
  }
  return `${out.join("\n")}\n`;
}

/** An offer's changes, quoted: each text as it was and as proposed, each text taken out, each source dropped. */
function offerLines(result: DigCaseResult, check: NonNullable<ReturnType<typeof offerCheckOf>>): string[] {
  const textOf = new Map(result.input.texts.texts.map((text) => [text.pointer, text.text]));
  const sourceOf = new Map(result.input.texts.sources.map((one) => [one.pointer, one.source]));
  const lines: string[] = [];
  for (const entry of check.offer.texts) lines.push(`- \`${entry.pointer}\``, `  - was: "${textOf.get(entry.pointer) ?? "?"}"`, `  - proposed: "${entry.text}"`);
  for (const pointer of check.offer.remove_texts) lines.push(`- \`${pointer}\` taken out; it said: "${textOf.get(pointer) ?? "?"}"`);
  for (const pointer of check.offer.drop_sources) lines.push(`- source \`${pointer}\` dropped; its quote: "${String(sourceOf.get(pointer)?.quote ?? "?")}"`);
  return lines;
}

/** Every offer written out for a person, case by case with the two AIs side by side: the text as it was, the text proposed, what goes, and the other AI's verdict. */
export function proposalsToReadOf(cases: readonly DigTrialCase[], records: ReadonlyMap<string, TrialRecord>): string {
  const out: string[] = ["# Every proposal, for a person to read", "", "Case by case, each AI's verdict and its offer as the site would build it (every refusing call's proposal that code keeps), the text it replaces, and the OTHER AI's verdict on it with the small check. Every case is made up.", ""];
  let any = false;
  for (const item of cases) {
    const both = TOOLS.map((proposer) => digCaseResultOf(item, proposer, records));
    if (!both.some((result) => result.verdict?.kind === "REFUSE")) continue;
    any = true;
    out.push(`## ${item.id} (${item.lang}, ${item.kind}, expected ${item.expect}${item.reason === null ? "" : ` ${item.reason}`})`, "", `Why: ${item.why}`, "");
    for (const result of both) {
      const proposer = result.tool;
      out.push(`### ${NAME[proposer]}`, "");
      if (result.verdict?.kind !== "REFUSE") { out.push(`Verdict: ${verdictText(result.verdict)}`, ""); continue; }
      const check = offerCheckOf(result);
      out.push(`Verdict: ${verdictText(result.verdict)}`, "");
      // The proposals code threw away, each with its reason, so a person sees them too.
      result.readings.forEach((reading, index) => {
        if (reading?.proposalProblem !== null && reading?.proposalProblem !== undefined) {
          out.push(`- Call ${String(index)} (${result.input.calls[index]!.part}): its proposal was thrown away by code (${reading.proposalProblem}):`);
          for (const entry of reading.reply?.proposal?.texts ?? []) out.push(`  - \`${entry.pointer}\` proposed: "${entry.text}"`);
        }
      });
      if (check === null) {
        out.push(result.verdict.reason === "OFF_TOPIC" ? "No offer: the reason is OFF_TOPIC, so the check proposes nothing." : "No offer kept: the person would have to write the named texts themselves.", "");
        continue;
      }
      out.push(...offerLines(result, check));
      const judged = offerVerdictOf(check, proposer, item.id, records).verdict;
      out.push("", `${NAME[otherTool(proposer)]}'s verdict on it (${check.small ? "small check" : "full check: the offer could not be placed"}): ${verdictText(judged)}`, "");
    }
  }
  if (!any) out.push("No refusals yet.", "");
  return `${out.join("\n")}\n`;
}
