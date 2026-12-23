import { mainAnswerTrustWordOf, oneCompanyMainTrustWordOf, type PathId, type PathOutcome, type TrustWord } from "@debateai/contract";

/**
 * HOW SURE THE WRITERS AND CHECKERS OF A ONE-COMPANY DEBATE MAY SOUND. The main answer's calls read each point's trust word, and the
 * story's calls read each path's and the main answer's; a word is the most a text may say, and no word sets no limit. In a debate one
 * company wrote, the pages show no word where one is withheld (`oneCompanyTrustWord`) and on a point only the writer's own company agreed
 * with, and "Sure" on a point another company agreed with. Neither may reach a call as it is: without a limit, or with that "Sure", a
 * text could sound sure, which no text of such a debate may. So these calls read this instead: a point somebody checked, and a path or an
 * answer that rests on one, is "Still argued" at most, whoever checked it and whatever they said; a path that fell keeps "Didn't hold".
 * What nobody checked has no word here either. For the calls' material only: never stored, never served, never on a page.
 *
 * The report, a dig's rewrite and the main-answer update read no trust word in any debate, so nothing is handed to them here.
 */
type PointId = Readonly<{ id: string }>;

const limitOf = (word: TrustWord | null, checked: boolean): TrustWord | null =>
  checked && word !== "DIDNT_HOLD" ? "STILL_ARGUED" : word;

/** A one-company debate's points as its main answer's calls read them. `checked`: the run's points with a landed check, by id in lower case. */
export function writerPointsOf<T extends PointId & Readonly<{ trust: string | null }>>(points: readonly T[], checked: ReadonlySet<string>): readonly T[] {
  return Object.freeze(points.map((point) => checked.has(point.id.toLowerCase()) ? Object.freeze({ ...point, trust: "STILL_ARGUED" }) : point));
}

/**
 * A one-company debate's paths and main answer as its story's calls read them. A path's word goes by the points it rests on (none named:
 * every point of the path, `pointsOf`), as code sealed it; when those points cannot be read, by any check in the run, the careful side.
 * The main answer's follows from the paths', by the rule every debate has (`mainAnswerTrustWordOf`), save where the page withholds it
 * because a path still stands beside one that fell (`oneCompanyMainTrustWordOf`): "Still argued" there, since "Didn't hold" would be
 * untrue of the whole answer and no word would set no limit.
 */
export function writerTrustOf(input: Readonly<{
  outcomes: ReadonlyMap<PathId, PathOutcome>;
  pointsOf: (pathId: PathId) => readonly PointId[] | undefined;
  checked: ReadonlySet<string>;
}>): Readonly<{ outcomes: ReadonlyMap<PathId, PathOutcome>; mainTrust: TrustWord | null }> {
  const { checked } = input;
  const outcomes = new Map([...input.outcomes].map(([pathId, outcome]) => {
    if (outcome.state === "FAILED") return [pathId, outcome] as const;
    const evidence = outcome.rests_on.length > 0 ? outcome.rests_on : input.pointsOf(pathId)?.map((point) => point.id);
    const trust = limitOf(outcome.trust, evidence === undefined ? checked.size > 0 : evidence.some((id) => checked.has(id.toLowerCase())));
    return [pathId, trust === outcome.trust ? outcome : Object.freeze({ ...outcome, trust })] as const;
  }));
  const told = [...outcomes.values()];
  const word = mainAnswerTrustWordOf(told.map((outcome) => outcome.trust));
  const withheld = word !== null && oneCompanyMainTrustWordOf(told, checked.size > 0) === null;
  return Object.freeze({ outcomes, mainTrust: withheld ? "STILL_ARGUED" : word });
}
