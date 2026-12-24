import type { PublicDebate } from "@debateai/contract";
import { same } from "./same.js";

/*
 * Whether our team changed a text that an open public page still shows. A dig adds to the page and takes nothing from it: what it wrote
 * stands beside what was there, under a reference of its own. So a text that was there and now reads otherwise, or is gone, was corrected
 * or taken out after a review, and must not stay on anybody's screen.
 */
type Contribution = NonNullable<PublicDebate["contributions"]>[number];
type Report = NonNullable<PublicDebate["reports"]>[number];

/** The debate as it was published, without what a dig moves: the path a dig wrote again no longer says what it had settled. */
const publishedTexts = ({ question, answer, story_short, map_view, floor, branches }: PublicDebate): unknown =>
  ({ question, answer, story_short, map_view, floor, branches: branches === undefined ? undefined
    : { ...branches, paths: branches.paths.map(({ settled: _settled, ...path }) => path) } });

/** A dig's texts, without what changes with other digs or with its author's account. */
const digTexts = ({ contributor: _contributor, calls: _calls, added_path: _added, ...texts }: Contribution): unknown => texts;
/** A report's own texts: the thing it opens with and its marks are read beside it. */
const reportTexts = ({ answer, story, sources, paths }: Report): unknown => ({ answer, story, sources, paths });

/** One of the pieces shown is not there any more, or says something else. */
function anyChanged<Piece>(shown: readonly Piece[] | undefined, next: readonly Piece[] | undefined, keyOf: (piece: Piece) => string | number | undefined,
  textsOf: (piece: Piece) => unknown): boolean {
  const now = new Map((next ?? []).map((piece) => [keyOf(piece), piece] as const));
  return (shown ?? []).some((piece) => {
    const key = keyOf(piece);
    if (key === undefined) return false;
    const newer = now.get(key);
    return newer === undefined || !same(textsOf(piece), textsOf(newer));
  });
}

function mainAnswerChanged({ main_answer_update: shown }: PublicDebate, { main_answer_update: next }: PublicDebate): boolean {
  if (shown === undefined) return false;
  if (next === undefined) return true;
  const [before, now] = [Date.parse(shown.updated_at), Date.parse(next.updated_at)];
  return now < before || (now === before && !same(shown, next));
}

/** `shown`: what the page shows. `next`: the debate as it was just read. */
export function changedByOurTeam(shown: PublicDebate, next: PublicDebate): boolean {
  if (next.changed_after_review !== true) return false;
  return shown.changed_after_review !== true
    || !same(publishedTexts(shown), publishedTexts(next))
    || mainAnswerChanged(shown, next)
    || anyChanged(shown.contributions, next.contributions, (one) => one.update_ref, digTexts)
    || anyChanged(shown.reports, next.reports, (one) => one.report_version, reportTexts);
}
