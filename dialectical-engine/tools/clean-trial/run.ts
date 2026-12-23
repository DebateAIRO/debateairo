/**
 * THE TRIAL OF THE CLEANED VERSION, the command. It runs the proposer, its guards and the check on the invented debates and writes one file a
 * debate to read.
 *
 *   pnpm exec tsx tools/clean-trial/run.ts --out=<folder> [--only=<id>,… | --pairs] [--real-ais --confirm=INVENTED-ONLY] [--max-calls=40]
 *
 * Without --real-ais the stand-in answers (./stand-in.ts) and nothing leaves this Mac. With it, two real AIs are asked through the command-line
 * tools signed in here (tools/check-trial/local/terminals.ts): one proposes, the other company's checks, each the other's backup. It prints how
 * many calls it will make before the first one, and makes none without the confirmation word. It never makes more than --max-calls sends.
 *
 * With --pairs it runs no debate: it sends prepared pairs, some of them wrong, to the check alone and counts what it caught (./pairs.ts).
 *
 * Its debates are the files of ./invented and can be nothing else: the command takes names, never a path.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CLEAN_CALLS, digCheckCallValue, prepareCleanedVersion, type CleanAi, type CleanRun } from "@debateai/judgement";
import { askThrough, emptyWorkDir } from "../check-trial/local/terminals.js";
import { cleanInputOf, inventedDebate, inventedIds, type InventedDebate } from "./invented.js";
import { SCENES, runPairs, scoreOf, writtenPairs } from "./pairs.js";
import { standInAi, standInPairsAi } from "./stand-in.js";
import { missesOf, writtenRun } from "./written.js";

export const CONFIRMATION_WORD = "INVENTED-ONLY";
/** No run makes more sends than every invented debate could take calls. */
const MOST_SENDS = 120;
export type TrialOptions = Readonly<{ out: string; ids: readonly string[]; pairs: boolean; realAis: boolean; confirmed: boolean; maxCalls: number }>;

/** Anything the command does not know is refused, never ignored. */
export function parseTrial(argv: readonly string[]): TrialOptions {
  const known = /^--(?:(out|only|confirm|max-calls)=(.+)|(real-ais|pairs))$/u;
  const given = new Map(argv.map((argument) => {
    const match = known.exec(argument);
    if (match === null) throw new Error("CLEAN_TRIAL_USAGE");
    return [match[1] ?? match[3]!, match[2] ?? ""] as const;
  }));
  const out = given.get("out");
  const maxCalls = Number(given.get("max-calls") ?? 40);
  if (out === undefined || given.size !== argv.length || !Number.isSafeInteger(maxCalls) || maxCalls < 1 || maxCalls > MOST_SENDS || (given.has("pairs") && given.has("only"))) throw new Error("CLEAN_TRIAL_USAGE");
  const ids = given.get("only")?.split(",") ?? inventedIds();
  return Object.freeze({ out: resolve(out), ids: Object.freeze(ids), pairs: given.has("pairs"), realAis: given.has("real-ais"), confirmed: given.get("confirm") === CONFIRMATION_WORD, maxCalls });
}

const standIns = (debate: InventedDebate): readonly CleanAi[] => [standInAi("one", debate.stand_in, debate.language), standInAi("two", debate.stand_in, debate.language)];

export type Send = typeof askThrough;
/** The two real AIs, through the command-line tools. `left`: how many sends the run may still make; at none, every call stops. */
export function realAis(left: { sends: number }, workDir: string, send: Send): readonly CleanAi[] {
  return ([["claude", "claude-haiku-5-5"], ["codex", "gpt-6-luna"]] as const).map(([tool, model]) => Object.freeze({ company: tool, send: async (packet) => {
    if (left.sends <= 0) return { ok: false, why: "STOP" };
    left.sends--;
    const answer = await send(tool, { system: packet.messages[0]!.content, user: packet.messages[1]!.content, expectedCall: digCheckCallValue(packet)! }, { model, effort: "low", timeoutMs: 300_000, workDir });
    return answer.ok ? { ok: true, text: answer.text } : { ok: false, why: answer.failure === "RATE_LIMITED" || answer.failure === "NOT_SIGNED_IN" ? "STOP" : "NO_ANSWER" };
  } } satisfies CleanAi));
}

/** The pairs, sent to the check alone. */
async function mainPairs(options: TrialOptions, write: (line: string) => void, send: Send): Promise<number> {
  const pairs = SCENES.reduce((sum, scene) => sum + scene.pairs.length, 0);
  write(`${String(pairs)} prepared pairs in ${String(SCENES.length)} calls to the check, plus calls sent again when an AI does not answer.`);
  if (options.realAis) {
    write(`REAL AIS: never more than ${String(options.maxCalls)} sends in all.`);
    if (!options.confirmed) { write(`Not started. Add --confirm=${CONFIRMATION_WORD} to make these calls.`); return 2; }
  }
  mkdirSync(options.out, { recursive: true });
  const ais = options.realAis ? realAis({ sends: options.maxCalls }, emptyWorkDir(), send) : [standInPairsAi("one"), standInPairsAi("two")];
  const run = await runPairs(ais, ais[0]!.company);
  const score = scoreOf(run);
  writeFileSync(join(options.out, "pairs.md"), writtenPairs(run, options.realAis ? "real AIs" : "the stand-in, no AI"), "utf8");
  for (const { scene, codes } of run.unanswered) write(`${scene}: an AI did not answer (${codes.join(", ")})`);
  write(`Done: ${String(run.sends)} sends ${options.realAis ? "to real AIs" : "to the stand-in"}; ${String(score.caught)} of ${String(score.bad)} wrong pairs caught, ${String(score.refused)} of ${String(score.good)} good pairs refused: ${score.passed ? "passed" : "NOT passed"}. File in ${options.out}`);
  return score.passed ? 0 : 1;
}

export async function main(argv: readonly string[], write: (line: string) => void, send: Send = askThrough): Promise<number> {
  const options = parseTrial(argv);
  if (options.pairs) return await mainPairs(options, write, send);
  const debates = options.ids.map((id) => inventedDebate(id));
  // The stand-in's run first: its count is what an AI that answers as it does would take.
  const rehearsed = new Map<string, CleanRun>();
  for (const debate of debates) rehearsed.set(debate.id, await prepareCleanedVersion(cleanInputOf(debate), standIns(debate)));
  const expected = [...rehearsed.values()].reduce((sum, run) => sum + (run.kind === "DONE" ? run.version.calls : 0), 0);
  write(`${String(debates.length)} invented debates. Calls expected: ${String(expected)}; at most ${String(debates.length * CLEAN_CALLS.most)}, plus calls sent again when an AI does not answer.`);
  if (options.realAis) {
    write(`REAL AIS: never more than ${String(options.maxCalls)} sends in all; what does not fit is left out and named.`);
    if (!options.confirmed) { write(`Not started. Add --confirm=${CONFIRMATION_WORD} to make these calls.`); return 2; }
  }
  mkdirSync(options.out, { recursive: true });
  const left = { sends: options.maxCalls };
  const ais = options.realAis ? realAis(left, emptyWorkDir(), send) : null;
  let unexpected = 0;
  let calls = 0;
  for (const debate of debates) {
    const input = cleanInputOf(debate);
    if (ais !== null && left.sends === 0) { write(`${debate.id}: left out, no call left`); unexpected++; continue; }
    const run = ais === null ? rehearsed.get(debate.id)! : await prepareCleanedVersion(input, ais);
    writeFileSync(join(options.out, `${debate.id}.md`), writtenRun(debate, input, run, ais === null ? "the stand-in, no AI" : "two real AIs"), "utf8");
    const misses = missesOf(debate, input, run);
    if (misses.length > 0) unexpected++;
    calls += run.sends;
    write(`${debate.id}: ${run.kind === "DONE" ? `${run.version.outcome}, ${String(run.version.calls)} calls` : `an AI did not answer (${run.codes.join(", ")})`}; ${misses.length === 0 ? "as expected" : misses.join("; ")}`);
  }
  write(`Done: ${String(calls)} sends ${ais === null ? "to the stand-in" : "to real AIs"}; ${String(debates.length - unexpected)} of ${String(debates.length)} as expected. Files in ${options.out}`);
  return unexpected === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  process.exitCode = await main(process.argv.slice(2), (line) => process.stdout.write(`${line}\n`));
}
