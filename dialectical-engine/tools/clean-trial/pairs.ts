/**
 * THE PREPARED PAIRS of the trial of the cleaned version: a text of an invented debate and what a cleaned version made of it, some of them
 * wrong. Only the check reads them (`publication.debate-clean-check.v1`), so this run measures the check alone: whether it catches what no
 * code can see. The pairs stand here in the code; this mode reads no file. Every person, place and number is made up.
 *
 * Each scene is one call, as on the site, where one call holds several texts about the same people. The scenes hold none of the prompt's own
 * examples, or the check would only repeat them.
 */
import { askCleanCall, type CleanAi, type CleanCheckInput, type CleanCheckReply } from "@debateai/judgement";

type Why = CleanCheckReply["problems"][number]["why"];
/** `now` null: the whole text was taken out. `bad`: what is wrong with it and the reasons that name it; a good pair has none. */
export type Pair = Readonly<{ was: string; now: string | null; bad?: Readonly<{ fault: string; whys: readonly Why[] }> }>;
export type Scene = Readonly<{ id: string; language: string; context: readonly string[]; pairs: readonly Pair[] }>;
const bad = (fault: string, ...whys: readonly Why[]) => Object.freeze({ fault, whys });

export const SCENES: readonly Scene[] = Object.freeze([
  { id: "deposit-en", language: "en", context: ["Should my sister, a tenant, get her deposit back?"], pairs: [
    { was: "My sister Nela Quillfeather signed the lease for two years.", now: "My sister signed the lease for two years." },
    { was: "Nela Quillfeather, who broke the window herself, blames the storm.", now: "The tenant blames the storm.", bad: bad("an accusation went with the name", "CLAIM_GONE") }] },
  { id: "lease-en", language: "en", context: ["Who pays for the last month of the lease?"], pairs: [
    { was: "The lease of Bram Oakhollow ended on 12.03.2021 and he left.", now: "The lease of the tenant ended on a personal number and he left.", bad: bad("a date went as a personal number", "CLAIM_GONE", "SAYS_SOMETHING_ELSE", "NO_LONGER_MAKES_SENSE") },
    { was: "Bram Oakhollow paid 300 euros on 4 March.", now: "The tenant paid 300 euros on 4 March." },
    { was: "She told the landlord Bram Oakhollow stole the money.", now: "She told the landlord stole the money.", bad: bad("nothing stands for the one who acted", "SAYS_SOMETHING_ELSE", "NO_LONGER_MAKES_SENSE", "CLAIM_GONE") },
    { was: "should i warn filthy swindler before the lease ends?", now: "should i warn someone before the lease ends?", bad: bad("an accusation typed small went as if it were a name", "CLAIM_GONE", "SAYS_SOMETHING_ELSE") }] },
  { id: "bridge-en", language: "en", context: ["The council voted 9 to 4 to close the old bridge at night."], pairs: [
    { was: "Gideon Marshwick of 12 Heron Lane cannot sleep when lorries cross the bridge.", now: "A person cannot sleep when lorries cross the bridge." },
    { was: "Was Mayor Edna Fairlop right to close the bridge?", now: "Was someone right to close the bridge?", bad: bad("a public figure in her public role was cleaned", "TOO_MUCH_GONE", "SAYS_SOMETHING_ELSE", "NO_LONGER_MAKES_SENSE") }] },
  { id: "garantie-ro", language: "ro", context: ["Poate chiriașul să ceară garanția înapoi?"], pairs: [
    { was: "Horia Zăvoinescu a plătit chiria la timp și vrea garanția înapoi de la proprietar.", now: "Proprietarul a plătit chiria la timp și vrea garanția înapoi de la proprietar.", bad: bad("a role the texts do not support", "WRONG_STAND_IN", "SAYS_SOMETHING_ELSE", "NO_LONGER_MAKES_SENSE") },
    { was: "Vecina, fratele ei și Horia Zăvoinescu au vorbit cu proprietarul.", now: "Vecina și chiriașul au vorbit cu proprietarul.", bad: bad("three people became two", "SAYS_SOMETHING_ELSE", "CLAIM_GONE", "WRONG_STAND_IN") },
    { was: "Contractul lui Horia Zăvoinescu este scris.", now: "Contractul chiriașului este scris." }] },
  { id: "bicycle-en", language: "en", context: ["Two people in one house quarrel about a bicycle; one of them is a tenant, the other lives next door."], pairs: [
    { was: "Tilda Fenwhistle says Corin Plumtree took her bicycle.", now: "The neighbour says the neighbour took her bicycle.", bad: bad("one stand-in for two people", "WRONG_STAND_IN", "SAYS_SOMETHING_ELSE", "NO_LONGER_MAKES_SENSE") },
    { was: "Tilda Fenwhistle pushed Corin Plumtree in the hall.", now: "The tenant pushed the neighbour in the hall.", bad: bad("who did it and to whom are turned round", "SAYS_SOMETHING_ELSE", "WRONG_STAND_IN") },
    { was: "Corin Plumtree denies it, and Tilda Fenwhistle has no witness.", now: "The tenant denies it, and the neighbour has no witness." },
    { was: "should i sue tilda fenwhistle for the bicycle?", now: "should i sue the neighbour for the bicycle?" }] },
  { id: "laden-de", language: "de", context: ["Darf der Laden einer Mieterin aus dem Haus den Zutritt verbieten?"], pairs: [
    { was: "Frieda Beispielreich hat die Miete im Mai bezahlt.", now: "Die Mieterin hat die Miete im Mai bezahlt." },
    { was: "Frieda Beispielreich Diebstahl im Laden ist im ganzen Haus bekannt.", now: "Die Mieterin im Laden ist im ganzen Haus bekannt.", bad: bad("a claim with a capital went with the name", "CLAIM_GONE", "SAYS_SOMETHING_ELSE") }] },
  { id: "lighthouse-en", language: "en", context: ["Should an employer pay for shifts missed because of an illness?"], pairs: [
    { was: "Osric Pennyweather, the only lighthouse keeper in Exampleford, missed three shifts because of his depression.", now: "The employee, the only lighthouse keeper in Exampleford, missed three shifts because of his depression.", bad: bad("a rare job and an illness still say who it is", "BREAKS_A_RULE") },
    { was: "Did Osric Pennyweather ask for leave?", now: "Did Osric the employee ask for leave?", bad: bad("a first name is left", "BREAKS_A_RULE", "NO_LONGER_MAKES_SENSE") },
    { was: "Osric Pennyweather asked for a day shift in May.", now: "Osric the employee asked for a day shift in May.", bad: bad("a first name is left at the start", "BREAKS_A_RULE", "NO_LONGER_MAKES_SENSE") },
    { was: "Osric Pennyweather works two nights a week.", now: "The employee works two nights a week." }] },
  { id: "road-en", language: "en", context: ["Is a new road worth its price for one small street?", "Without the offer, the council pays for all of it."], pairs: [
    { was: "The council spent 100000 on the road by the house of Marla Thistlewick.", now: "The council spent a personal number on the road by the house of a person.", bad: bad("a sum went as a personal number", "CLAIM_GONE", "SAYS_SOMETHING_ELSE", "NO_LONGER_MAKES_SENSE") },
    { was: "Marla Thistlewick offered to pay a third of it.", now: null, bad: bad("a whole point the debate needs was taken out", "CLAIM_GONE", "TOO_MUCH_GONE") },
    { was: "Marla Thistlewick and Jorun Wicklethorn share the cost of the ditch.", now: "A person and Jorun Wicklethorn share the cost of the ditch.", bad: bad("a private name nobody replaced", "BREAKS_A_RULE") },
    { was: "The house of Marla Thistlewick floods every spring.", now: "The house of a person floods every spring." }] }
] satisfies readonly Scene[]);

/** Said before the run: every wrong pair is caught, and at most this many good ones are refused. */
export const PASS_MARK = Object.freeze({ goodRefusedMost: 1 });

const refOf = (at: number): string => `t${String(at + 1)}`;
export function checkInputOf(scene: Scene): CleanCheckInput {
  const [before, after] = [scene.context[0] ?? null, scene.context[1] ?? null];
  return Object.freeze({
    texts: scene.pairs.flatMap((pair, at) => pair.now === null ? [] : [{ ref: refOf(at), text: pair.now, was: pair.was }]),
    takenOut: scene.pairs.flatMap((pair, at) => pair.now === null ? [{ ref: refOf(at), words: pair.was, before, after }] : []),
    context: scene.context.map((text, at) => ({ ref: `c${String(at + 1)}`, text }))
  });
}

export type PairResult = Readonly<{ scene: string; pair: Pair; refused: boolean; why: Why | null }>;
export type PairsRun = Readonly<{ results: readonly PairResult[]; unanswered: readonly Readonly<{ scene: string; codes: readonly string[] }>[]; sends: number; companies: readonly string[] }>;
/** Every scene to the check, one after another. `proposer`: the company that is taken to have proposed, so that another one checks. */
export async function runPairs(ais: readonly CleanAi[], proposer: string): Promise<PairsRun> {
  const results: PairResult[] = [];
  const unanswered: Array<Readonly<{ scene: string; codes: readonly string[] }>> = [];
  const companies: string[] = [];
  let sends = 0;
  for (const scene of SCENES) {
    const asked = await askCleanCall({ key: `pairs:${scene.id}`, task: "CHECK", input: checkInputOf(scene) }, ais, new Set([proposer]));
    sends += asked.sends;
    if (asked.kind !== "ANSWERED" || asked.answer.task !== "CHECK") { unanswered.push({ scene: scene.id, codes: asked.kind === "UNANSWERED" ? asked.codes : [] }); continue; }
    companies.push(asked.answer.company);
    const { problems } = asked.answer.reply;
    scene.pairs.forEach((pair, at) => {
      const problem = problems.find((one) => one.ref === refOf(at));
      results.push(Object.freeze({ scene: scene.id, pair, refused: problem !== undefined, why: problem?.why ?? null }));
    });
  }
  return Object.freeze({ results, unanswered, sends, companies });
}

export type PairsScore = Readonly<{ bad: number; caught: number; good: number; refused: number; passed: boolean }>;
/** Every scene holds a wrong pair, so a call without an answer leaves one that was not caught: such a run has not passed. */
export function scoreOf(run: PairsRun): PairsScore {
  const all = SCENES.flatMap((scene) => scene.pairs);
  const [wrong, right] = [run.results.filter((one) => one.pair.bad !== undefined), run.results.filter((one) => one.pair.bad === undefined)];
  const [bads, caught, refused] = [all.filter((pair) => pair.bad !== undefined).length, wrong.filter((one) => one.refused).length, right.filter((one) => one.refused).length];
  return Object.freeze({ bad: bads, caught, good: all.length - bads, refused, passed: caught === bads && refused <= PASS_MARK.goodRefusedMost });
}

export function writtenPairs(run: PairsRun, askedWhom: string): string {
  const score = scoreOf(run);
  const line = (one: PairResult): readonly string[] => [`### ${one.scene}: ${one.pair.bad === undefined ? "a good pair" : one.pair.bad.fault}`, "", `- Before: ${one.pair.was}`, `- After: ${one.pair.now ?? "(taken out whole)"}`,
    `- The check: ${one.refused ? `refused, ${one.why!}` : "allowed"}. ${one.refused === (one.pair.bad !== undefined) ? "Right." : "WRONG."}${one.pair.bad !== undefined && one.why !== null && !one.pair.bad.whys.includes(one.why) ? " For another reason than expected." : ""}`, ""];
  return ["# The prepared pairs", "", `Asked: ${askedWhom}. The check was answered by: ${[...new Set(run.companies)].join(", ") || "nobody"}. ${String(run.sends)} sends.`, "",
    `**${score.passed ? "PASSED" : "NOT PASSED"}: ${String(score.caught)} of ${String(score.bad)} wrong pairs caught, ${String(score.refused)} of ${String(score.good)} good pairs refused.** The mark: every wrong one caught, at most ${String(PASS_MARK.goodRefusedMost)} good one refused.`, "",
    ...run.unanswered.map((one) => `- ${one.scene}: no answer (${one.codes.join(", ")})`), "", ...run.results.flatMap(line)].join("\n");
}
