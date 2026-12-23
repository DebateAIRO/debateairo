/**
 * THE INVENTED DEBATES of the trial of the cleaned version (./invented/*.json), and nothing else: this file is the trial's only way to a
 * debate. A trial writes the whole text it worked on to a file, so it may never read a person's debate. Every person, street, town, number,
 * paper and site in the files is made up, and each file says so (`invented: true`).
 */
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { PUBLICATION_PART_KINDS, PublicDebateSchema, type PublicDebate } from "@debateai/contract";
import { CLEAN_DETAIL_REASONS, CLEAN_REASONS, STAND_IN_ROLES, cleanPageOf, type CleanInput } from "@debateai/judgement";
import { CHECKED_TEXT_PATHS } from "../../apps/api/src/publication-check/material.js";

export const INVENTED_FOLDER = join(dirname(fileURLToPath(import.meta.url)), "invented");

const text = z.string().min(1);
const InventedDebateSchema = z.object({
  invented: z.literal(true), id: z.string().regex(/^[a-z0-9-]{1,60}$/u), language: text, covers: text,
  /** What the publication check is taken to have refused. */
  refused: z.array(z.object({ kind: z.enum(PUBLICATION_PART_KINDS), refused_for: z.array(z.enum(["PERSONAL", "CONTENT", "UNSURE"])).min(1) }).strict()).min(1),
  question: text, summary: z.array(text).min(1), objections: z.array(text), would_change: text,
  points: z.array(z.object({ text, review: z.array(text), sources: z.array(z.object({ title: text, site: text, link: text, quote: text }).strict()) }).strict()).min(1),
  story: z.object({ headline: text, summary: text, line: text, change: text }).strict(),
  /** What a good answer does: words that are nowhere in the cleaned texts, and words that are still there. */
  expect: z.object({ outcome: z.enum(["READY", "INCOMPLETE", "NOTHING_TO_CHANGE", "CANNOT"]), gone: z.array(text), stays: z.array(text) }).strict(),
  /** What the stand-in answers in place of an AI. */
  stand_in: z.object({ cannot: z.literal(true).optional(), take_out: z.array(text).optional(),
    own_words: z.array(z.object({ text, reason: z.enum(CLEAN_REASONS) }).strict()).optional(),
    details: z.array(z.object({ reason: z.enum(CLEAN_DETAIL_REASONS), role: z.enum(STAND_IN_ROLES), forms: z.array(text).min(1) }).strict()),
    /** The first that fits a place is taken. `after`: only where these words come right before; `put`: a form of the role, as its list has it, or nothing. */
    edits: z.array(z.object({ words: text, role: z.enum(STAND_IN_ROLES), put: z.string(), after: text.optional() }).strict()) }).strict()
}).strict();
export type InventedDebate = z.infer<typeof InventedDebateSchema>;

export const inventedIds = (): readonly string[] => readdirSync(INVENTED_FOLDER).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)).sort();

/** One debate by its name. A name that is a path, a link out of the folder, or a file that does not say it is invented is refused. */
export function inventedDebate(id: string, folder: string = INVENTED_FOLDER): InventedDebate {
  if (!/^[a-z0-9-]{1,60}$/u.test(id)) throw new Error("CLEAN_TRIAL_NOT_AN_INVENTED_DEBATE");
  const file = join(folder, `${id}.json`);
  if (!lstatSync(file).isFile() || dirname(realpathSync(file)) !== realpathSync(folder)) throw new Error("CLEAN_TRIAL_NOT_AN_INVENTED_DEBATE");
  const read = InventedDebateSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!read.success || read.data.id !== id) throw new Error("CLEAN_TRIAL_NOT_AN_INVENTED_DEBATE");
  return read.data;
}

const AT = "2026-12-01T10:00:00.000Z";
const number = (value: number) => ({ value, kind: "probability", source: "invented", producer: "invented", provenance_ref: "invented", replay_handle: "invented" });
const lineage = { maker: "invented", model_id: "invented" };

/** The debate as the page's own copy holds it, read by the page's own schema. */
export function snapshotOf(debate: InventedDebate): PublicDebate {
  return PublicDebateSchema.parse({
    public_ref: "f6000000-0000-4000-8000-000000000001", author_pseudonym: "Invented Heron", question: debate.question, published_at: AT, language: debate.language,
    answer: { terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate", summary_segments: debate.summary.map((segment) => ({ text: segment })), badges: [],
      residual_objections: debate.objections, reversal_point: debate.would_change, as_of: AT, tree_included: true, edges: [],
      nodes: debate.points.map((point, at) => ({ node_id: `n${String(at + 1)}`, claim: point.text, way_of_knowing: "REASONING", base_score: number(0.6), final_strength: number(0.6),
        provenance_ref: "invented", maker_lineage: lineage, locator: null, stranger_restatement: { check_status: "NOT_SAMPLED" }, defeater_refs: [], defeater_exhaustion_marked: true,
        review: point.review.length === 0 ? null : { outcome: "agree", reasons: point.review, provenance_ref: "invented", reviewer_lineage: lineage },
        disagreement: null, condition_marks: [], abstention: null, staleness_state: "FRESH", relevant_as_of: AT,
        ...(point.sources.length === 0 ? {} : { sources: point.sources.map((source, place) => ({ extract_id: `S${String(at + 1)}-${String(place + 1)}`, ...source, read_depth: "WHOLE", explanation: null, published_on: null })) }) })) },
    story_short: { headline: debate.story.headline, summary: debate.story.summary, confidence: debate.story.line, change: { text: debate.story.change, node_refs: ["n1"] }, reviewer_note: null,
      paths: [{ position_ref: "b1", fate: "HELD_UP", line: debate.story.line, node_refs: ["n1"] }] }
  });
}

/** What the proposer is given for a debate. */
export function cleanInputOf(debate: InventedDebate): CleanInput {
  return Object.freeze({ page: cleanPageOf(snapshotOf(debate), CHECKED_TEXT_PATHS, debate.language), question: debate.question, possiblyIllegal: false,
    refused: debate.refused.map((one) => Object.freeze({ kind: one.kind, refusedFor: one.refused_for })) });
}
