import { PathSettlesSchema, settledItemsOf } from "@debateai/contract";
import { withoutUnshownMark } from "@debateai/serve";
import type { DebateEntry, DigFacts, DigsOnPublicDebate, DigsWhoseDebateIsGone, Row } from "./types.js";
import type { ExportDecryptors, OwnerViewPort, RawExportRows } from "./snapshot.js";
import { DataExportBuildError, project, row, rows, string, type RawRow } from "./raw-rows.js";

/**
 * A dig is part of the debate it digs, so the export lists it under that debate (a dig of a dig under its dig), never as a
 * debate of its own. A dig that has no debate of the person's to sit under is listed in one of two named groups: the digs on
 * someone else's public debate, by that debate's public reference, and the digs whose debate is gone. Beside each dig sit the
 * records the account keeps of it: its picks, the rewrites and updates it made, and its contribution to a public debate.
 *
 * What is never exported: another person's debate by its own reference (a public debate is named by its public reference
 * only), the AIs' lineage and rounds, internal artifact references, a visitor's version of the person's answer that the public page
 * does not show (refused by its check, or still waiting), and any record the readers do not return.
 */

/** The readers whose answers this file arranges, each kept whole as one raw section. */
export const DIG_RAW_SECTIONS = ["dig_model", "dig_picks", "public_debates", "public_tree", "tree_updates", "held_copies", "held_copy_ends", "linked_cards", "cleaned_versions"] as const;
type DigRawSection = typeof DIG_RAW_SECTIONS[number];

/**
 * The finite set of each reader's columns that may reach the archive. Left out, though the readers return them: a rewrite's
 * writer and checker lineage, rounds and artifact references (internal records of which AI ran and how, which the README
 * lists among the excluded model-run records), and a contribution's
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
    public_contributions: ["dig_run_id", "publication_ref", "root_run_id", "parent_run_id", "position_ref", "contributed_at", "outcome", "checked_at"],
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
  // A person's private copies of public debates (0256's held_copy.read_data_export): the copy and its digs as codes and times, and what
  // each dig wrote on the copy, under its own key. The material its AIs read is the public page's text, which the reader leaves out.
  held_copies: {
    copies: ["copy_id", "publication_ref", "made_at", "rests_on_at", "version", "deleted_at", "digs"],
    line_updates: ["update_id", "run_id", "copy_id", "position_ref", "outcome", "recorded_at", "content"],
    answers: ["update_id", "run_id", "copy_id", "answer_seq", "outcome", "recorded_at", "content"],
    inputs: ["run_id", "copy_id", "recorded_at", "content"],
  },
  // How each round of a copy's dig ended and the owner's re-opens, and the digs kept as strays of their page (0262's
  // held_copy.read_data_export_way_out): codes and times. A reservation is not there: it holds nothing of the person's but a place, and
  // within moments of its Start it is a dig of a copy or a stray, which are.
  held_copy_ends: {
    ends: ["run_id", "round", "outcome", "failure_code", "recorded_at"],
    reopens: ["run_id", "round", "reopened_at"],
    strays: ["run_id", "publication_ref", "reason", "recorded_at"],
  },
  // The second to fourth card of a dig made of several cards of a public debate (0297's identity.read_data_export_linked_cards): the
  // contribution itself names the first.
  linked_cards: {
    also_cards: ["dig_run_id", "card_no", "position_ref"],
  },
  // A version of a debate without the details its publication check refused, and what the person answered to it (0301's
  // cleaned_version.read_data_export): codes and times, and each text under the debate's own key.
  cleaned_versions: {
    proposals: ["proposal_id", "run_id", "round", "opened_at", "state", "state_since", "outcome", "refused", "publication_ref", "content"],
    answers: ["answer_id", "proposal_id", "run_id", "answered_at", "kind", "words_result", "words_refused", "words_checked_at", "content"],
  },
} as const;
/** Each dig of a private copy inside the copy's row (0256's `digs`). */
const HELD_DIG_COLUMNS = ["run_id", "dig_order", "dig_level", "parent_kind", "position_ref", "holds_private_text", "joined_at"] as const;

/** Each pick inside a dig's pick set (0135's `picks`). */
const PICK_COLUMNS = ["pick_no", "kind", "suggestion_id", "place", "author", "content"] as const;

/** The carriers of a dig's sealed records, each opened under the run that sealed it with the key the writer bound it to. */
export type DigExportCarrier = "identity.dig_pick" | "identity.path_rewrite_input" | "identity.path_rewrite" | "identity.web_plan_path"
  | "identity.path_update" | "identity.main_answer_update" | "identity.run_purpose_lines" | "identity.public_dig_input" | "identity.public_answer_update"
  | "held_copy.line_update" | "held_copy.answer" | "held_copy.input" | "cleaned_version.proposal" | "cleaned_version.answer";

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
 * The sealed records of every run, opened per run in one content lease, record by record. A run deleted, removed by a check or
 * without its key: its records are UNRECOVERABLE. A record that does not authenticate under its run's key: UNREADABLE, with one
 * content-free log line, while the run's other records still open. Either way the record stays listed with a null `content`.
 * Any other fault (the database, the key store) fails the export, as the web sources' opener does: it is marked FAILED, and the
 * person can ask for a new one (a failed export does not count against the daily limit).
 */
class Seals {
  private readonly items = new Map<string, { carrier: DigExportCarrier; primaryKey: string; envelope: unknown }[]>();
  private readonly slots = new Map<RawRow, { runId: string; index: number }>();
  private readonly opened = new Map<string, readonly Readonly<{ status: Status; value: unknown }>[] | Status>();

  add(source: RawRow, runId: string, carrier: DigExportCarrier, primaryKey: string): void {
    if (source.content == null) return;
    const list = this.items.get(runId) ?? [];
    this.items.set(runId, list);
    this.slots.set(source, { runId, index: list.push({ carrier, primaryKey, envelope: source.content }) - 1 });
  }

  async open(tombstoned: ReadonlySet<string>, ownerView: OwnerViewPort, decrypt: ExportDecryptors): Promise<void> {
    for (const [runId, list] of this.items) {
      const readable = !tombstoned.has(runId) && !await ownerView.runRemovedByCheck(runId) && await ownerView.runKeyPresent(runId);
      if (!readable) { this.opened.set(runId, "UNRECOVERABLE"); continue; }
      if (decrypt.openRunRecords === undefined) throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED");
      const results = await decrypt.openRunRecords(runId, list);
      if (results === null) { this.opened.set(runId, "UNRECOVERABLE"); continue; }
      if (results.length !== list.length) throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED");
      this.opened.set(runId, results.map((result) => {
        if (result.opened) return { status: "READABLE" as const, value: result.value };
        console.error(JSON.stringify({ event: "api.data_export.dig_record_unreadable" }));
        return { status: "UNREADABLE" as const, value: null };
      }));
    }
  }

  private state(source: RawRow): Readonly<{ status: Status; value: unknown }> | undefined {
    const slot = this.slots.get(source);
    if (slot === undefined) return undefined;
    const opened = this.opened.get(slot.runId);
    return opened === undefined ? undefined : typeof opened === "string" ? { status: opened, value: null } : opened[slot.index];
  }

  content(source: RawRow): unknown {
    return withoutUnshownMark(this.state(source)?.value ?? null);
  }

  /** The worst status among the sealed records listed with one debate; undefined when it lists none. */
  statusOf(sources: readonly RawRow[]): Status | undefined {
    let worst: Status | undefined;
    for (const source of sources) {
      const status = this.state(source)?.status;
      if (status !== undefined && (worst === undefined || WORST.indexOf(status) > WORST.indexOf(worst))) worst = status;
    }
    return worst;
  }
}

/**
 * An opened record as the person gets it. What a path rewritten in items settles (`settles`) stands as the pages show it, the items' texts
 * (`settled_items`), never with the points an item rests on or the AIs' own list of what was not taken.
 */
function contentShown(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("settles" in value)) return value;
  const { settles, ...rest } = value;
  const read = PathSettlesSchema.safeParse(settles);
  return read.success ? { ...rest, settled_items: settledItemsOf(read.data) } : rest;
}

/** Every record kept of one debate or dig, by the reference it is exported under. */
type Bucket = {
  levels: RawRow[]; rewrites: RawRow[]; pauses: RawRow[]; webPlans: RawRow[]; pickSets: RawRow[]; inputs: RawRow[];
  contributions: RawRow[]; alsoCards: RawRow[]; freeAsks: RawRow[]; publicInputs: RawRow[]; publicAnswers: RawRow[]; pathUpdates: RawRow[];
  mainAnswers: RawRow[]; purposeLines: RawRow[];
  /** A dig kept on a private copy (0256): the copy, the dig's place on it, its rows, the copy's versions it wrote, its own paths. */
  heldCopy: RawRow | null; heldDig: RawRow | null; heldRows: RawRow[]; heldAnswers: RawRow[]; heldInputs: RawRow[];
  /** 0262: how each round of the dig's work on its copy ended, its owner's re-opens; or the dig kept as a stray of its page. */
  heldEnds: RawRow[]; heldReopens: RawRow[]; stray: RawRow | null;
  /** 0301: the cleaned versions made of the debate, and the person's answers to them. */
  cleaned: RawRow[]; cleanedAnswers: RawRow[];
  /** The person's own debates (or digs) the records say it was dug from, newest run each. */
  parents: string[];
  /** A record says it was dug from a run that is not the person's own: named nowhere in the export. */
  foreignParent: boolean;
  link: RawRow | null; member: RawRow | null;
};
const emptyBucket = (): Bucket => ({ levels: [], rewrites: [], pauses: [], webPlans: [], pickSets: [], inputs: [], contributions: [], alsoCards: [],
  freeAsks: [], publicInputs: [], publicAnswers: [], pathUpdates: [], mainAnswers: [], purposeLines: [], heldCopy: null, heldDig: null, heldRows: [],
  heldAnswers: [], heldInputs: [], heldEnds: [], heldReopens: [], stray: null, cleaned: [], cleanedAnswers: [], parents: [], foreignParent: false, link: null, member: null });

const without = (source: Row, ...names: string[]): Row => Object.fromEntries(Object.entries(source).filter(([name]) => !names.includes(name)));

export async function arrangeDigs(input: {
  raw: RawExportRows; ownerRef: string; entries: DebateEntry[]; newestOf: ReadonlyMap<string, string>; ownerView: OwnerViewPort; decrypt: ExportDecryptors;
}): Promise<{ debates: DebateEntry[]; digs_on_public_debates: DigsOnPublicDebate[]; digs_whose_debate_is_gone: DigsWhoseDebateIsGone[];
  digs_on_debates_not_yours: DebateEntry[]; records_of_debates_not_listed: Row[]; public_report_requests: Row[]; public_reports_written: Row[] }> {
  const { raw, entries, newestOf } = input;
  const keep = DIG_KEEP_COLUMNS;
  const model = reader(raw, "dig_model"), picks = reader(raw, "dig_picks"), pub = reader(raw, "public_debates");
  const tree = reader(raw, "public_tree"), updates = reader(raw, "tree_updates"), held = reader(raw, "held_copies"), heldWayOut = reader(raw, "held_copy_ends");
  const linked = reader(raw, "linked_cards");
  const cleanedVersions = reader(raw, "cleaned_versions");
  // A run of the account's is exported as its newest run; any other run (another person's) keeps its own id.
  const ref = (runId: unknown): string => { const id = string(runId); return newestOf.get(id) ?? id; };
  const ownRuns = new Set([...newestOf.keys(), ...newestOf.values()]);
  const own = (runId: string): boolean => ownRuns.has(runId);
  const buckets = new Map<string, Bucket>();
  const bucket = (runId: unknown): Bucket => { const key = ref(runId); const found = buckets.get(key) ?? emptyBucket(); buckets.set(key, found); return found; };
  const addParent = (found: Bucket, runId: unknown): void => {
    const parent = ref(runId);
    if (own(parent)) found.parents.push(parent); else found.foreignParent = true;
  };
  const seals = new Seals();

  // Where each dig was dug from, by the account's own records, the link first. Its places and mode come from the same records.
  for (const link of rows(raw.dig_links)) {
    const found = bucket(link.child_run_id);
    found.link ??= link;
    addParent(found, link.parent_run_id);
  }
  for (const investigation of rows(raw.investigations)) {
    for (const member of rows(row(investigation).members)) {
      // Only the person's own runs: an investigation may hold another person's run, which the export never names.
      if (member.parent_run_id == null || !own(ref(member.run_id))) continue;
      const found = bucket(member.run_id);
      found.member ??= member;
      addParent(found, member.parent_run_id);
    }
  }
  for (const level of model.dig_levels) bucket(level.run_id).levels.push(project(level, keep.dig_model.dig_levels) as RawRow);
  for (const source of model.path_rewrites) {
    const runId = string(source.run_id);
    seals.add(source, runId, "identity.path_rewrite", string(source.rewrite_id ?? ""));
    const found = bucket(runId);
    found.rewrites.push(source);
    if (source.parent_run_id != null) addParent(found, source.parent_run_id);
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
    if (set.parent_run_id != null) addParent(found, set.parent_run_id);
  }
  for (const source of picks.rewrite_inputs) {
    seals.add(source, string(source.run_id), "identity.path_rewrite_input", string(source.run_id).toLowerCase());
    bucket(source.run_id).inputs.push(source);
  }
  for (const source of pub.public_contributions) {
    const found = bucket(source.dig_run_id);
    found.contributions.push(source);
    addParent(found, source.parent_run_id);
  }
  for (const source of linked.also_cards) bucket(source.dig_run_id).alsoCards.push(source);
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
  // Which dig of the person's a main-answer version came from: the dig whose own rewrite or update started it.
  const madeBy = new Map<string, string>();
  for (const source of model.path_rewrites) if (source.rewrite_id != null) madeBy.set(string(source.rewrite_id), ref(source.run_id));
  for (const source of updates.path_updates) madeBy.set(string(source.update_id), ref(source.run_id));
  // A version left out is never opened. Where it cannot be told which may stay, only those the person's own private digs started do
  // (0164's PATH_ADDED names the dig itself): their own public dig's may hold a visitor's text the page refused, which only that read can tell.
  const publicDigs = new Set(pub.public_contributions.map((source) => ref(source.dig_run_id)));
  const exportable = new Map<string, ReadonlySet<string> | null>();
  for (const runId of new Set(updates.main_answer_updates.map((source) => string(source.run_id)))) {
    exportable.set(runId, await input.ownerView.readExportableVersions(input.ownerRef, runId).catch(() => {
      console.error(JSON.stringify({ event: "api.data_export.versions_unread" }));
      return null;
    }));
  }
  const mayHold = (source: RawRow): boolean => {
    const told = exportable.get(string(source.run_id)) ?? null;
    if (told !== null) return told.has(string(source.update_id));
    const dig = source.trigger_id == null ? null : madeBy.get(string(source.trigger_id)) ?? ref(source.trigger_id);
    return dig !== null && own(dig) && !publicDigs.has(dig);
  };
  for (const source of updates.main_answer_updates) {
    if (!mayHold(source)) continue;
    seals.add(source, string(source.run_id), "identity.main_answer_update", string(source.update_id));
    bucket(source.run_id).mainAnswers.push(source);
  }
  for (const source of updates.purpose_lines) {
    seals.add(source, string(source.run_id), "identity.run_purpose_lines", string(source.run_id));
    bucket(source.run_id).purposeLines.push(source);
  }
  // A dig kept on a private copy: the copy and the dig's place on it; what it wrote on the copy, each row opened under its own key.
  for (const copy of held.copies) {
    for (const dig of rows(copy.digs)) {
      const found = bucket(dig.run_id);
      found.heldCopy = copy;
      found.heldDig = dig;
    }
  }
  for (const source of held.line_updates) {
    seals.add(source, string(source.run_id), "held_copy.line_update", string(source.update_id));
    bucket(source.run_id).heldRows.push(source);
  }
  for (const source of held.answers) {
    seals.add(source, string(source.run_id), "held_copy.answer", string(source.update_id));
    bucket(source.run_id).heldAnswers.push(source);
  }
  for (const source of held.inputs) {
    seals.add(source, string(source.run_id), "held_copy.input", string(source.run_id).toLowerCase());
    bucket(source.run_id).heldInputs.push(source);
  }
  for (const source of heldWayOut.ends) bucket(source.run_id).heldEnds.push(source);
  for (const source of heldWayOut.reopens) bucket(source.run_id).heldReopens.push(source);
  for (const source of heldWayOut.strays) bucket(source.run_id).stray ??= source;
  for (const source of cleanedVersions.proposals) {
    seals.add(source, string(source.run_id), "cleaned_version.proposal", string(source.proposal_id));
    bucket(source.run_id).cleaned.push(source);
  }
  for (const source of cleanedVersions.answers) {
    seals.add(source, string(source.run_id), "cleaned_version.answer", string(source.answer_id));
    bucket(source.run_id).cleanedAnswers.push(source);
  }
  await seals.open(new Set(rows(raw.erasure_tombstones).map((item) => string(item.run_id))), input.ownerView, input.decrypt);

  const sealed = (source: RawRow, columns: readonly string[], ...drop: string[]): Row =>
    ({ ...without(project(source, columns), "content", ...drop), content: contentShown(seals.content(source)) });
  const isDig = (found: Bucket): boolean => found.parents.length > 0 || found.foreignParent || found.contributions.length > 0 || found.heldDig !== null
    || found.stray !== null
    || found.levels.some((level) => typeof level.dig_level === "number" && level.dig_level > 0);
  const parentOf = (reference: string, found: Bucket): string | null => found.parents.find((parent) => parent !== reference) ?? null;

  function digFacts(reference: string, found: Bucket): DigFacts {
    const parent = parentOf(reference, found);
    const contribution = found.contributions[0] ?? null;
    const set = found.pickSets[0] ?? null;
    const placed = found.link ?? found.member;
    return {
      // Only ever one of the person's own runs (addParent keeps no other).
      dug_from_reference: parent,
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
        contributed_at: contribution.contributed_at, outcome: contribution.outcome, checked_at: contribution.checked_at,
        // Every card of a dig made of several, the one that names its path first; absent for a dig on one.
        ...(found.alsoCards.length === 0 ? {} : { card_position_refs: [contribution.position_ref, ...found.alsoCards.map((source) => source.position_ref)] }) },
      public_material_given: found.publicInputs.map((source) => sealed(source, keep.public_tree.public_dig_inputs, "run_id")),
      public_answer_updates: found.publicAnswers.map((source) => sealed(source, keep.public_tree.public_answer_updates, "update_id", "run_id")),
      ...(found.heldCopy === null || found.heldDig === null ? {} : { private_copy: heldFacts(found.heldCopy, found.heldDig, found) }),
      ...(found.stray === null ? {} : { private_copy_stray: { public_debate_reference: string(found.stray.publication_ref),
        ...without(project(found.stray, keep.held_copy_ends.strays), "run_id", "publication_ref") } }),
    };
  }

  /** A dig kept on a private copy: the public debate it is a copy of (by its public reference), the dig's place, what it wrote there. */
  function heldFacts(copy: RawRow, dig: RawRow, found: Bucket): Row {
    const { publication_ref, made_at, rests_on_at, deleted_at } = project(copy, keep.held_copies.copies);
    return { public_debate_reference: publication_ref, copy_made_at: made_at, copy_as_of: rests_on_at, copy_deleted_at: deleted_at ?? null,
      ...without(project(dig, HELD_DIG_COLUMNS), "run_id"),
      rows: found.heldRows.map((source) => sealed(source, keep.held_copies.line_updates, "update_id", "run_id", "copy_id")),
      main_answer_versions: found.heldAnswers.map((source) => sealed(source, keep.held_copies.answers, "update_id", "run_id", "copy_id")),
      material_given: found.heldInputs.map((source) => sealed(source, keep.held_copies.inputs, "run_id", "copy_id")),
      ends: found.heldEnds.map((source) => without(project(source, keep.held_copy_ends.ends), "run_id")),
      reopens: found.heldReopens.map((source) => without(project(source, keep.held_copy_ends.reopens), "run_id")) };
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
      ["cleaned_versions", found.cleaned.map((source) => {
        const { publication_ref, ...version } = sealed(source, keep.cleaned_versions.proposals, "proposal_id", "run_id");
        return { ...version, public_debate_reference: publication_ref ?? null,
          your_answers: found.cleanedAnswers.filter((answer) => answer.proposal_id === source.proposal_id)
            .map((answer) => sealed(answer, keep.cleaned_versions.answers, "answer_id", "proposal_id", "run_id")) };
      })],
    ];
    for (const [name, list] of lists) if (list.length > 0) listed[name] = list;
    const status = seals.statusOf([...found.rewrites, ...found.webPlans, ...found.pickSets.flatMap((set) => rows(set.picks)), ...found.inputs,
      ...found.publicInputs, ...found.publicAnswers, ...found.pathUpdates, ...found.mainAnswers, ...found.purposeLines, ...found.heldRows,
      ...found.heldAnswers, ...found.heldInputs, ...found.cleaned, ...found.cleanedAnswers]);
    if (status !== undefined) listed.records_content_status = status;
    return listed;
  }

  // Where each dig goes: under its own debate (the person's run it was dug from, or the person's public debate its contribution
  // is on) when that is listed and not deleted; among the digs whose debate is gone when that debate is listed as deleted; else,
  // when a contribution names the public debate it was made on, under that public debate; else, when the records only name a
  // debate that is not the person's, among the digs on a debate that is not theirs, with no reference. A loop in the records,
  // or a debate no record calls a dig, stays at the top.
  const byReference = new Map(entries.map((entry) => [entry.reference, entry]));
  const alive = (reference: string): boolean => byReference.get(reference)?.deleted_at === null;
  const children = new Map<string, string[]>();
  const onPublic = new Map<string, string[]>();
  const gone = new Map<string, string[]>();
  const notYours: string[] = [];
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
    if (found === undefined || !isDig(found)) { top.push(entry.reference); continue; }
    const contribution = found.contributions[0];
    // A dig on the person's own public debate is theirs too: when no record names its parent, the debate its contribution is on.
    const root = contribution === undefined ? null : ref(contribution.root_run_id);
    const parent = parentOf(entry.reference, found) ?? (root !== null && root !== entry.reference && own(root) ? root : null);
    if (parent !== null && alive(parent) && !leadsBackTo(parent, entry.reference)) {
      placedUnder.set(entry.reference, parent);
      children.set(parent, [...children.get(parent) ?? [], entry.reference]);
    } else if (parent !== null && byReference.get(parent)?.deleted_at != null) {
      gone.set(parent, [...gone.get(parent) ?? [], entry.reference]);
    } else if ((contribution !== undefined || found.heldCopy !== null || found.stray !== null) && parent === null) {
      // Only a dig with no debate of the person's behind it goes under someone else's public debate: the one its contribution is on, the
      // one its private copy is a copy of, or the one it was kept as a stray of.
      const publicReference = string(contribution?.publication_ref ?? found.heldCopy?.publication_ref ?? found.stray!.publication_ref);
      onPublic.set(publicReference, [...onPublic.get(publicReference) ?? [], entry.reference]);
    } else if (parent === null && found.foreignParent) {
      notYours.push(entry.reference);
    } else {
      top.push(entry.reference);
    }
  }
  const render = (reference: string): DebateEntry => {
    const digs = children.get(reference) ?? [];
    return { ...byReference.get(reference)!, ...records(reference), ...(digs.length > 0 ? { digs: digs.map(render) } : {}) };
  };

  return {
    debates: top.map(render),
    digs_on_public_debates: [...onPublic].map(([publicReference, digs]) => ({ public_debate_reference: publicReference, digs: digs.map(render) })),
    digs_whose_debate_is_gone: [...gone].map(([reference, digs]) => ({
      debate_reference: reference, deleted_at: byReference.get(reference)!.deleted_at!, digs: digs.map(render) })),
    digs_on_debates_not_yours: notYours.map(render),
    // Records whose debate is not among the listed ones, kept so nothing the readers return is left out. Every bucket comes from
    // a record the readers select by the person's own account, a dig link, or an investigation member that is a run of theirs,
    // so each reference here is the person's own even when that run is not among the listed debates.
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
