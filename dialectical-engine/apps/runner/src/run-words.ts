import type { RecordedWords, ReplayBook } from "./run-replay.js";
import type { RunAnswerRole } from "./result-debate.js";

/**
 * THE WORDS A DEBATE BEGAN WITH (the end game, stage 2, Task 23b, Rulings 168 and 169), pure. A debate that stopped goes on in another copy,
 * and that copy may run under another release, or may read the debate's wish otherwise than the first one did (its page is not there any more, its
 * stored ask cannot be read). Were it to argue in words of its own, every answered round would be asked again, scored again and charged again.
 * So the run's own record decides: each call's recorded prompt names its instruction, and the oldest one that tells which words these are holds
 * for every round, every judge and the gap round after it. Nothing on record tells: the copy's own role decides, as in a debate that never stopped.
 *
 * Only what argues, judges and looks for gaps follows these words. The page readers, a path's own answer and the final answer go by the role.
 */

/** ANSWER: stage 2's words, about the person's answer. STAGE_ONE: stage 1's, for a first debate that asks for a thing. PLAIN: today's. */
export type ArguingWords = "ANSWER" | "STAGE_ONE" | "PLAIN";
/** `wanted`: what the judges are told the person asked for; null: their text of today. `from`: whether the record decided, or the copy's own role. */
export type RunWords = Readonly<{ arguing: ArguingWords; wanted: string | null; from: "RECORD" | "COPY" }>;
/** The oldest recorded opening of a path: `judge.path-root.result…`, another `judge.path-root…`, or none. */
export type RecordedOpening = "RESULT" | "PLAIN" | null;

const NAMES_THE_ANSWER = /^(?:judge\.(?:support|attack|reply|attack\.through|review|panel|panel\.path)\.answer|map\.gap-paths\.end-game)\./u;
const RESULT_LEG = /^judge\.(?:support|attack)\.result\./u;
const OPENING = /^judge\.path-root\./u;
const RESULT_OPENING = /^judge\.path-root\.result\./u;
const LEG = /^judge\.(?:support|attack)\./u;
const JUDGING = /^judge\.(?:review|panel)\./u;
const GAP_ROUND = /^map\.gap-paths\./u;

/**
 * What one recorded instruction says of the run's words; null: this name does not tell. `first`: the run is a first debate that asks for a
 * thing. Its opening has the same words in both stages, so the opening alone does not tell; but it tells what today's own words beside it mean:
 * stage 1's replies after an opening that settles the answer, and a debate argued in today's words after another.
 */
export function wordsOfContract(contractId: string, first: boolean, opening: RecordedOpening): ArguingWords | null {
  if (NAMES_THE_ANSWER.test(contractId)) return "ANSWER";
  if (RESULT_LEG.test(contractId)) return first ? "STAGE_ONE" : null;
  if (RESULT_OPENING.test(contractId)) return first ? null : "ANSWER";
  if (OPENING.test(contractId)) return "PLAIN";
  // The gap round comes before the openings.
  if (GAP_ROUND.test(contractId)) return first ? (opening === "PLAIN" ? "PLAIN" : "STAGE_ONE") : null;
  const leg = LEG.test(contractId);
  if (!leg && !JUDGING.test(contractId)) return null;
  if (!first) return leg ? "PLAIN" : null;
  return opening === "RESULT" ? "STAGE_ONE" : "PLAIN";
}

/** Whether a path's opening is on record: the debate is being argued, so its web reading is over (`WebStepPathsMode.argued`). */
export const openingOnRecord = (recorded: readonly RecordedWords[]): boolean => recorded.some(({ contractId }) => OPENING.test(contractId));

/** The run's words, read once per copy, right after its role: the oldest recorded call that tells, else the copy's own role. */
export function runWordsOf(input: Readonly<{ own: RunAnswerRole | null; recorded: readonly RecordedWords[] }>): RunWords {
  const { own, recorded } = input;
  const opened = recorded.find(({ contractId }) => OPENING.test(contractId));
  const opening: RecordedOpening = opened === undefined ? null : RESULT_OPENING.test(opened.contractId) ? "RESULT" : "PLAIN";
  let told: ArguingWords | null = null;
  for (const { contractId } of recorded) {
    told = wordsOfContract(contractId, own?.role === "FIRST", opening);
    if (told !== null) break;
  }
  const arguing = told ?? (own === null ? "PLAIN" : "ANSWER");
  const from = told === null ? "COPY" as const : "RECORD" as const;
  if (arguing !== "ANSWER") return Object.freeze({ arguing, wanted: null, from });
  // The judges' text is settled once too: by the oldest judging call, null when it was asked in today's; none yet, by this copy's own wish.
  const judged = recorded.find(({ contractId }) => JUDGING.test(contractId));
  return Object.freeze({ arguing, wanted: judged === undefined ? own?.wanted ?? null : judged.wanted, from });
}

/* ----------------------------------------------------------------- the words of a rewrite in items */

const REWRITE_WRITER_KEY = /^PATH_(?:REWRITE|CLIMB):WRITER:/u;
const FIRST_REWRITE_WORDS = /^path-rewrite\.(?:climb-)?writer\.end-game\.v1$/u;
/**
 * The words a path is rewritten in as items (stage 2, Task 26d): whether the AI may say why an item goes and which one it replaces. A step whose
 * writing was answered in the first words, in which it could not, goes on in them, its check and code's own rules too: nothing answered is bought
 * again, and no reply is read by rules its AI was not told. `book`: the step's own record; its newest answered writing tells, and with none, or with
 * a prompt nobody can read, today's words are asked.
 */
export function itemsMayGoIn(book: Pick<ReplayBook, "answeredBy"> | null): boolean {
  let newest: string | null = null;
  book?.answeredBy((callSiteKey, contractId) => {
    if (REWRITE_WRITER_KEY.test(callSiteKey) && contractId !== null) newest = contractId;
    return false;
  });
  return newest === null || !FIRST_REWRITE_WORDS.test(newest);
}
