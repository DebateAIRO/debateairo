import { PublicDebateSchema, type PublicDebate } from "../../packages/contract/src/index.js";

/*
 * A public path debate in the shape the live site serves (`GET /v1/public/debates/{ref}`), trimmed and reworded from a real
 * one: what its public page must read right.
 *   - The answer is still argued (`branches.main_trust`) and the storyteller says the estimate is fragile, while most of the
 *     published points are "Sure for the case named": a count of the points would say "Mostly sure".
 *   - Path b2 was rewritten by a dig: its newest line is the dig's, while the snapshot's word for it is from before the dig.
 *   - The main answer was updated: its first block is several paragraphs, not a headline.
 *   - The report's whole answer opens with the short answer's own sentences.
 *   - A still-argued point is several sentences long (it is both a finding and a place to dig).
 *   - The dig's own path carries its arguments raw: a source code, an English quote.
 */

export const READS_REF = "f5000000-0000-4000-8000-000000000001";
export const READS_UPDATE_REF = "f5000000-0000-4000-8000-000000000002";

export const READS_CONFIDENCE = "The estimate is fragile: the idea that today's institutions stay standing was neither refuted nor proven.";
export const READS_B2_OLD_LINE = "Clear signals can show where the transition is heading, but they cannot prove alone whether it succeeds.";
export const READS_B2_NEW_LINE = "Signals show the direction of the transition, and the same signals can also come before a collapse.";
export const READS_ARGUED_FIRST = "The strongest counter-position is that the local police chief obeys the ministry, not the mayor.";
export const READS_ARGUED_POINT = `${READS_ARGUED_FIRST} Pay, career and protection come from the federal hierarchy, not from the local treasury. `
  + "Governors have political bases but no command over the force units, which stay vertically tied to the centre.";
export const READS_UPDATE_PARAGRAPHS = [
  "There is no sure answer. In the first one to two years after a total defeat, the outcome would depend mostly on institutions.",
  "History offers no single model. The Soviet collapse of 1991 brought a deep economic crisis, but no general war at the centre.",
  "Concrete signals, such as stable prices and wages paid on time, can show the direction of the transition, but do not decide it.",
  "For a personal or professional decision, prepare for several scenarios, not for a precise forecast."
] as const;
export const READS_UPDATE_SECOND = "What would decide it is how the army and the services behave in the first weeks after the defeat.";
export const READS_SHORT_ANSWER = "There is no sure answer. What follows would depend mostly on institutions: whether the army and the security services stay united.";
export const READS_WHOLE_SECOND = "To judge the direction of the transition, concrete signs are useful: stable prices, banks that work, an orderly withdrawal.";
export const READS_RAW_POINT = "The strongest counter-position: funds cannot arrive in time (S2-16), and «No police force was functioning through the country» (S2-19).";
export const READS_DIG_LINE = "International funds could not reach salaries in time in the first months.";

/** A published point with a second AI's review: "agree" on a reasoned point reads "Sure for the case named", "dispute" reads "Still argued". */
function point(id: string, claim: string, outcome: "agree" | "dispute"): Record<string, unknown> {
  const made = { value: 0.5, kind: "probability", source: "mock", producer: "mock", provenance_ref: "REDACTED_OWNER_ONLY", replay_handle: "REDACTED_OWNER_ONLY" };
  return {
    node_id: id, claim, way_of_knowing: "REASONING", base_score: made, final_strength: made, provenance_ref: "REDACTED_OWNER_ONLY",
    maker_lineage: { maker: "mock", model_id: "mock-model" },
    review: { outcome, reasons: ["The second AI's reason."], provenance_ref: "REDACTED_OWNER_ONLY", reviewer_lineage: { maker: "mock-other", model_id: "mock-model" } },
    locator: null, stranger_restatement: { check_status: "NOT_SAMPLED" }, defeater_refs: [], defeater_exhaustion_marked: true,
    disagreement: null, condition_marks: [], abstention: null, staleness_state: "FRESH", relevant_as_of: "2026-11-29T13:14:00.000Z"
  };
}

function edge(id: string, from: string, to: string, relation: "support" | "attack"): Record<string, unknown> {
  return { edge_id: id, from_node_ref: from, target_kind: "NODE", target_ref: to, relation,
    strength: { status: "PRESENT", number: { value: 0.6, kind: "probability", source: "mock", producer: "mock", provenance_ref: "REDACTED_OWNER_ONLY", replay_handle: "REDACTED_OWNER_ONLY" } },
    provenance_ref: "REDACTED_OWNER_ONLY", placeholder: false };
}

function branch(order: number, title: string, line: string, trust: "SURE_FOR_CASE" | "STILL_ARGUED"): Record<string, unknown> {
  const question = `${title}: what would it look like?`;
  return {
    path_id: `b${String(order)}`, order, title, question, author: "AI_SUGGESTION", viewpoints: [{ title, question, own: false }], state: "ARGUED",
    outcome: { state: "READY", text: { line, summary: line, fate: "PARTLY_HELD" }, what_changed: [], trust }
  };
}

/** The debate as the page receives it. `overrides` replaces top-level fields (a test that needs no story, say). */
export function publicReadsDebate(overrides: Record<string, unknown> = {}): PublicDebate {
  const summary = READS_UPDATE_PARAGRAPHS[0];
  return PublicDebateSchema.parse({
    public_ref: READS_REF, author_pseudonym: "Grand Finch", question: "What would happen if the war were lost?", published_at: "2026-11-29T13:16:26.777Z",
    language: "en",
    answer: {
      terminal: "SERVED", verdict: "CONTESTED", verdict_available: true, confidence_band: "CAPPED",
      summary_segments: [{ text: summary }], badges: [], residual_objections: [], reversal_point: "Evidence on how the army behaves in the first weeks.",
      as_of: "2026-11-29T13:13:32.146Z",
      nodes: [
        point("n1", "The same institutions that run the country today would stay working in the first months.", "agree"),
        point("n2", "Mid-level leaders would take control rather than new actors.", "agree"),
        point("n3", READS_ARGUED_POINT, "dispute"),
        point("n4", "Stable prices and wages paid on time are useful signs.", "agree"),
        point("n5", "Queues, empty shelves and local militias are signs of danger.", "agree")
      ],
      edges: [edge("e1", "n2", "n1", "support"), edge("e2", "n3", "n1", "attack"), edge("e3", "n5", "n4", "support")],
      tree_included: true
    },
    story_short: {
      headline: "There is no sure answer: the outcome would depend mostly on institutions",
      summary,
      confidence: READS_CONFIDENCE,
      paths: [
        { position_ref: "b1", fate: "PARTLY_HELD", line: "The idea that the security apparatus takes power almost unchanged has weak support.", node_refs: ["n1", "n2", "n3"] },
        { position_ref: "b2", fate: "PARTLY_HELD", line: READS_B2_OLD_LINE, node_refs: ["n4", "n5"] }
      ],
      change: { text: "The conclusion could change with evidence on how the army behaves in the first weeks.", node_refs: ["n1"] },
      reviewer_note: null,
      double_checked: true
    },
    contributions: [{
      position_ref: "b2", contributor: "Grand Finch", contributed_on: "2026-11-29", line: READS_B2_NEW_LINE,
      summary: "Signals give useful hints, but the same signs can appear in an authoritarian consolidation.", fate: "PARTLY_HELD",
      what_changed: ["One argument shows that calm on the surface can live with fragile institutions."],
      update_ref: READS_UPDATE_REF, own_rewrite: true, on_ref: null,
      dig_paths: [{ position_ref: "b3", line: READS_DIG_LINE, fate: "PARTLY_HELD", points: [READS_RAW_POINT] }]
    }],
    main_answer_update: { updated_at: "2026-11-29T13:38:43.581Z", segments: [{ text: READS_UPDATE_PARAGRAPHS.join("\n\n") }, { text: READS_UPDATE_SECOND }] },
    reports: [{
      report_version: 1, written_at: "2026-11-29T13:24:46.781Z", writer: "Grand Finch",
      answer: { segments: [`${READS_SHORT_ANSWER} The most supported guess is that the security apparatus stays working.\n\n${READS_WHOLE_SECOND}`] },
      story: { short_answer: READS_SHORT_ANSWER, what_would_change: "Evidence on how the army behaves in the first weeks.", how_it_went: [], still_open: [] },
      sources: [], shortened: false
    }],
    branches: {
      source: "MENU", width: 2,
      paths: [
        branch(1, "What a controlled collapse means", "The same power structures would most likely stay standing.", "STILL_ARGUED"),
        branch(2, "Signals of the direction", READS_B2_OLD_LINE, "SURE_FOR_CASE")
      ],
      also_raised: [], main_trust: "STILL_ARGUED"
    },
    ...overrides
  });
}
