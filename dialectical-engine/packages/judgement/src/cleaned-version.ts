import type { PromptPacket } from "@debateai/providers";
import {
  CLEAN_KINDS, comparedText, detailHitsOf, detailProblem, detailsAcrossTexts, editedTextOf, joinedDetails, sameDetail, type CleanDetail, type CleanDetailReason, type CleanEdit,
  type CleanKind, type CleanPage, type CleanSource, type CleanText
} from "./cleaned-version-guards.js";
import {
  framedCleanCheck, framedCleanProposal, readCleanCheck, readCleanProposal, type CleanCheckInput, type CleanCheckReply, type CleanProposalReply, type CleanProposeInput,
  type CleanReading, type RefusedFor
} from "./cleaned-version-prompt.js";
import { withWordsKept, wordsOf } from "./cleaned-version-words.js";

/**
 * THE CLEANED VERSION OF A REFUSED DEBATE, from the first question to an AI to the version a person is shown.
 *
 * `nextCleanStep` is one pure function of the page, what the publication check refused, and the answers received so far: it says which calls
 * to make next, or gives the finished version. A caller keeps each answer it receives and asks the function again, so work that waited for an
 * AI goes on from the answers it has and buys none twice.
 *
 *  1. PROPOSE. One call for each refused block, one after another, so that each knows the stand-ins the ones before it chose.
 *  2. Code looks for every detail found in every text and source of the page. The same text gets the same replacement; a source that holds
 *     a detail goes whole; the other places, and those whose replacement a guard refused, go together in one more proposing call.
 *  3. CHECK. Small calls read the refused blocks as they now stand, one kind of text each where the count allows, and every other text that
 *     changed, together. A refused block is read whole, because the first check named the block and never the sentence.
 *  4. What is still refused gets one more proposing call and one more check, when the count has room for both.
 *
 * A place code or the check still refuses stays OPEN: no AI could clean it, and the person may write their own words there.
 */

/** The most calls one refused debate takes. A call sent again because an AI did not answer is the same call. */
export const CLEAN_CALLS = Object.freeze({ most: 8, proposing: 3, checking: 4, secondRound: 2, blockChars: 12_000 });
/** The most of the texts that may go that may be taken out whole, before the page is no longer that debate. */
const TAKEN_OUT_SHARE_MAX = 1 / 3;

/** What the publication check refused: a kind of text, and what for. Its answer names the kind, so every block of the kind is read. */
export type CleanRefusal = Readonly<{ kind: CleanKind; refusedFor: readonly RefusedFor[] }>;
export type CleanInput = Readonly<{ page: CleanPage; question: string; refused: readonly CleanRefusal[] }>;

export type CleanCall = Readonly<{ key: string; task: "PROPOSE"; input: CleanProposeInput }> | Readonly<{ key: string; task: "CHECK"; input: CleanCheckInput }>;
/** An answer as kept: the reply code could use, and the company of the AI that gave it. */
export type CleanAnswer = Readonly<{ task: "PROPOSE"; reply: CleanProposalReply; company: string }> | Readonly<{ task: "CHECK"; reply: CleanCheckReply; company: string }>;

/** Why a place changes, as the page says it. SAME_DETAIL: a text the check had not refused, where code found a detail of another place. */
export type CleanReason = CleanDetailReason | "SAME_DETAIL";
export type CleanPlace = Readonly<{
  ref: string; pointer: string; kind: CleanKind; reason: CleanReason; before: string;
}> & (Readonly<{ action: "REWRITTEN"; after: string; edits: readonly CleanEdit[] }> | Readonly<{ action: "TAKEN_OUT" }>
  /** No replacement was accepted. `why` is a guard's or the check's code. */
  | Readonly<{ action: "OPEN"; why: string }>);
export type CleanedVersion = Readonly<{
  /**
   * READY: every place has its new words, checked: the person may publish it. INCOMPLETE: some places are OPEN, for the person's own words.
   * NOTHING_TO_CHANGE: the AIs found nothing that breaks a rule, so there is no version to offer. CANNOT: nothing useful would be left.
   */
  outcome: "READY" | "INCOMPLETE" | "NOTHING_TO_CHANGE" | "CANNOT";
  places: readonly CleanPlace[];
  droppedSources: readonly Readonly<{ ref: string; pointer: string }>[];
  details: readonly CleanDetail[];
  calls: number;
}>;
export type CleanStep = Readonly<{ kind: "ASK"; calls: readonly CleanCall[] }> | Readonly<{ kind: "DONE"; version: CleanedVersion }>;

/* ----------------------------------------------------------------- blocks */

/** One text or source of a call. `block`: items of different blocks are read apart while the count allows. */
type Item = Readonly<{ ref: string; kind: CleanKind; block: string; size: number }>;
const sourceText = (source: CleanSource): string => JSON.stringify(source.texts);
/** Items in calls of one block each, at most `blockChars` of text a call; then the smallest neighbours joined until there are at most `most`. */
function blocksOf(items: readonly Item[], most: number): readonly (readonly string[])[] {
  const blocks: Array<{ block: string; size: number; refs: string[] }> = [];
  for (const item of items) {
    const open = blocks.at(-1);
    if (open !== undefined && open.block === item.block && open.size + item.size <= CLEAN_CALLS.blockChars) { open.refs.push(item.ref); open.size += item.size; }
    else blocks.push({ block: item.block, size: item.size, refs: [item.ref] });
  }
  while (blocks.length > most) {
    const sums = blocks.slice(1).map((block, at) => block.size + blocks[at]!.size);
    const at = sums.indexOf(Math.min(...sums));
    const [first, second] = [blocks[at]!, blocks[at + 1]!];
    blocks.splice(at, 2, { block: first.block, size: first.size + second.size, refs: [...first.refs, ...second.refs] });
  }
  return blocks.map((block) => Object.freeze(block.refs));
}

/* ----------------------------------------------------------------- the work so far */

type Decided = Readonly<{ action: "REWRITTEN"; after: string; edits: readonly CleanEdit[] }> | Readonly<{ action: "TAKEN_OUT" }> | Readonly<{ action: "OPEN"; why: string; put: string | null }>;

class Work {
  details: readonly CleanDetail[] = [];
  /** Details a guard refused. Their forms are still looked for: a text that holds one is no clean text, whatever the AI called it. */
  rejected: Array<Readonly<{ detail: CleanDetail; why: string }>> = [];
  readonly decided = new Map<string, Decided>();
  readonly dropped = new Set<string>();
  /** Texts and sources an AI was shown to clean. */
  readonly shown = new Set<string>();
  readonly refusedBefore = new Map<string, Set<string>>();
  readonly textOf: ReadonlyMap<string, CleanText>;
  readonly pageWords: ReadonlySet<string>;

  constructor(readonly page: CleanPage) {
    this.textOf = new Map(page.texts.map((text) => [text.ref, text]));
    this.pageWords = new Set(page.texts.flatMap((text) => wordsOf(text.text, page.language).map((word) => word.fold)));
  }

  private get everyDetail(): readonly CleanDetail[] { return [...this.details, ...this.rejected.map((one) => one.detail)]; }

  /** One answer taken in. `texts`: those the call carried. */
  take(reply: CleanProposalReply, texts: readonly string[], sources: readonly string[]): void {
    const { language } = this.page;
    for (const ref of [...texts, ...sources]) this.shown.add(ref);
    for (const named of reply.details) {
      const detail: CleanDetail = Object.freeze({ id: `x${String(this.rejected.length + 1)}`, reason: named.reason, forms: Object.freeze(named.forms.map((form) => form.trim())), standIn: named.stand_in.trim() });
      const problem = detailProblem(detail, language, this.pageWords);
      const joined = problem === null ? joinedDetails(this.details, detail, language) : null;
      if (joined?.ok === true) {
        this.details = joined.details;
        this.rejected = this.rejected.filter((one) => !sameDetail(one.detail, detail, language));
      } else this.rejected.push(Object.freeze({ detail, why: problem ?? (joined as Readonly<{ problem: string }>).problem }));
    }
    for (const { ref, edits } of reply.replacements) {
      const text = this.textOf.get(ref)!;
      // Nothing it names is in this text: it stays as it is, and the check reads it.
      if (detailHitsOf(text.text, this.everyDetail, language).length === 0) continue;
      const edited = editedTextOf(text.text, edits, this.details, language, this.refusedBefore.get(ref));
      this.decided.set(ref, edited.ok ? Object.freeze({ action: "REWRITTEN", after: edited.text, edits })
        : Object.freeze({ action: "OPEN", why: this.rejectedIn(text.text) ?? edited.problem, put: null }));
    }
    for (const ref of reply.take_out) {
      const text = this.textOf.get(ref)!;
      if (detailHitsOf(text.text, this.everyDetail, language).length === 0) continue;
      this.decided.set(ref, text.mayGo ? Object.freeze({ action: "TAKEN_OUT" }) : Object.freeze({ action: "OPEN", why: "MAY_NOT_GO", put: null }));
    }
    for (const ref of reply.drop_sources) {
      if (detailHitsOf(sourceText(this.sourceOf(ref)), this.everyDetail, language).length > 0) this.dropped.add(ref);
    }
    this.sweep();
  }
  sourceOf(ref: string): CleanSource { return this.page.sources.find((source) => source.ref === ref)!; }
  /** Why a text's own detail was refused, when it was. */
  private rejectedIn(text: string): string | undefined {
    return this.rejected.find((one) => detailHitsOf(text, [one.detail], this.page.language).some((hit) => hit.sure))?.why;
  }

  /** The page as it stands: what a ref reads now; null when it is taken out or has no accepted words. */
  now(ref: string): string | null {
    const decided = this.decided.get(ref);
    return decided === undefined ? this.textOf.get(ref)!.text : decided.action === "REWRITTEN" ? decided.after : null;
  }

  /** Code's own search of the whole page for every detail known. */
  sweep(): void {
    const { language } = this.page;
    // The same text elsewhere gets the same replacement.
    const answers = new Map([...this.decided].filter(([, one]) => one.action !== "OPEN").map(([ref, one]) => [this.textOf.get(ref)!.text, one]));
    for (const text of this.page.texts) {
      const same = answers.get(text.text);
      if (same !== undefined && (this.decided.get(text.ref)?.action ?? "OPEN") === "OPEN" && (same.action !== "TAKEN_OUT" || text.mayGo)
        && !(same.action === "REWRITTEN" && this.refusedBefore.get(text.ref)?.has(comparedText(same.after, language)) === true)) this.decided.set(text.ref, same);
    }
    for (const text of this.page.texts) {
      const now = this.now(text.ref);
      if (now === null || !detailHitsOf(now, this.everyDetail, language).some((hit) => hit.sure)) continue;
      this.decided.set(text.ref, Object.freeze({ action: "OPEN", why: this.rejectedIn(now) ?? "DETAIL_LEFT", put: null }));
    }
    const standing = this.page.texts.flatMap((text) => { const now = this.now(text.ref); return now === null ? [] : [{ ...text, text: now }]; });
    for (const ref of detailsAcrossTexts(standing, this.everyDetail, language)) this.decided.set(ref, Object.freeze({ action: "OPEN", why: "DETAIL_ACROSS_TEXTS", put: null }));
    for (const source of this.page.sources) if (detailHitsOf(sourceText(source), this.everyDetail, language).some((hit) => hit.sure)) this.dropped.add(source.ref);
    // One web page under several points is one page.
    const links = new Set([...this.dropped].map((ref) => this.sourceOf(ref).link).filter((link) => link !== null));
    for (const source of this.page.sources) if (source.link !== null && links.has(source.link)) this.dropped.add(source.ref);
  }

  open(): readonly string[] { return this.page.texts.filter((text) => this.decided.get(text.ref)?.action === "OPEN").map((text) => text.ref); }
  /** Texts and sources no AI was shown that hold one word of a name: somebody else, or the same person. */
  unsure(): Readonly<{ texts: readonly string[]; sources: readonly string[] }> {
    const holds = (text: string): boolean => detailHitsOf(text, this.details, this.page.language).length > 0;
    return { texts: this.page.texts.filter((text) => !this.shown.has(text.ref) && !this.decided.has(text.ref) && holds(text.text)).map((text) => text.ref),
      sources: this.page.sources.filter((source) => !this.shown.has(source.ref) && !this.dropped.has(source.ref) && holds(sourceText(source))).map((source) => source.ref) };
  }
  /** What the check refused: a text loses its words and may not get the same ones again; a source goes. */
  refuse(reply: CleanCheckReply): void {
    for (const { ref, why } of reply.problems) {
      const now = this.textOf.has(ref) ? this.now(ref) : null;
      if (!this.textOf.has(ref)) { this.dropped.add(ref); continue; }
      if (now === null) continue;
      const refused = this.refusedBefore.get(ref) ?? new Set<string>();
      refused.add(comparedText(now, this.page.language));
      this.refusedBefore.set(ref, refused);
      this.decided.set(ref, Object.freeze({ action: "OPEN", why, put: this.decided.has(ref) ? now : null }));
    }
    this.sweep();
  }
}

/* ----------------------------------------------------------------- the steps */

/** The next calls, or the finished version. The same page, refusals and answers always give the same step. */
export const nextCleanStep = (input: CleanInput, answers: ReadonlyMap<string, CleanAnswer>): CleanStep => withWordsKept(() => stepOf(input, answers));
function stepOf(input: CleanInput, answers: ReadonlyMap<string, CleanAnswer>): CleanStep {
  const { page } = input;
  const work = new Work(page);
  const refusedKinds = new Set(input.refused.map((one) => one.kind));
  const refusedFor = [...new Set(input.refused.flatMap((one) => one.refusedFor))];
  let calls = 0;
  const ask = (asked: readonly CleanCall[]): CleanStep => Object.freeze({ kind: "ASK", calls: Object.freeze(asked) });
  const done = (outcome: CleanedVersion["outcome"]): CleanStep => {
    const { language } = page;
    const inBlock = (text: CleanText): boolean => refusedKinds.has(text.kind);
    const places = outcome === "CANNOT" || outcome === "NOTHING_TO_CHANGE" ? [] : page.texts.flatMap((text): readonly CleanPlace[] => {
      const decided = work.decided.get(text.ref);
      if (decided === undefined) return [];
      const hit = detailHitsOf(text.text, [...work.details, ...work.rejected.map((one) => one.detail)], language)[0];
      const own = [...work.details, ...work.rejected.map((one) => one.detail)].find((detail) => detail.id === hit?.id)?.reason ?? (refusedFor.includes("CONTENT") && !refusedFor.includes("PERSONAL") ? "CONTENT_RULES" : "PRIVATE_PERSON");
      const place = { ref: text.ref, pointer: text.pointer, kind: text.kind, reason: inBlock(text) ? own : "SAME_DETAIL" as const, before: text.text };
      return [Object.freeze(decided.action === "REWRITTEN" ? { ...place, action: "REWRITTEN" as const, after: decided.after, edits: decided.edits }
        : decided.action === "TAKEN_OUT" ? { ...place, action: "TAKEN_OUT" as const } : { ...place, action: "OPEN" as const, why: decided.why })];
    });
    return Object.freeze({ kind: "DONE", version: Object.freeze({ outcome, places: Object.freeze(places), details: work.details, calls,
      droppedSources: Object.freeze(places.length === 0 && outcome !== "READY" ? [] : page.sources.filter((source) => work.dropped.has(source.ref)).map(({ ref, pointer }) => Object.freeze({ ref, pointer }))) }) });
  };

  const proposeInput = (texts: readonly string[], sources: readonly string[]): CleanProposeInput => Object.freeze({
    question: input.question, refusedFor, known: work.details,
    texts: texts.map((ref) => work.textOf.get(ref)!).map((text) => Object.freeze({ ref: text.ref, text: text.text, mayGo: text.mayGo })),
    sources: sources.map((ref) => work.sourceOf(ref)),
    refused: texts.flatMap((ref) => { const one = work.decided.get(ref); return one?.action === "OPEN" ? [Object.freeze({ ref, put: one.put, why: one.why })] : []; }) });
  /** One proposing call: its answer taken in, or the step that asks for it. "CANNOT" when the AI said nothing useful would be left. */
  const propose = (key: string, texts: readonly string[], sources: readonly string[]): CleanStep | "TAKEN" | "CANNOT" => {
    calls++;
    const answer = answers.get(key);
    if (answer?.task !== "PROPOSE") { calls--; return ask([Object.freeze({ key, task: "PROPOSE", input: proposeInput(texts, sources) })]); }
    if (answer.reply.outcome === "CANNOT") return "CANNOT";
    work.take(answer.reply, texts, sources);
    return "TAKEN";
  };
  /** Several checking calls at once: all their answers taken in, or the step that asks for those still missing. */
  const check = (inputs: readonly CleanCheckInput[], name: string): CleanStep | "TAKEN" => {
    const keyed = inputs.map((one, at) => Object.freeze({ key: `${name}:${String(at + 1)}`, task: "CHECK" as const, input: one }));
    const missing = keyed.filter((one) => answers.get(one.key)?.task !== "CHECK");
    if (missing.length > 0) { calls += keyed.length - missing.length; return ask(missing); }
    calls += keyed.length;
    for (const one of keyed) work.refuse((answers.get(one.key) as Extract<CleanAnswer, { task: "CHECK" }>).reply);
    return "TAKEN";
  };
  /** The checking calls that read these texts and sources as they stand, each beside the other texts of its kind and the question. */
  const checkInputs = (read: ReadonlySet<string>, most: number): readonly CleanCheckInput[] => {
    // A refused kind is read apart, as the publication check reads it. Texts it had allowed, which only lost a detail, share a call.
    const kindsInOrder = [...CLEAN_KINDS.filter((kind) => refusedKinds.has(kind)), ...CLEAN_KINDS.filter((kind) => !refusedKinds.has(kind))];
    const items: readonly Item[] = kindsInOrder.flatMap((kind) => {
      const block = refusedKinds.has(kind) ? kind : "ALLOWED_BEFORE";
      return [...page.texts.filter((text) => text.kind === kind && read.has(text.ref) && work.now(text.ref) !== null).map((text) => ({ ref: text.ref, kind, block, size: work.now(text.ref)!.length })),
        ...page.sources.filter((source) => source.kind === kind && read.has(source.ref) && !work.dropped.has(source.ref)).map((source) => ({ ref: source.ref, kind, block, size: sourceText(source).length }))];
    });
    return blocksOf(items, most).map((refs) => {
      const kinds = new Set(items.filter((item) => refs.includes(item.ref)).map((item) => item.kind));
      let room = CLEAN_CALLS.blockChars;
      const context = page.texts.filter((text) => !refs.includes(text.ref) && work.decided.get(text.ref)?.action !== "OPEN" && (kinds.has(text.kind) || text.pointer === "/question"))
        .flatMap((text) => { const now = work.now(text.ref); room -= now?.length ?? 0; return room < 0 ? [] : [Object.freeze({ ref: text.ref, text: now })]; });
      return Object.freeze({ context: Object.freeze(context), texts: Object.freeze(refs.map((ref) => {
        const text = work.textOf.get(ref);
        if (text === undefined) return Object.freeze({ ref, text: sourceText(work.sourceOf(ref)) });
        const now = work.now(ref)!;
        return Object.freeze({ ref, text: now, ...(now === text.text ? {} : { was: text.text }) });
      })) });
    });
  };

  // Nothing was refused: a debate that passes takes no call.
  if (refusedKinds.size === 0) return done("NOTHING_TO_CHANGE");

  // 1. The refused blocks, one after another.
  const items: readonly Item[] = CLEAN_KINDS.filter((kind) => refusedKinds.has(kind)).flatMap((kind) => [
    ...page.texts.filter((text) => text.kind === kind).map((text) => ({ ref: text.ref, kind, block: kind, size: text.text.length })),
    ...page.sources.filter((source) => source.kind === kind).map((source) => ({ ref: source.ref, kind, block: kind, size: sourceText(source).length }))]);
  for (const [at, refs] of blocksOf(items, CLEAN_CALLS.proposing).entries()) {
    const step = propose(`propose:${String(at + 1)}`, refs.filter((ref) => work.textOf.has(ref)), refs.filter((ref) => !work.textOf.has(ref)));
    if (step === "CANNOT") return done("CANNOT");
    if (step !== "TAKEN") return step;
  }
  if (work.details.length + work.rejected.length === 0) return done("NOTHING_TO_CHANGE");
  // The page's own words hold a detail: no replacement of the debate's texts can take it out.
  if (page.fixed.some((text) => detailHitsOf(text.text, work.details, page.language).some((hit) => hit.sure))) return done("CANNOT");

  // 2. Everywhere else code found a detail, and what a guard refused.
  const unsure = work.unsure();
  const again = [...work.open(), ...unsure.texts];
  if (again.length + unsure.sources.length > 0) {
    const step = propose("again:1", again, unsure.sources);
    if (step === "CANNOT") return done("CANNOT");
    if (step !== "TAKEN") return step;
  }
  const mayGo = page.texts.filter((text) => text.mayGo).length;
  const tooMuchGone = (): boolean => [...work.decided.values()].filter((one) => one.action === "TAKEN_OUT").length > Math.max(1, mayGo * TAKEN_OUT_SHARE_MAX);
  if (tooMuchGone()) return done("CANNOT");

  // 3. The check.
  const read = new Set([...items.map((item) => item.ref), ...work.decided.keys(), ...work.unsure().texts, ...unsure.texts, ...unsure.sources]);
  const first = check(checkInputs(read, Math.min(CLEAN_CALLS.checking, CLEAN_CALLS.most - calls)), "check");
  if (first !== "TAKEN") return first;

  // 4. One more round for what is still refused, when both its calls fit.
  const left = work.open();
  if (left.length > 0 && calls + CLEAN_CALLS.secondRound <= CLEAN_CALLS.most) {
    const before = new Map(work.decided);
    const step = propose("again:2", left, []);
    if (step === "CANNOT") return done("CANNOT");
    if (step !== "TAKEN") return step;
    if (tooMuchGone()) return done("CANNOT");
    const changed = new Set([...work.decided].filter(([ref, one]) => before.get(ref) !== one && one.action === "REWRITTEN").map(([ref]) => ref));
    if (changed.size > 0) {
      const second = check(checkInputs(changed, 1), "check-again");
      if (second !== "TAKEN") return second;
    }
  }
  if (work.open().length > 0) return done("INCOMPLETE");
  return done(work.decided.size + work.dropped.size === 0 ? "NOTHING_TO_CHANGE" : "READY");
}

/* ----------------------------------------------------------------- asking */

/** What came of one send. STOP: a money stop, after which nobody is asked. DECLINED: the vendor would not read the text. */
export type CleanSend = Readonly<{ ok: true; text: string }> | Readonly<{ ok: false; why: "NO_ANSWER" | "DECLINED" | "STOP" }>;
/** One AI that can be asked. `company` tells one company's AIs from another's; it is never shown to a person. */
export type CleanAi = Readonly<{ company: string; send: (packet: PromptPacket) => Promise<CleanSend> }>;

/**
 * The order the AIs are asked in. A proposal: as given. A check: first the AIs of a company that proposed none of what it reads, so that no
 * company is the only one to read its own words where a second can be reached; the proposers' own come last.
 */
export function cleanAisFor(task: CleanCall["task"], ais: readonly CleanAi[], proposers: ReadonlySet<string>): readonly CleanAi[] {
  return task === "PROPOSE" ? ais : [...ais.filter((ai) => !proposers.has(ai.company)), ...ais.filter((ai) => proposers.has(ai.company))];
}
/** The companies whose AIs gave the proposals so far. */
export const cleanProposersOf = (answers: ReadonlyMap<string, CleanAnswer>): ReadonlySet<string> =>
  new Set([...answers.values()].filter((answer) => answer.task === "PROPOSE").map((answer) => answer.company));

export type CleanAsked = Readonly<{ kind: "ANSWERED"; answer: CleanAnswer; sends: number }> | Readonly<{ kind: "UNANSWERED"; sends: number; codes: readonly string[] }>;
/**
 * One call, asked until an answer can be used: the first AI, the same AI again with the same bytes (its vendor may read them from its cache),
 * then each other AI once. A money stop ends it. A check a vendor declines to read ends it too: another AI is never the way a text gets past
 * a check. A proposal may go on, because whatever it says is checked.
 */
export async function askCleanCall(call: CleanCall, ais: readonly CleanAi[], proposers: ReadonlySet<string>): Promise<CleanAsked> {
  const packet = call.task === "PROPOSE" ? framedCleanProposal(call.input) : framedCleanCheck(call.input);
  const [first, ...others] = cleanAisFor(call.task, ais, proposers);
  const codes: string[] = [];
  let sends = 0;
  let declined: CleanAi | null = null;
  for (const ai of first === undefined ? [] : [first, first, ...others]) {
    if (ai === declined) continue;
    sends++;
    const sent = await ai.send(packet);
    if (!sent.ok) {
      codes.push(sent.why);
      if (sent.why === "STOP" || (sent.why === "DECLINED" && call.task === "CHECK")) break;
      if (sent.why === "DECLINED") declined = ai;
      continue;
    }
    const read: CleanReading<CleanProposalReply | CleanCheckReply> = call.task === "PROPOSE" ? readCleanProposal(sent.text, packet, call.input) : readCleanCheck(sent.text, packet, call.input);
    if (read.ok) return Object.freeze({ kind: "ANSWERED", sends, answer: Object.freeze({ task: call.task, reply: read.reply, company: ai.company }) as CleanAnswer });
    codes.push(read.code);
  }
  return Object.freeze({ kind: "UNANSWERED", sends, codes: Object.freeze(codes) });
}

export type CleanRun = Readonly<{ kind: "DONE"; version: CleanedVersion; answers: ReadonlyMap<string, CleanAnswer>; sends: number }>
  /** An AI did not answer: the answers so far are kept, and a later run given them asks only what is missing. */
  | Readonly<{ kind: "WAITING"; answers: ReadonlyMap<string, CleanAnswer>; sends: number; codes: readonly string[] }>;
/** The whole of it, from the answers already kept. The calls of one step go one after another. */
export async function prepareCleanedVersion(input: CleanInput, ais: readonly CleanAi[], kept: ReadonlyMap<string, CleanAnswer> = new Map()): Promise<CleanRun> {
  const answers = new Map(kept);
  let sends = 0;
  for (;;) {
    const step = nextCleanStep(input, answers);
    if (step.kind === "DONE") return Object.freeze({ kind: "DONE", version: step.version, answers, sends });
    for (const call of step.calls) {
      const asked = await askCleanCall(call, ais, cleanProposersOf(answers));
      sends += asked.sends;
      if (asked.kind === "UNANSWERED") return Object.freeze({ kind: "WAITING", answers, sends, codes: asked.codes });
      answers.set(call.key, asked.answer);
    }
  }
}
