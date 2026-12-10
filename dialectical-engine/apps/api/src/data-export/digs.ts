import type { DebateEntry, DigFacts, DigsOnPublicDebate, DigsWhoseDebateIsGone, Row } from "./types.js";
import type { ExportDecryptors, OwnerViewPort, RawExportRows } from "./snapshot.js";
import { project, row, rows, string, type RawRow } from "./raw-rows.js";

/**
 * A dig is part of the debate it digs, so the export lists it under that debate (a dig of a dig under its dig), never as a
 * debate of its own. A dig that has no debate of the person's to sit under is listed in one of two named groups: the digs on
 * someone else's public debate, by that debate's public reference, and the digs whose debate is gone. Beside each dig sit the
 * records the account keeps of it: its picks, the rewrites and updates it made, and its contribution to a public debate.
 *
 * What is never exported: another person's debate by its own reference (a public debate is named by its public reference
 * only), the AIs' lineage and rounds, internal artifact references, and any record the readers do not return.
 */

/** The five readers whose answers this file arranges, each kept whole as one raw section. */
export const DIG_RAW_SECTIONS = ["dig_model", "dig_picks", "public_debates", "public_tree", "tree_updates"] as const;
type DigRawSection = typeof DIG_RAW_SECTIONS[number];

/**
 * The finite set of each reader's columns that may reach the archive. Left out, though the readers return them: a rewrite's
 * writer and checker lineage, rounds and artifact references (internal model-run records, README C5), and a contribution's
 * `contributor`, the person's own pseudonym, which account.json already holds.
 */
export const DIG_KEEP_COLUMNS = {
  dig_model: {
    dig_levels: ["run_id", "investigation_id", "dig_level"],
    path_rewrites: ["run_id", "parent_run_id", "position_ref", "path_seq", "attempt", "taken_at", "state", "rewrite_id",
      "parent_answer_version", "failure_code", "fate_before", "fate_after", "verdict_outcome", "verdict_scope", "recorded_at", "content"],
    run_pauses: ["run_id", "event_no", "kind", "reason", "resumable_at", "planned_calls", "planned_searches", "recorded_at"],
    web_plans: ["run_id", "path_ref", "status", "searches_to_send", "decided_at", "content"],
  },
  dig_picks: {
    dig_picks: ["run_id", "parent_run_id", "position_ref", "recorded_at", "picks"],
    rewrite_inputs: ["run_id", "work_item_id", "recorded_at", "content"],
  },
  public_debates: {
    public_contributions: ["dig_run_id", "publication_ref", "parent_run_id", "position_ref", "contributed_at", "outcome", "checked_at"],
    free_public_asks: ["run_id", "notice_at", "outcome", "publication_ref", "decided_at"],
    public_reports: ["investigation_id", "report_version", "requested_at"],
  },
  public_tree: {
    public_dig_inputs: ["run_id", "recorded_at", "content"],
    public_answer_updates: ["update_id", "run_id", "answer_seq", "outcome", "recorded_at", "content"],
    public_reports_written: ["publication_ref", "report_version", "requested_at", "outcome"],
  },
  tree_updates: {
    path_updates: ["update_id", "run_id", "parent_run_id", "position_ref", "kind", "climb_step", "cause_kind", "taken_at", "outcome",
      "failure_code", "changed", "fate_before", "fate_after", "recorded_at", "content"],
    main_answer_updates: ["update_id", "run_id", "answer_seq", "trigger_kind", "trigger_id", "outcome", "failure_code", "recorded_at", "content"],
    purpose_lines: ["run_id", "recorded_at", "content"],
  },
} as const;

/** Each pick inside a dig's pick set (0135's `picks`). */
const PICK_COLUMNS = ["pick_no", "kind", "suggestion_id", "place", "author", "content"] as const;

/** The carriers of a dig's sealed records, each opened under the run that sealed it with the key the writer bound it to. */
export type DigExportCarrier = "identity.dig_pick" | "identity.path_rewrite_input" | "identity.path_rewrite" | "identity.web_plan_path"
  | "identity.path_update" | "identity.main_answer_update" | "identity.run_purpose_lines" | "identity.public_dig_input" | "identity.public_answer_update";

type ReaderRows<S extends DigRawSection> = Record<keyof typeof DIG_KEEP_COLUMNS[S], RawRow[]>;

/** One reader's answer, each member checked to be a list. An empty list stands for a fixture from before the reader existed. */
function reader<S extends DigRawSection>(raw: RawExportRows, section: S): ReaderRows<S> {
  const value = raw[section];
  const members = Object.keys(DIG_KEEP_COLUMNS[section]) as (keyof typeof DIG_KEEP_COLUMNS[S])[];
  const source = Array.isArray(value) && value.length === 0 ? null : row(value);
  return Object.fromEntries(members.map((member) => [member, source === null ? [] : rows(source[member as string])])) as ReaderRows<S>;
}

type Status = "READABLE" | "UNRECOVERABLE" | "UNREADABLE";
const WORST: readonly Status[] = ["READABLE", "UNRECOVERABLE", "UNREADABLE"];

/**
 * The sealed records of every run, opened per run in one content lease. A run deleted, removed by a check or without its key
 * is UNRECOVERABLE; a run whose records do not open is UNREADABLE and one content-free line is logged. Either way the records
 * stay listed with a null `content`: one dig that cannot be read never fails the person's whole export.
 */
class Seals {
  private readonly items = new Map<string, { carrier: DigExportCarrier; primaryKey: string; envelope: unknown }[]>();
  private readonly slots = new Map<RawRow, { runId: string; index: number }>();
  private readonly opened = new Map<string, { status: Status; values: readonly unknown[] | null }>();

  add(source: RawRow, runId: string, carrier: DigExportCarrier, primaryKey: string): void {
    if (source.content == null) return;
    const list = this.items.get(runId) ?? [];
    this.items.set(runId, list);
    this.slots.set(source, { runId, index: list.push({ carrier, primaryKey, envelope: source.content }) - 1 });
  }

  async open(tombstoned: ReadonlySet<string>, ownerView: OwnerViewPort, decrypt: ExportDecryptors): Promise<void> {
    for (const [runId, list] of this.items) {
      const readable = !tombstoned.has(runId) && !await ownerView.runRemovedByCheck(runId) && await ownerView.runKeyPresent(runId);
      if (!readable) { this.opened.set(runId, { status: "UNRECOVERABLE", values: null }); continue; }
      try {
        const values = await decrypt.openRunContent(runId, list);
        if (values !== null && values.length !== list.length) throw new Error("DATA_EXPORT_DIG_RECORDS_COUNT");
        this.opened.set(runId, values === null ? { status: "UNRECOVERABLE", values: null } : { status: "READABLE", values });
      } catch {
        console.error(JSON.stringify({ event: "api.data_export.dig_records_unreadable" }));
        this.opened.set(runId, { status: "UNREADABLE", values: null });
      }
    }
  }

  content(source: RawRow): unknown {
    const slot = this.slots.get(source);
    return slot === undefined ? null : this.opened.get(slot.runId)?.values?.[slot.index] ?? null;
  }

  /** The worst status among the runs whose sealed records are listed with one debate; undefined when none hold any. */
  statusOf(sources: readonly RawRow[]): Status | undefined {
    let worst: Status | undefined;
    for (const source of sources) {
      const slot = this.slots.get(source);
      const status = slot === undefined ? undefined : this.opened.get(slot.runId)?.status;
      if (status !== undefined && (worst === undefined || WORST.indexOf(status) > WORST.indexOf(worst))) worst = status;
    }
    return worst;
  }
}

/** Every record kept of one debate or dig, by the reference it is exported under. */
type Bucket = {
  levels: RawRow[]; rewrites: RawRow[]; pauses: RawRow[]; webPlans: RawRow[]; pickSets: RawRow[]; inputs: RawRow[];
  contributions: RawRow[]; freeAsks: RawRow[]; publicInputs: RawRow[]; publicAnswers: RawRow[]; pathUpdates: RawRow[];
  mainAnswers: RawRow[]; purposeLines: RawRow[]; parents: string[]; link: RawRow | null; member: RawRow | null;
};
const emptyBucket = (): Bucket => ({ levels: [], rewrites: [], pauses: [], webPlans: [], pickSets: [], inputs: [], contributions: [],
  freeAsks: [], publicInputs: [], publicAnswers: [], pathUpdates: [], mainAnswers: [], purposeLines: [], parents: [], link: null, member: null });

const without = (source: Row, ...names: string[]): Row => Object.fromEntries(Object.entries(source).filter(([name]) => !names.includes(name)));

export async function arrangeDigs(input: {
  raw: RawExportRows; entries: DebateEntry[]; newestOf: ReadonlyMap<string, string>; ownerView: OwnerViewPort; decrypt: ExportDecryptors;
}): Promise<{ debates: DebateEntry[]; digs_on_public_debates: DigsOnPublicDebate[]; digs_whose_debate_is_gone: DigsWhoseDebateIsGone[];
  records_of_debates_not_listed: Row[]; public_report_requests: Row[]; public_reports_written: Row[] }> {
  const { raw, entries, newestOf } = input;
  const keep = DIG_KEEP_COLUMNS;
  const model = reader(raw, "dig_model"), picks = reader(raw, "dig_picks"), pub = reader(raw, "public_debates");
  const tree = reader(raw, "public_tree"), updates = reader(raw, "tree_updates");
  // A run of the account's is exported as its newest run; any other run (another person's) keeps its own id.
  const ref = (runId: unknown): string => { const id = string(runId); return newestOf.get(id) ?? id; };
  const ownRuns = new Set([...newestOf.keys(), ...newestOf.values()]);
  const own = (runId: string): boolean => ownRuns.has(runId);
  const buckets = new Map<string, Bucket>();
  const bucket = (runId: unknown): Bucket => { const key = ref(runId); const found = buckets.get(key) ?? emptyBucket(); buckets.set(key, found); return found; };
  const seals = new Seals();

  // Where each dig was dug from, by the account's own records, the link first. Its places and mode come from the same records.
  for (const link of rows(raw.dig_links)) {
    const found = bucket(link.child_run_id);
    found.link ??= link;
    found.parents.push(ref(link.parent_run_id));
  }
  for (const investigation of rows(raw.investigations)) {
    for (const member of rows(row(investigation).members)) {
      if (member.parent_run_id == null) continue;
      const found = bucket(member.run_id);
      found.member ??= member;
      found.parents.push(ref(member.parent_run_id));
    }
  }
  for (const level of model.dig_levels) bucket(level.run_id).levels.push(project(level, keep.dig_model.dig_levels) as RawRow);
  for (const source of model.path_rewrites) {
    const runId = string(source.run_id);
    seals.add(source, runId, "identity.path_rewrite", string(source.rewrite_id ?? ""));
    const found = bucket(runId);
    found.rewrites.push(source);
    if (source.parent_run_id != null) found.parents.push(ref(source.parent_run_id));
  }
  for (const source of model.run_pauses) bucket(source.run_id).pauses.push(source);
  for (const source of model.web_plans) {
    seals.add(source, string(source.run_id), "identity.web_plan_path", string(source.path_ref));
    bucket(source.run_id).webPlans.push(source);
  }
  for (const set of picks.dig_picks) {
    const runId = string(set.run_id);
    for (const pick of rows(set.picks)) seals.add(pick, runId, "identity.dig_pick", String(pick.pick_no));
    const found = bucket(runId);
    found.pickSets.push(set);
    if (set.parent_run_id != null) found.parents.push(ref(set.parent_run_id));
  }
  for (const source of picks.rewrite_inputs) {
    seals.add(source, string(source.run_id), "identity.path_rewrite_input", string(source.run_id).toLowerCase());
    bucket(source.run_id).inputs.push(source);
  }
  for (const source of pub.public_contributions) {
    const found = bucket(source.dig_run_id);
    found.contributions.push(source);
    found.parents.push(ref(source.parent_run_id));
  }
  for (const source of pub.free_public_asks) bucket(source.run_id).freeAsks.push(source);
  for (const source of tree.public_dig_inputs) {
    seals.add(source, string(source.run_id), "identity.public_dig_input", string(source.run_id).toLowerCase());
    bucket(source.run_id).publicInputs.push(source);
  }
  for (const source of tree.public_answer_updates) {
    seals.add(source, string(source.run_id), "identity.public_answer_update", string(source.update_id));
    bucket(source.run_id).publicAnswers.push(source);
  }
  for (const source of updates.path_updates) {
    seals.add(source, string(source.run_id), "identity.path_update", string(source.update_id));
    bucket(source.run_id).pathUpdates.push(source);
  }
  for (const source of updates.main_answer_updates) {
    seals.add(source, string(source.run_id), "identity.main_answer_update", string(source.update_id));
    bucket(source.run_id).mainAnswers.push(source);
  }
  for (const source of updates.purpose_lines) {
    seals.add(source, string(source.run_id), "identity.run_purpose_lines", string(source.run_id));
    bucket(source.run_id).purposeLines.push(source);
  }
  await seals.open(new Set(rows(raw.erasure_tombstones).map((item) => string(item.run_id))), input.ownerView, input.decrypt);

  // Which dig a main-answer version came from: the dig whose own rewrite or update started it.
  const madeBy = new Map<string, string>();
  for (const source of model.path_rewrites) if (source.rewrite_id != null) madeBy.set(string(source.rewrite_id), ref(source.run_id));
  for (const source of updates.path_updates) madeBy.set(string(source.update_id), ref(source.run_id));

  const sealed = (source: RawRow, columns: readonly string[], ...drop: string[]): Row =>
    ({ ...without(project(source, columns), "content", ...drop), content: seals.content(source) });
  const isDig = (found: Bucket): boolean => found.parents.length > 0 || found.levels.some((level) => typeof level.dig_level === "number" && level.dig_level > 0);
  const parentOf = (reference: string, found: Bucket): string | null => found.parents.find((parent) => parent !== reference) ?? null;

  function digFacts(reference: string, found: Bucket): DigFacts {
    const parent = parentOf(reference, found);
    const contribution = found.contributions[0] ?? null;
    const set = found.pickSets[0] ?? null;
    const placed = found.link ?? found.member;
    return {
      dug_from_reference: parent !== null && (own(parent) || contribution === null) ? parent : null,
      public_debate_reference: contribution === null ? null : string(contribution.publication_ref),
      level: found.levels[0]?.dig_level ?? null,
      places: placed?.places ?? null, mode: placed?.mode ?? null,
      dug_at: found.link?.created_at ?? found.member?.joined_at ?? null,
      picked_on_path: set?.position_ref ?? null, picked_at: set?.recorded_at ?? null,
      picks: found.pickSets.flatMap((pickSet) => rows(pickSet.picks).map((pick) => sealed(pick, PICK_COLUMNS))),
      material_given: found.inputs.map((source) => sealed(source, keep.dig_picks.rewrite_inputs, "run_id")),
      path_rewrites: found.rewrites.map((source) => sealed(source, keep.dig_model.path_rewrites, "run_id", "parent_run_id", "rewrite_id")),
      path_updates: found.pathUpdates.map((source) => {
        const on = source.parent_run_id == null ? null : ref(source.parent_run_id);
        return { ...sealed(source, keep.tree_updates.path_updates, "update_id", "run_id", "parent_run_id"), on_debate_reference: on !== null && own(on) ? on : null };
      }),
      public_contribution: contribution === null ? null : {
        public_debate_reference: string(contribution.publication_ref), position_ref: contribution.position_ref,
        contributed_at: contribution.contributed_at, outcome: contribution.outcome, checked_at: contribution.checked_at },
      public_material_given: found.publicInputs.map((source) => sealed(source, keep.public_tree.public_dig_inputs, "run_id")),
      public_answer_updates: found.publicAnswers.map((source) => sealed(source, keep.public_tree.public_answer_updates, "update_id", "run_id")),
    };
  }

  /** The records listed on the debate's own entry; each key only when it has rows, so a debate without any reads as before. */
  function records(reference: string): Record<string, unknown> {
    const found = buckets.get(reference);
    if (found === undefined) return {};
    const listed: Record<string, unknown> = {};
    if (isDig(found)) listed.dig = digFacts(reference, found);
    const lists: [string, Row[]][] = [
      ["main_answer_updates", found.mainAnswers.map((source) => {
        const trigger = source.trigger_id == null ? undefined : madeBy.get(string(source.trigger_id));
        return { ...sealed(source, keep.tree_updates.main_answer_updates, "update_id", "run_id", "trigger_id"), made_by_dig_reference: trigger ?? null };
      })],
      ["purpose_lines", found.purposeLines.map((source) => sealed(source, keep.tree_updates.purpose_lines, "run_id"))],
      ["pauses", found.pauses.map((source) => without(project(source, keep.dig_model.run_pauses), "run_id"))],
      ["web_plans", found.webPlans.map((source) => sealed(source, keep.dig_model.web_plans, "run_id"))],
      ["free_plan_publication", found.freeAsks.map((source) => {
        const { notice_at, outcome, publication_ref, decided_at } = project(source, keep.public_debates.free_public_asks);
        return { notice_at, outcome, public_debate_reference: publication_ref ?? null, decided_at };
      })],
    ];
    for (const [name, list] of lists) if (list.length > 0) listed[name] = list;
    const status = seals.statusOf([...found.rewrites, ...found.webPlans, ...found.pickSets.flatMap((set) => rows(set.picks)), ...found.inputs,
      ...found.publicInputs, ...found.publicAnswers, ...found.pathUpdates, ...found.mainAnswers, ...found.purposeLines]);
    if (status !== undefined) listed.records_content_status = status;
    return listed;
  }

  // Each dig goes under its debate when that debate is listed and not deleted; a loop in the records leaves it at the top.
  const byReference = new Map(entries.map((entry) => [entry.reference, entry]));
  const alive = (reference: string): boolean => byReference.get(reference)?.deleted_at === null;
  const children = new Map<string, string[]>();
  const onPublic = new Map<string, string[]>();
  const gone = new Map<string, string[]>();
  const top: string[] = [];
  const leadsBackTo = (start: string, target: string): boolean => {
    const seen = new Set<string>();
    for (let at: string | null = start; at !== null && !seen.has(at); at = placedUnder.get(at) ?? null) {
      if (at === target) return true;
      seen.add(at);
    }
    return false;
  };
  const placedUnder = new Map<string, string>();
  for (const entry of entries) {
    const found = buckets.get(entry.reference);
    const parent = found === undefined || !isDig(found) ? null : parentOf(entry.reference, found);
    if (parent === null) { top.push(entry.reference); continue; }
    const contribution = found!.contributions[0];
    if (alive(parent)) {
      if (leadsBackTo(parent, entry.reference)) { top.push(entry.reference); continue; }
      placedUnder.set(entry.reference, parent);
      children.set(parent, [...children.get(parent) ?? [], entry.reference]);
    } else if (byReference.has(parent) || contribution === undefined) {
      // Its debate is listed as deleted, or no debate of the account has that reference any more.
      gone.set(parent, [...gone.get(parent) ?? [], entry.reference]);
    } else {
      const publicReference = string(contribution.publication_ref);
      onPublic.set(publicReference, [...onPublic.get(publicReference) ?? [], entry.reference]);
    }
  }
  const render = (reference: string): DebateEntry => {
    const digs = children.get(reference) ?? [];
    return { ...byReference.get(reference)!, ...records(reference), ...(digs.length > 0 ? { digs: digs.map(render) } : {}) };
  };

  return {
    debates: top.map(render),
    digs_on_public_debates: [...onPublic].map(([publicReference, digs]) => ({ public_debate_reference: publicReference, digs: digs.map(render) })),
    digs_whose_debate_is_gone: [...gone].map(([reference, digs]) => {
      const deletedAt = byReference.get(reference)?.deleted_at ?? null;
      return { debate_reference: reference, debate_status: deletedAt === null ? "NOT_FOUND" as const : "DELETED" as const, deleted_at: deletedAt, digs: digs.map(render) };
    }),
    // Records whose debate is not among the listed ones, kept so nothing the readers return is left out.
    records_of_debates_not_listed: [...buckets.keys()].filter((reference) => !byReference.has(reference))
      .map((reference) => ({ debate_reference: reference, ...records(reference) }))
      .filter((listed) => Object.keys(listed).length > 1),
    public_report_requests: pub.public_reports.map((source) => project(source, keep.public_debates.public_reports)),
    public_reports_written: tree.public_reports_written.map((source) => {
      const { publication_ref, report_version, requested_at, outcome } = project(source, keep.public_tree.public_reports_written);
      return { public_debate_reference: publication_ref, report_version, requested_at, outcome };
    }),
  };
}
