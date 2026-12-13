/**
 * THE OWNER'S AI COST PAGE: the database's two answers turned into what the Team page shows.
 *
 * Plain words: every charge for an AI call or a web search is one row of the spend ledger. The database adds those rows
 * up (staff.read_ai_cost for a span of days, staff.read_ai_cost_debate for one debate) and this file arranges the sums:
 * a debate by its parts (the debate, its story, each dig), by the step of the flow that spent the money and by the model
 * called; a span by the charges outside any debate and by the vendor that sends the invoice. Every line is a sum over
 * the rows handed in, so each table adds up to its total. Pure: it reads nothing and writes nothing.
 */
import { TypedDomainError } from "@debateai/kernel";
import { COST_STEP_NAMES, COST_STEP_WORDS, costStepCode, costStepName, costStepWords } from "./cost-readout.js";
import { isWebSearchProviderRef } from "./web-charge.js";

/** The sums every line of one debate carries. Amounts in millionths of a dollar. */
export interface AiCostSums {
  charge_micros: number;
  charges: number;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  cached_reported_charges: number;
  list_micros: number;
  listed_charge_micros: number;
  listed_charges: number;
  fallback_charges: number;
}

const SUMS = ["charge_micros", "charges", "input_tokens", "output_tokens", "cached_input_tokens", "cached_reported_charges",
  "list_micros", "listed_charge_micros", "listed_charges", "fallback_charges"] as const;

/** One debate of a span, as the database sends it and the page shows it. */
export interface AiCostDebateLineAnswer {
  root_run_id: string;
  started_at: string | null;
  plan_tier: string | null;
  publication_ref: string | null;
  digs: number;
  charge_micros: number;
  charges: number;
  list_micros: number;
  listed_charge_micros: number;
  listed_charges: number;
  /** 0267: the part of `charge_micros` the site paid instead of the person (the ledger's waivers), and how many charges. */
  site_paid_micros: number;
  site_paid_charges: number;
}

/** staff.read_ai_cost_v2's answer (0207's, with what the site paid). */
export interface AiCostSpanAnswer {
  from: string;
  to: string;
  total: Readonly<{ charge_micros: number; charges: number; site_paid_micros: number; site_paid_charges: number }>;
  debate_count: number;
  median_micros: number | null;
  ninetieth_micros: number | null;
  dearest: readonly AiCostDebateLineAnswer[];
  outside: readonly Readonly<{ spend_source: string; charge_micros: number; charges: number }>[];
  vendors: readonly Readonly<{ month: string; provider_ref: string; charge_micros: number; charges: number }>[];
}

/** One group of one debate's charges, as staff.read_ai_cost_debate adds them up. */
export interface AiCostGroupAnswer extends AiCostSums {
  run_id: string;
  spend_source: string;
  model_role: string | null;
  call_site_key: string | null;
  provider_ref: string;
  maker: string | null;
  model_id: string | null;
}

/** staff.read_ai_cost_debate_v2's answer: the debate's runs (the root first), its charges grouped, and what the site paid of them (0267). */
export interface AiCostDebateAnswer {
  root_run_id: string;
  started_at: string | null;
  plan_tier: string | null;
  publication_ref: string | null;
  runs: readonly Readonly<{ run_id: string; parent_run_id: string | null; started_at: string | null; public_dig: boolean }>[];
  groups: readonly AiCostGroupAnswer[];
  site_paid: Readonly<{ charge_micros: number; charges: number }>;
}

export type AiCostPart = Readonly<{ kind: "DEBATE" | "STORY" | "DIG"; run_id: string; started_at: string | null; public_dig: boolean }> & Readonly<AiCostSums>;
export type AiCostStepLine = Readonly<{ code: string; name: string | null; words: string | null }> & Readonly<AiCostSums>;
export type AiCostModelLine = Readonly<{ provider_ref: string; maker: string | null; model_id: string | null }> & Readonly<AiCostSums>;

export interface AiCostDebateView {
  root_run_id: string;
  started_at: string | null;
  plan_tier: string | null;
  publication_ref: string | null;
  total: Readonly<AiCostSums>;
  parts: readonly AiCostPart[];
  steps: readonly AiCostStepLine[];
  models: readonly AiCostModelLine[];
  unanswered: Readonly<{ charge_micros: number; charges: number }>;
  /** Null when the database's figure was above the total it is part of (refused for this figure alone, `onRefused` told). */
  site_paid: Readonly<{ charge_micros: number; charges: number }> | null;
}

/** A listed debate as the page shows it: what the site paid is null when it was refused (above the line's own total). */
export type AiCostDebateLineView = Readonly<Omit<AiCostDebateLineAnswer, "site_paid_micros" | "site_paid_charges"> & {
  site_paid_micros: number | null; site_paid_charges: number | null }>;

/** Told of each figure of what the site paid that was refused: the debate's root run, or null for the span's total. */
export type AiCostRefused = (rootRunId: string | null) => void;

export interface AiCostPageView {
  days: number;
  from: string;
  to: string;
  total: Readonly<{ charge_micros: number; charges: number; site_paid_micros: number | null; site_paid_charges: number | null }>;
  debates: Readonly<{ count: number; median_micros: number | null; ninetieth_micros: number | null; dearest: readonly AiCostDebateLineView[] }>;
  outside: readonly Readonly<{ source: string; name: string | null; words: string | null; charge_micros: number; charges: number }>[];
  vendors: readonly Readonly<{ month: string; vendor: string; charge_micros: number; charges: number }>[];
}

/** The sources of a story's charges: the story's own calls and its calls sent and never answered. */
const STORY_SOURCES: ReadonlySet<string> = new Set(["STORY", "STORY_UNANSWERED"]);
/** The sources of calls sent and never answered. */
const UNANSWERED_SOURCES: ReadonlySet<string> = new Set(["RUN_UNANSWERED", "STORY_UNANSWERED"]);

/**
 * Who sends the invoice for each spending gate (`PreviewModelRow.provider`): the bill the Owner holds a vendor's line
 * against. Bedrock's calls are billed by Amazon Web Services.
 */
export const AI_COST_GATE_VENDORS: Readonly<Record<string, string>> = Object.freeze({
  deepinfra: "DeepInfra",
  anthropic: "Anthropic",
  bedrock: "Amazon Web Services",
  nanogpt: "NanoGPT"
});
/** Web searches go through the Perplexity gate and are billed by Perplexity. */
export const AI_COST_SEARCH_VENDOR = "Perplexity" as const;

/**
 * The vendor that bills a charge booked under `providerRef`. `gateOf` names the spending gate a reviewed ref goes through
 * (the API passes `previewModelRowForRef(ref)?.provider`); this package does not read the providers' rows itself. A ref
 * nobody can map keeps its own name, so its money still has a line of its own.
 */
export function aiCostVendorOf(providerRef: string, gateOf: (providerRef: string) => string | undefined): string {
  if (isWebSearchProviderRef(providerRef)) return AI_COST_SEARCH_VENDOR;
  const gate = gateOf(providerRef);
  return gate !== undefined && Object.hasOwn(AI_COST_GATE_VENDORS, gate) ? AI_COST_GATE_VENDORS[gate]! : providerRef;
}

function invalid(what: string): TypedDomainError {
  return new TypedDomainError("AI_COST_ANSWER_INVALID", `${what} is not a whole number that is not negative`);
}

function whole(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid(what);
  return value;
}

/** A percentile can fall between two debates; the nearer whole millionth is shown. */
function rounded(value: unknown, what: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw invalid(what);
  return whole(Math.round(value), what);
}

function zero(): AiCostSums {
  return { charge_micros: 0, charges: 0, input_tokens: 0, output_tokens: 0, cached_input_tokens: 0, cached_reported_charges: 0,
    list_micros: 0, listed_charge_micros: 0, listed_charges: 0, fallback_charges: 0 };
}

function addInto(total: AiCostSums, group: Readonly<AiCostSums>): void {
  for (const field of SUMS) total[field] = whole(total[field] + whole(group[field], field), field);
}

function sumOf(groups: Iterable<Readonly<AiCostSums>>): Readonly<AiCostSums> {
  const total = zero();
  for (const group of groups) addInto(total, group);
  return Object.freeze(total);
}

const byText = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;

/** Lines keyed by `keyOf`, each the sum of its groups, dearest first; lines of the same cost by their key. */
function linesBy<T>(groups: readonly AiCostGroupAnswer[], keyOf: (group: AiCostGroupAnswer) => string,
  headOf: (group: AiCostGroupAnswer) => T): readonly (Readonly<T> & Readonly<AiCostSums>)[] {
  const lines = new Map<string, { head: T; sums: AiCostSums }>();
  for (const group of groups) {
    const key = keyOf(group);
    let line = lines.get(key);
    if (line === undefined) { line = { head: headOf(group), sums: zero() }; lines.set(key, line); }
    addInto(line.sums, group);
  }
  return Object.freeze([...lines].sort(([leftKey, left], [rightKey, right]) => right.sums.charge_micros - left.sums.charge_micros || byText(leftKey, rightKey))
    .map(([, line]) => Object.freeze({ ...line.head, ...line.sums })));
}

/** Oldest first; a run with no start time after the others, then by id, so two reads of the same rows show the same. */
function byStart(left: Readonly<{ run_id: string; started_at: string | null }>, right: Readonly<{ run_id: string; started_at: string | null }>): number {
  if (left.started_at !== right.started_at) {
    if (left.started_at === null) return 1;
    if (right.started_at === null) return -1;
    const order = Date.parse(left.started_at) - Date.parse(right.started_at);
    if (Number.isFinite(order) && order !== 0) return order;
  }
  return byText(left.run_id, right.run_id);
}

/**
 * One debate: its whole cost, by part, by step, by model, and what was sent and never answered.
 *
 * Parts: DEBATE is the root run's charges other than its story's; STORY the root run's story charges (left out when it
 * has none); DIG one line for each other run, oldest first. A charge booked to a run the answer does not list still
 * gets a DIG line, so the parts add up to the total.
 */
export function buildAiCostDebate(answer: AiCostDebateAnswer, refused: AiCostRefused = () => undefined): AiCostDebateView {
  const root = answer.root_run_id.toLowerCase();
  const runs = new Map(answer.runs.map((run) => [run.run_id.toLowerCase(), run]));
  const rootRun = runs.get(root);
  const groupsOfRun = new Map<string, AiCostGroupAnswer[]>();
  for (const group of answer.groups) {
    const runId = group.run_id.toLowerCase();
    const list = groupsOfRun.get(runId);
    if (list === undefined) groupsOfRun.set(runId, [group]); else list.push(group);
  }
  const rootGroups = groupsOfRun.get(root) ?? [];
  const story = rootGroups.filter((group) => STORY_SOURCES.has(group.spend_source));
  const rootPart = (kind: "DEBATE" | "STORY", groups: readonly AiCostGroupAnswer[]): AiCostPart => Object.freeze({
    kind, run_id: answer.root_run_id, started_at: rootRun?.started_at ?? answer.started_at, public_dig: rootRun?.public_dig ?? false, ...sumOf(groups)
  });
  const digIds = new Set<string>([...runs.keys(), ...groupsOfRun.keys()]);
  digIds.delete(root);
  const digs = [...digIds].map((runId) => {
    const run = runs.get(runId);
    return { run_id: run?.run_id ?? groupsOfRun.get(runId)![0]!.run_id, started_at: run?.started_at ?? null, public_dig: run?.public_dig ?? false,
      groups: groupsOfRun.get(runId) ?? [] };
  }).sort(byStart);
  const parts: AiCostPart[] = [rootPart("DEBATE", rootGroups.filter((group) => !STORY_SOURCES.has(group.spend_source)))];
  if (story.length > 0) parts.push(rootPart("STORY", story));
  for (const dig of digs) {
    parts.push(Object.freeze({ kind: "DIG" as const, run_id: dig.run_id, started_at: dig.started_at, public_dig: dig.public_dig, ...sumOf(dig.groups) }));
  }
  const unanswered = sumOf(answer.groups.filter((group) => UNANSWERED_SOURCES.has(group.spend_source)));
  const total = sumOf(answer.groups);
  return Object.freeze({
    root_run_id: answer.root_run_id, started_at: answer.started_at, plan_tier: answer.plan_tier, publication_ref: answer.publication_ref,
    total,
    parts: Object.freeze(parts),
    steps: linesBy(answer.groups, stepCodeOf, (group) => {
      const code = stepCodeOf(group);
      return { code, name: costStepName(code), words: costStepWords(code) };
    }),
    models: linesBy(answer.groups, (group) => JSON.stringify([group.provider_ref, group.maker, group.model_id]),
      (group) => ({ provider_ref: group.provider_ref, maker: group.maker, model_id: group.model_id })),
    unanswered: Object.freeze({ charge_micros: unanswered.charge_micros, charges: unanswered.charges }),
    site_paid: sitePaidWithin(answer.site_paid?.charge_micros, answer.site_paid?.charges, total, () => refused(answer.root_run_id))
  });
}

/**
 * What the site paid of a total (0267): the database reads it from the same charges in the same statement, so it is never above the
 * total. A figure that is above it is refused for itself alone: null, and `refused` is told which debate (the rest of the page stays).
 * A value that is not a whole number refuses the whole answer, as any answer that does not add up.
 */
function sitePaidWithin(micros: unknown, charges: unknown, total: Readonly<{ charge_micros: number; charges: number }>,
  refused: () => void): Readonly<{ charge_micros: number; charges: number }> | null {
  const paid = Object.freeze({ charge_micros: whole(micros, "site_paid_micros"), charges: whole(charges, "site_paid_charges") });
  if (paid.charge_micros > total.charge_micros || paid.charges > total.charges) {
    refused();
    return null;
  }
  return paid;
}

function stepCodeOf(group: AiCostGroupAnswer): string {
  return costStepCode({ spendSource: group.spend_source, callSiteKey: group.call_site_key, providerRef: group.provider_ref });
}

/** The span's total and what the site paid of it (0267). */
function spanTotalOf(total: AiCostSpanAnswer["total"], refused: AiCostRefused): AiCostPageView["total"] {
  const sums = { charge_micros: whole(total.charge_micros, "charge_micros"), charges: whole(total.charges, "charges") };
  const paid = sitePaidWithin(total.site_paid_micros, total.site_paid_charges, sums, () => refused(null));
  return { ...sums, site_paid_micros: paid?.charge_micros ?? null, site_paid_charges: paid?.charges ?? null };
}

/**
 * A span of days: its total, its debates, the charges outside any debate by their source (with plain words where the
 * read-out has them) and each vendor's months, where the charges of every ref one vendor bills are added together.
 */
export function buildAiCostPage(answer: AiCostSpanAnswer, days: number, gateOf: (providerRef: string) => string | undefined,
  refused: AiCostRefused = () => undefined): AiCostPageView {
  const outside = new Map<string, { charge_micros: number; charges: number }>();
  for (const line of answer.outside) {
    const known = outside.get(line.spend_source) ?? { charge_micros: 0, charges: 0 };
    known.charge_micros = whole(known.charge_micros + whole(line.charge_micros, "charge_micros"), "charge_micros");
    known.charges = whole(known.charges + whole(line.charges, "charges"), "charges");
    outside.set(line.spend_source, known);
  }
  const vendors = new Map<string, { month: string; vendor: string; charge_micros: number; charges: number }>();
  for (const line of answer.vendors) {
    const vendor = aiCostVendorOf(line.provider_ref, gateOf);
    const key = JSON.stringify([line.month, vendor]);
    const known = vendors.get(key) ?? { month: line.month, vendor, charge_micros: 0, charges: 0 };
    known.charge_micros = whole(known.charge_micros + whole(line.charge_micros, "charge_micros"), "charge_micros");
    known.charges = whole(known.charges + whole(line.charges, "charges"), "charges");
    vendors.set(key, known);
  }
  return Object.freeze({
    days, from: answer.from, to: answer.to,
    total: Object.freeze(spanTotalOf(answer.total, refused)),
    debates: Object.freeze({
      count: whole(answer.debate_count, "debate_count"),
      median_micros: rounded(answer.median_micros, "median_micros"),
      ninetieth_micros: rounded(answer.ninetieth_micros, "ninetieth_micros"),
      dearest: Object.freeze(answer.dearest.map((line) => {
        const paid = sitePaidWithin(line.site_paid_micros, line.site_paid_charges, line, () => refused(line.root_run_id));
        return Object.freeze({
          root_run_id: line.root_run_id, started_at: line.started_at, plan_tier: line.plan_tier, publication_ref: line.publication_ref,
          digs: line.digs, charge_micros: line.charge_micros, charges: line.charges, list_micros: line.list_micros,
          listed_charge_micros: line.listed_charge_micros, listed_charges: line.listed_charges,
          site_paid_micros: paid?.charge_micros ?? null, site_paid_charges: paid?.charges ?? null
        });
      }))
    }),
    outside: Object.freeze([...outside].map(([source, sums]) => Object.freeze({ source,
      name: Object.hasOwn(COST_STEP_NAMES, source) ? COST_STEP_NAMES[source]! : null,
      words: Object.hasOwn(COST_STEP_WORDS, source) ? COST_STEP_WORDS[source]! : null, ...sums }))
      .sort((left, right) => right.charge_micros - left.charge_micros || byText(left.source, right.source))),
    // The latest month first; inside a month the dearest vendor first.
    vendors: Object.freeze([...vendors.values()].map((line) => Object.freeze(line))
      .sort((left, right) => byText(right.month, left.month) || right.charge_micros - left.charge_micros || byText(left.vendor, right.vendor)))
  });
}
