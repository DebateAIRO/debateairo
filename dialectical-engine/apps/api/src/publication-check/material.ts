import type { PublicDebate, PublicationPartKind } from "../../../../packages/contract/src/index.js";

export const CHECKED_TEXT_PATHS: readonly { path: string; kind: PublicationPartKind }[] = [
  { path: "question", kind: "QUESTION" },
  // V4 start step (Task 16): a path debate's paths, the person's own words among them, judged with the question.
  ...["title", "question", "viewpoints[].title", "viewpoints[].question"].map(path => ({ path: `branches.paths[].${path}`, kind: "QUESTION" as const })),
  ...["confidence_band", "summary_segments[].text", "badges[]", "residual_objections[]", "reversal_point"]
    .map(path => ({ path: `answer.${path}`, kind: "SUMMARY" as const })),
  // Decision 13 of 31 Oct: the main answer a contribution updated, judged with the summary.
  { path: "main_answer_update.segments[].text", kind: "SUMMARY" },
  // What moved in the main answer because of the dig that wrote it, judged with the summary it sits beside.
  { path: "main_answer_update.moved", kind: "SUMMARY" },
  // Decisions 13 and 16: a report on a public debate, judged part by part, each part beside its kind (one call per kind holds). Its writer's pseudonym and dates stay out, as the author's do.
  { path: "reports[].answer.segments[]", kind: "SUMMARY" },
  ...["claim", "base_score.kind", "base_score.source", "base_score.producer", "base_score.replay_handle",
    "final_strength.kind", "final_strength.source", "final_strength.producer", "final_strength.replay_handle",
    "locator", "abstention.question_class", "abstention.register_row_key", "abstention.unlock_condition"]
    .map(path => ({ path: `answer.nodes[].${path}`, kind: "ARGUMENTS" as const })),
  // Debate shape P2c: the map view's answers and also-raised claims are model text the
  // public page shows, judged with the arguments (kept beside them, so one call per kind holds).
  { path: "map_view.positions[].answer", kind: "ARGUMENTS" },
  { path: "map_view.also_raised[]", kind: "ARGUMENTS" },
  // V4 start step: the gap round's points no path took, judged with the arguments.
  { path: "branches.also_raised[]", kind: "ARGUMENTS" },
  // Plan 2026-10-30 W1-6: a point's web sources are text the public page shows beside the point (a page's own words,
  // its title, site and link, and reader 1's line about it), judged with the arguments they back; the date is excluded.
  ...["quote", "title", "site", "link", "explanation.text"]
    .map(path => ({ path: `answer.nodes[].sources[].${path}`, kind: "ARGUMENTS" as const })),
  // Decision 13: a contribution's path text, judged with the arguments. Its contributor's pseudonym and date stay out, as the author's do.
  ...["line", "summary", "what_changed[]", "dig_paths[].line", "dig_paths[].points[]"].map(path => ({ path: `contributions[].${path}`, kind: "ARGUMENTS" as const })),
  // What a dig gave back (what it settled, the narrower point it left open and what would settle it), judged with its path's text.
  ...["settled", "still_open.text", "still_open.would_settle"].map(path => ({ path: `contributions[].${path}`, kind: "ARGUMENTS" as const })),
  // What would change the answer now: the narrower points the digs left and the cards no dig took, texts the page already shows elsewhere.
  ...["text", "would_settle"].map(path => ({ path: `open_now[].${path}`, kind: "ARGUMENTS" as const })),
  // The sources under a dig's path are shown as a first debate's point's are, and judged the same way, with the arguments; the date is excluded.
  ...["quote", "title", "site", "link", "explanation.text"]
    .map(path => ({ path: `contributions[].dig_paths[].sources[].${path}`, kind: "ARGUMENTS" as const })),
  ...["sources[].site", "sources[].title", "sources[].quote", "sources[].line", "sources[].link", "paths[].line", "paths[].summary", "paths[].points[].text",
    "paths[].dig.picks[]", "paths[].dig.own_words[]", "paths[].dig.view.reason", "paths[].dig.changed[]",
    // V4 start step, Task 55b: a path debate's own path keeps the person's words and the verdict on them, judged as a dig's are.
    "paths[].own.own_words[]", "paths[].own.view.reason"].map(path => ({ path: `reports[].${path}`, kind: "ARGUMENTS" as const })),
  // The end game: the thing the person asked for, as the answer, on the page and on a report: every text of it, judged with the arguments,
  // the pages it builds on as a point's sources are; kept together, so one call per kind holds.
  ...["asked_for", "title", "parts[].heading", "parts[].lines[].text", "parts[].lines[].other", "parts[].lines[].why", "choices[].choice", "choices[].why",
    "reasons.why_this_version", "reasons.stands_against", "reasons.what_next", "open[].text", "open[].would_change", "set_aside[].what", "set_aside[].why",
    "checking_changed", "builds_on[].title", "builds_on[].site", "builds_on[].link",
    // The two texts of one staff corrected, each cut into its lines.
    "corrected.answer[]", "corrected.details[]"]
    .flatMap(path => [`end_game.${path}`, `reports[].end_game.${path}`]).map(path => ({ path, kind: "ARGUMENTS" as const })),
  { path: "answer.nodes[].review.reasons[]", kind: "REVIEWS" },
  ...["headline", "summary", "confidence", "paths[].line", "change.text", "reviewer_note.text"]
    .map(path => ({ path: `story_short.${path}`, kind: "STORY" as const })),
  // V4 start step: each path's answer so far, judged with the story, and what it settled for the thing the person asked for.
  // (Stage 2) The same item by item: each settled item and its other side, judged with it.
  ...["outcome.text.line", "outcome.text.summary", "outcome.what_changed[]", "settled", "settled_items[].text", "settled_items[].other"].map(path => ({ path: `branches.paths[].${path}`, kind: "STORY" as const })),
  ...["story.short_answer", "story.what_would_change", "story.how_it_went[].paragraph", "story.still_open[]"].map(path => ({ path: `reports[].${path}`, kind: "STORY" as const }))
];

export function isExcludedTextPath(path: string, schemaType: string): boolean {
  if (schemaType === "enum" || schemaType === "literal") return true;
  if (["public_ref", "published_at", "author_pseudonym", "language", "answer.as_of",
    "answer.nodes[].sources[].published_on", "contributions[].dig_paths[].sources[].published_on", "contributions[].contributor", "contributions[].contributed_on", "reports[].writer",
    // The page's own places and references for what a dig gave back: no text a person reads.
    "open_now[].under", "open_now[].place", "dug_cards[].place",
    // Which cards are being dug, and which ones a dig put together: the same places.
    "held_cards[]", "contributions[].joined_cards[]",
    // Which of a dig's texts its owner's version changed (0250): a pointer to a text that is itself checked, no text of its own.
    "contributions[].edited[].pointer",
    // Where an open point of the end game is dug from: its entry's number and its path (`path_id`, excluded by its _id name below), names of
    // places, no texts.
    "end_game.open[].dig.ref", "reports[].end_game.open[].dig.ref"].includes(path)) return true;
  if (path === "floor" || path.startsWith("floor.") || path === "answer.edges" || path.startsWith("answer.edges[]")) return true;
  const segments = path.split(".").map(segment => segment.replace(/\[\]$/, ""));
  return segments.some(segment => segment === "maker_lineage" || segment === "reviewer_lineage"
    || /_(ref|refs|id|at|as_of)$/.test(segment));
}

export type CheckedText = Readonly<{ kind: PublicationPartKind; text: string }>;

function leavesAt(value: unknown, segments: readonly string[]): string[] {
  if (segments.length === 0) return typeof value === "string" ? [value] : [];
  if (value === null || typeof value !== "object") return [];
  const segment = segments[0]!;
  const array = segment.endsWith("[]");
  const child = (value as Record<string, unknown>)[array ? segment.slice(0, -2) : segment];
  if (array) return Array.isArray(child) ? child.flatMap(item => leavesAt(item, segments.slice(1))) : [];
  return leavesAt(child, segments.slice(1));
}

export function extractCheckedText(snapshot: PublicDebate): readonly CheckedText[] {
  return CHECKED_TEXT_PATHS.flatMap(({ path, kind }) => leavesAt(snapshot, path.split(".")).map(text => ({ kind, text })));
}

/**
 * FIX-HS2-t (TEST rehearsal, supersedes D-S02-15's cross-kind packing): every judge call carries exactly ONE part
 * kind. Measured on the real judge: the §5 fallback question alone was BLOCK 4/4, packed in one call with a refuting
 * summary it was ALLOW 3/4 — the other parts of a call dilute a part's verdict. With one kind per call no other part
 * shares the call, so no other part can lower that part's verdict; R6 still combines the calls BLOCK > UNSURE >
 * UNAVAILABLE > ALLOW. Leaves of one kind stay together in path order and are split only by the code-point budget.
 */
export function packJudgeCalls(leaves: readonly CheckedText[], maxCodePoints = 12_000): readonly {
  fields: readonly { name: string; content: string }[];
}[] {
  if (!Number.isSafeInteger(maxCodePoints) || maxCodePoints < 1) throw new RangeError("Invalid material budget");
  const calls: { fields: { name: string; content: string }[] }[] = [];
  let fields: { name: string; content: string }[] = [], size = 0;
  const flush = () => { if (fields.length) calls.push({ fields }); fields = []; size = 0; };
  for (const leaf of leaves) {
    const points = [...leaf.text], name = leaf.kind.toLowerCase();
    if (fields.length && fields[0]!.name !== name) flush();
    if (points.length > maxCodePoints) {
      flush();
      for (let offset = 0; offset < points.length; offset += maxCodePoints) {
        fields = [{ name, content: points.slice(offset, offset + maxCodePoints).join("") }];
        size = Math.min(maxCodePoints, points.length - offset);
        if (size === maxCodePoints) flush();
      }
      continue;
    }
    const existing = fields.find(field => field.name === name);
    if (size + points.length + (existing ? 2 : 0) > maxCodePoints) flush();
    const field = fields.find(field => field.name === name);
    if (field) { field.content += "\n\n" + leaf.text; size += 2; }
    else fields.push({ name, content: leaf.text });
    size += points.length;
  }
  flush();
  return calls;
}
