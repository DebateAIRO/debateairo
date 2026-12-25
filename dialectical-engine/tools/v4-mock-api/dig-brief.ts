/*
 * The dig brief (POST /v1/asks/dig-brief), as the stand-in writes it: a made-up brief that reads like the real call's, chosen by the
 * kind of point dug (the place the page names), so the side panel and a public card's dig box can be clicked through. The switch
 * `brief=` picks the scene: AI (default: a brief with one question to the person and the facts line's flag), PLAIN (a brief with no
 * question to the person and no facts needed), NONE (no brief: the page offers the point's own words), SLOW (no answer until 25 s, past
 * the page's own 22 s wait, so the page gives up and offers the point's own words), TAKEN (409 PUBLIC_DIG_CARD_DIGGING, as a card
 * someone is digging answers). No AI, no charge.
 */
import { DigBriefRequestSchema, DigBriefResponseSchema, PUBLIC_OPEN_POINT_PLACE, openPointPathOf, type DigBrief, type DigBriefRequest, type DigBriefResponse } from "../../packages/contract/src/index.js";

export const DIG_BRIEF_SCENES = ["AI", "PLAIN", "NONE", "SLOW", "TAKEN"] as const;
export type DigBriefScene = (typeof DIG_BRIEF_SCENES)[number];

/**
 * A dig, or a brief, that names an open point by the name only the server makes for it ("op:…"): refused before anything else, as the API refuses
 * it on every road (apps/api/src/dig-admission.ts `namesServerMadePlace`). Null: it names none.
 */
export function serverMadePlaceRefusal(asked: Readonly<{ places: readonly string[]; picks?: readonly Readonly<{ place: string }>[] | undefined }>): Readonly<{ status: 400; body: Readonly<{ error: string; message: string }> }> | null {
  const named = [...asked.places, ...(asked.picks ?? []).map((pick) => pick.place)].some((place) => PUBLIC_OPEN_POINT_PLACE.test(place));
  return named ? { status: 400, body: { error: "PUBLIC_DIG_NEEDS_A_PATH", message: "PUBLIC_DIG_NEEDS_A_PATH" } } : null;
}

/** How long the SLOW scene keeps the page waiting: past the page's own wait (lib/v4/digBrief.ts DIG_BRIEF_PAGE_WAIT_MS). */
const MOCK_DIG_BRIEF_SLOW_MS = 25_000;

const DEFINITION = Object.freeze({ text: "What do you mean by the change it depends on?", answers: ["A change in costs", "A change in rules", "Both"] });

/**
 * The brief for a point by its place: what would change the answer, an objection, a narrower point a dig left open ("open:<path ref>"), a
 * still-argued point, a path, or a left-out path.
 */
export function mockDigBrief(place: string, scene: DigBriefScene = "AI"): DigBrief {
  const plain = scene === "PLAIN";
  const base = place === "w"
    ? {
      goal_question: "Which of the possible changes is realistic within ten years, how likely is each on what is known today, and what would follow from each for the answer?",
      candidates: ["Costs fall faster than planned", "Rules change and slow building", "Neither changes enough to matter"],
      done_when: "Each change has a likelihood with a reason, and what follows from the likeliest is said plainly."
    }
    : place.startsWith("o:")
      ? {
        goal_question: "How much does this objection weaken the answer, and under which conditions would it overturn it?",
        candidates: ["It weakens the answer only at the margins", "It overturns the answer in some places", "It does not hold once costs are counted"],
        done_when: "The objection's weight is stated with the conditions under which it decides the answer."
      }
      : place.startsWith("open:")
        ? {
          goal_question: "What would show whether this narrower point holds, and how much of the path's finding rests on it?",
          candidates: ["It holds, and the path's finding stands", "It holds only in part, and the finding narrows", "It does not hold, and the finding falls"],
          done_when: "The evidence that would settle the narrower point is named, with what follows for the path's finding."
        }
      : place.startsWith("path:")
        ? {
          goal_question: "What decides whether this path holds: which of its assumptions is weakest, and what happens to the path if it fails?",
          candidates: ["Its cost assumption is the weakest", "Its timing assumption is the weakest", "It holds even if one assumption fails"],
          done_when: "The weakest assumption is named with a reason, and the path's fate without it is stated."
        }
        : {
          goal_question: "Which side of this disputed point is better supported, and what evidence would settle it either way?",
          candidates: ["The point holds as written", "The point holds only with a narrower claim", "The point does not hold"],
          done_when: "One side is shown better supported, or the evidence that would settle it is named."
        };
  return Object.freeze({
    ...base,
    already_found: [
      "Renewables are cheaper per unit of energy in most places studied.",
      "Firm power is still needed for long windless spells."
    ],
    questions: plain ? [] : [DEFINITION],
    needs_facts: !plain,
    note_for_debaters: `Already found: renewables are cheaper per unit of energy in most places studied, and firm power is still needed for long windless spells. Weigh these against each other: ${base.candidates.join("; ")}. Settled when: ${base.done_when}`,
    note_per_candidate: `Argue how likely your path's candidate answer is, and what would follow from it. Already found: renewables are cheaper per unit of energy in most places studied, and firm power is still needed for long windless spells. Settled when: ${base.done_when}`
  });
}

/**
 * The route's answer: a status and a body (checked against the contract before it is sent), or a wait. `openPointUnder`: whether the
 * debate the request names shows a narrower point left open under a path; a place "open:<path ref>" with none there has no point to
 * read, so its brief is NONE, as the API answers it. `answerHolds`: the same for an open point of the answer ("eg:<version>:<index>"), whose
 * brief is a disputed point's.
 */
export function mockDigBriefAnswer(body: unknown, scene: DigBriefScene,
  openPointUnder: (request: DigBriefRequest, under: string) => boolean = () => true,
  answerHolds: (request: DigBriefRequest) => boolean = () => true): Readonly<{ status: number; body: unknown; delayMs: number }> {
  const asked = DigBriefRequestSchema.safeParse(body);
  if (!asked.success) return { status: 400, body: { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" }, delayMs: 0 };
  const serverMade = serverMadePlaceRefusal({ places: [asked.data.place] });
  if (serverMade !== null) return { ...serverMade, delayMs: 0 };
  if (scene === "TAKEN") return { status: 409, body: { error: "PUBLIC_DIG_CARD_DIGGING", message: "PUBLIC_DIG_CARD_DIGGING" }, delayMs: 0 };
  const under = openPointPathOf(asked.data.place);
  if (under !== null && !openPointUnder(asked.data, under)) return { status: 200, body: { source: "NONE" }, delayMs: 0 };
  if (asked.data.place.startsWith("eg:") && !answerHolds(asked.data)) return { status: 200, body: { source: "NONE" }, delayMs: 0 };
  const brief = scene === "NONE" ? null : mockDigBrief(asked.data.place, scene);
  const answer: DigBriefResponse = brief === null ? { source: "NONE" } : { source: "AI", brief, candidate_paths: mockCandidatePaths(asked.data.place, brief) };
  // A brief takes a few seconds, as the real call does; SLOW waits past the page.
  return { status: 200, body: DigBriefResponseSchema.parse(answer), delayMs: scene === "SLOW" ? MOCK_DIG_BRIEF_SLOW_MS : 1_500 };
}

/**
 * How wide's second option: each candidate as a path of its own, with a reference the stand-in writes (never verified here, as its
 * other references are not: apps/api/src/start-paths-at-ask.ts signBriefCandidatePaths signs the real ones).
 */
export function mockCandidatePaths(place: string, brief: DigBrief): NonNullable<Extract<DigBriefResponse, { source: "AI" }>["candidate_paths"]> {
  return brief.candidates.map((question, at) => ({ title: question.length <= 120 ? question : `${question.slice(0, 119)}…`, question,
    ref: `${Buffer.from(JSON.stringify({ k: "brief-candidate", place, no: at + 1 }), "utf8").toString("base64url")}.mock` }));
}
