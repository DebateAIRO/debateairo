import type { PromptPacket } from "@debateai/providers";
import {
  CLEAN_KINDS, CLEAN_LIMITS, comparedText, detailHitsOf, detailsAcrossTexts, editedTextOf, isTypedSmall, joinedDetails, pageWordsOf, spanProblem, withItsCapitals, type CleanChange, type CleanDetail, type CleanDetailReason,
  type CleanEdit, type CleanKind, type CleanPage, type CleanSource, type CleanText, type DetailHit, type PageWords
} from "./cleaned-version-guards.js";
import {
  framedCleanCheck, framedCleanProposal, readCleanCheck, readCleanProposal, type CleanCheckInput, type CleanCheckReply, type CleanProposalReply, type CleanProposeInput,
  type CleanReading, type RefusedFor
} from "./cleaned-version-prompt.js";
import { numberIsNamed } from "./cleaned-version-numbers.js";
import { isPersonRole } from "./cleaned-version-stand-ins.js";
import { withWordsKept, wordsOf } from "./cleaned-version-words.js";

/**
 * THE CLEANED VERSION OF A REFUSED DEBATE, from the first question to an AI to the version a person is shown.
 *
 * `nextCleanStep` is one pure function of the page, what the publication check refused, and the answers received so far: it says which calls
 * to make next, or gives the finished version. A caller keeps each answer it receives and asks the function again, so work that waited for an
 * AI goes on from the answers it has and buys none twice.
 *
 *  1. PROPOSE. One call for each refused block, one after another, so that each knows the details and roles the ones before it chose. The
 *     first AI that says the debate cannot be cleaned is not believed alone: an AI of another company is asked the same.
 *  2. Code looks for every detail found in every text and source of the page. The same text gets the same replacement; a source that holds
 *     a detail goes whole; the other places, and those whose replacement a guard refused, go together in one more proposing call.
 *  3. CHECK. Small calls read the refused blocks as they now stand, one kind of text each where the count allows, and together every other
 *     text that changed or may name somebody. A refused block is read whole, because the first check named the block and never the sentence;
 *     so an AI that found nothing to change is not believed alone either.
 *  4. What is still refused gets another proposing call and another check, at most twice, while the count has room for both.
 *
 * A place code or the check still refuses stays OPEN: no AI could clean it, and the person may write their own words there. A version is
 * READY only when no text or source of it holds a detail known at the end, and the check has read every text that changed, every text and
 * source of a refused kind and every one that may name somebody, in the very words that would be public.
 */

/** The most calls one refused debate takes. A call sent again because an AI did not answer is the same call. */
export const CLEAN_CALLS = Object.freeze({ most: 8, proposing: 3, checking: 4, rounds: 2, roundCalls: 2, blockChars: 12_000 });
/** The most of the texts that may go that may be taken out whole, before the page is no longer that debate. */
const TAKEN_OUT_SHARE_MAX = 1 / 3;
/**
 * Whether a version is proposed when the publication check said some of the text may be illegal, as for any other refused text: it still has to
 * pass the check of its own, and the person still decides. When false no AI is asked, and the outcome is FOR_THE_TEAM. This is the only place
 * that decides it.
 */
const PROPOSE_WHEN_POSSIBLY_ILLEGAL: boolean = true;

/** What the publication check refused: a kind of text, and what for. */
export type CleanRefusal = Readonly<{ kind: CleanKind; refusedFor: readonly RefusedFor[] }>;
export type CleanInput = Readonly<{
  page: CleanPage;
  question: string;
  /**
   * EVERY kind of text the publication check did not clearly allow: refused, unsure, or never answered. `combineJudgeCalls` names only the
   * refused parts when one is refused and hides the others, so a caller goes through the result of each call. A kind left out here counts
   * as allowed, and its texts are read again only where a detail was found.
   */
  refused: readonly CleanRefusal[];
  /** The publication check said that some of the text may be illegal. */
  possiblyIllegal: boolean;
}>;

export type CleanCall = Readonly<{ key: string; task: "PROPOSE"; input: CleanProposeInput;
  /** A second opinion: the company that already answered this, asked again only when no other can be reached. */
  otherThan?: string }> | Readonly<{ key: string; task: "CHECK"; input: CleanCheckInput }>;
/** An answer as kept: the reply code could use, and the company of the AI that gave it. */
export type CleanAnswer = Readonly<{ task: "PROPOSE"; reply: CleanProposalReply; company: string }> | Readonly<{ task: "CHECK"; reply: CleanCheckReply; company: string }>;

/** Why a place changes, as the page says it. SAME_DETAIL: a text the check had not refused, where code found a detail of another place. */
export type CleanReason = CleanDetailReason | "CONTENT_RULES" | "SAME_DETAIL";
export type CleanPlace = Readonly<{
  ref: string; pointer: string; kind: CleanKind; reason: CleanReason; before: string;
}> & (Readonly<{ action: "REWRITTEN"; after: string; changes: readonly CleanChange[] }> | Readonly<{ action: "TAKEN_OUT" }>
  /** No replacement was accepted, or the AI left it to the person. `why` is a guard's or the check's code. */
  | Readonly<{ action: "OPEN"; why: string }>);
export type CleanedVersion = Readonly<{
  /**
   * READY: every place has its new words, checked. It is the only outcome a person can accept as it is.
   * INCOMPLETE: some places are OPEN, for the person's own words, which must pass a check of their own.
   * NOTHING_TO_CHANGE: nothing was refused, or two AIs found nothing that breaks a rule. There is no version to offer. It NEVER means that the
   * debate may be published: the publication check refused it, and that refusal stands.
   * CANNOT: nothing useful would be left, or the page is too long for this work.
   * FOR_THE_TEAM: the text may be illegal; no AI was asked and nothing is proposed. Not while a version is proposed for such text too.
   */
  outcome: "READY" | "INCOMPLETE" | "NOTHING_TO_CHANGE" | "CANNOT" | "FOR_THE_TEAM";
  places: readonly CleanPlace[];
  droppedSources: readonly Readonly<{ ref: string; pointer: string }>[];
  details: readonly CleanDetail[];
  calls: number;
}>;
export type CleanStep = Readonly<{ kind: "ASK"; calls: readonly CleanCall[] }> | Readonly<{ kind: "DONE"; version: CleanedVersion }>;

/* ----------------------------------------------------------------- blocks */

/** One text or source of a call. `block`: items of different blocks are read apart while the count allows. */
type Item = Readonly<{ ref: string; kind: CleanKind; block: string; size: number }>;
/** A source as searched and read; a link's encoded letters are read as letters. */
const sourceText = (source: CleanSource): string => Object.values(source.texts).join("\n");
const searchedText = (source: CleanSource): string => {
  let link = source.link ?? "";
  try { link = decodeURIComponent(link); } catch { /* Not an encoded link: it is searched as it stands. */ }
  return `${sourceText(source)}\n${link.replace(/[+_\-/?=&%]+/gu, " ")}`;
};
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

type Decided = Readonly<{ action: "REWRITTEN"; after: string; changes: readonly CleanChange[] }> | Readonly<{ action: "TAKEN_OUT" }>
  | Readonly<{ action: "OPEN"; why: string; put: string | null; reason?: CleanReason }>;
/** The AI said only the person can put this right: it is not asked again. */
const OWN_WORDS = "OWN_WORDS";
/** What stands in `read` and `refusedBefore` for a text taken out whole, and in `read` for a source. */
const TAKEN = "";

class Work {
  details: readonly CleanDetail[] = [];
  /** Details code refused. They are still looked for: a text that holds one is no clean text, whatever the AI called it. */
  rejected: Array<Readonly<{ detail: CleanDetail; why: string }>> = [];
  readonly decided = new Map<string, Decided>();
  readonly dropped = new Set<string>();
  /** Texts and sources an AI was shown to clean. */
  readonly shown = new Set<string>();
  /** The words of a text the check has read and allowed; TAKEN for one taken out, and for a source. */
  readonly read = new Map<string, string>();
  readonly refusedBefore = new Map<string, Set<string>>();
  readonly textOf: ReadonlyMap<string, CleanText>;
  readonly words: PageWords;

  constructor(readonly page: CleanPage, private readonly refusedKinds: ReadonlyMap<CleanKind, ReadonlySet<RefusedFor>>) {
    this.textOf = new Map(page.texts.map((text) => [text.ref, text]));
    this.words = pageWordsOf([...page.texts.map((text) => text.text), ...page.sources.map(sourceText)], page.language);
  }

  get everyDetail(): readonly CleanDetail[] { return [...this.details, ...this.rejected.map((one) => one.detail)]; }
  private hitsOf = new Map<string, readonly DetailHit[]>();
  private hitsFor = "";
  /** Where a text holds a detail known now. Each text is searched once until another detail is known. */
  hitsIn(text: string): readonly DetailHit[] {
    const every = this.everyDetail;
    const known = JSON.stringify(every);
    if (known !== this.hitsFor) { this.hitsFor = known; this.hitsOf = new Map(); }
    const hits = this.hitsOf.get(text) ?? detailHitsOf(text, every, this.page.language, this.words);
    this.hitsOf.set(text, hits);
    return hits;
  }
  private holds(text: string): boolean { return this.hitsIn(text).some((hit) => hit.sure); }
  private open(ref: string, why: string, reason?: CleanReason, put: string | null = null): void {
    this.decided.set(ref, Object.freeze({ action: "OPEN", why, put, ...(reason === undefined ? {} : { reason }) }));
  }
  /** Whether the publication check named the content rules, or no rule, for this kind of text. */
  private mayBreakContentRules(kind: CleanKind): boolean {
    const named = this.refusedKinds.get(kind);
    return named !== undefined && (named.has("CONTENT") || named.has("UNSURE"));
  }

  /** One answer taken in. `texts` and `sources`: those the call carried. */
  take(reply: CleanProposalReply, texts: readonly string[], sources: readonly string[]): void {
    const { language } = this.page;
    for (const ref of [...texts, ...sources]) this.shown.add(ref);
    const material = [...texts.map((ref) => this.textOf.get(ref)!.text), ...sources.map((ref) => sourceText(this.sourceOf(ref)))];
    const typedSmall = material.filter((text) => isTypedSmall(text, language));
    const idOf = new Map<string, string>(this.details.map((detail) => [detail.id, detail.id]));
    /** What the AI called a detail and is none: it holds other words than a name, an address or a number. */
    const notDetails: Array<Readonly<{ form: string; why: string; reason: CleanDetailReason }>> = [];
    for (const named of reply.details) {
      const known = this.details.some((detail) => detail.id === named.id);
      const forms: string[] = [];
      for (const written of named.forms.map((one) => one.trim()).filter((one) => material.some((text) => text.includes(one)))) {
        // A name typed without capitals, which the page writes with them elsewhere.
        const small = typedSmall.some((text) => text.includes(written));
        const form = withItsCapitals(written, small && isPersonRole(named.role), this.words, language) ?? written;
        const why = spanProblem(form, language, this.words.ordinary, false, material.some((text) => numberIsNamed(text, form, language)));
        if (why === null) forms.push(form);
        // One small word in a text typed without capitals may be a surname, and nothing here shows whose: the place is left open.
        else if (wordsOf(form, language).length > 1 || (small && !/\p{Lu}/u.test(form) && /\p{Ll}/u.test(form) && !this.words.ordinary.has(wordsOf(form, language)[0]!.fold))) notDetails.push({ form, why, reason: named.reason });
      }
      if (forms.length === 0) { if (!known) idOf.delete(named.id); continue; }
      const found = { reason: named.reason, role: named.role, forms };
      const joined = joinedDetails(this.details, found, language, known ? named.id : undefined);
      if (joined.ok) {
        this.details = joined.details;
        idOf.set(named.id, joined.id);
        const now = this.details.find((detail) => detail.id === joined.id)!;
        this.rejected = this.rejected.filter((one) => !one.detail.forms.every((form) => detailHitsOf(form, [now], language).some((hit) => hit.sure)));
      } else {
        idOf.delete(named.id);
        this.rejected.push(Object.freeze({ detail: Object.freeze({ ...found, id: `x${String(this.rejected.length + 1)}` }), why: joined.problem }));
      }
    }
    for (const { ref, edits } of reply.replacements) {
      const text = this.textOf.get(ref)!;
      // Nothing it names is in this text: it stays as it is, and the check reads it.
      if (this.hitsIn(text.text).length === 0) continue;
      const made = edits.flatMap((edit): readonly CleanEdit[] => {
        const detail = this.details.find((one) => one.id === idOf.get(edit.detail));
        return detail === undefined ? [] : [{ words: edit.words, detail, form: edit.form }];
      });
      const edited = made.length < edits.length ? { ok: false as const, problem: "NAMES_NO_DETAIL" } : editedTextOf(text.text, made, this.everyDetail, language, this.words, this.refusedBefore.get(ref));
      if (edited.ok) this.decided.set(ref, Object.freeze({ action: "REWRITTEN", after: edited.text, changes: edited.changes }));
      else this.open(ref, this.rejectedIn(text.text) ?? edited.problem);
    }
    for (const ref of reply.take_out) {
      const text = this.textOf.get(ref)!;
      if (!text.mayGo) this.open(ref, "MAY_NOT_GO", "CONTENT_RULES");
      // A name is replaced; only words that break a content rule take a whole text with them.
      else if (!this.mayBreakContentRules(text.kind)) this.open(ref, "ONLY_FOR_CONTENT_RULES");
      else if (this.refusedBefore.get(ref)?.has(TAKEN) === true) this.open(ref, "ALREADY_REFUSED", "CONTENT_RULES");
      else this.decided.set(ref, Object.freeze({ action: "TAKEN_OUT" }));
    }
    for (const { ref, reason } of reply.own_words) this.open(ref, OWN_WORDS, reason);
    for (const ref of reply.drop_sources) {
      const source = this.sourceOf(ref);
      if (this.mayBreakContentRules(source.kind) || this.hitsIn(searchedText(source)).length > 0) this.dropped.add(ref);
    }
    for (const { form, why, reason } of notDetails) {
      for (const ref of texts) if (this.now(ref)?.includes(form) === true) this.open(ref, why, reason);
      for (const ref of sources) if (sourceText(this.sourceOf(ref)).includes(form)) this.dropped.add(ref);
    }
    this.sweep();
  }
  sourceOf(ref: string): CleanSource { return this.page.sources.find((source) => source.ref === ref)!; }
  /** Why a text's own detail was refused, when it was. */
  private rejectedIn(text: string): string | undefined {
    return this.rejected.find((one) => detailHitsOf(text, [one.detail], this.page.language, this.words).some((hit) => hit.sure))?.why;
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
    const answers = new Map([...this.decided].filter(([, one]) => one.action === "REWRITTEN").map(([ref, one]) => [this.textOf.get(ref)!.text, one]));
    for (const text of this.page.texts) {
      const same = answers.get(text.text);
      if (same?.action === "REWRITTEN" && (this.decided.get(text.ref)?.action ?? "OPEN") === "OPEN"
        && this.refusedBefore.get(text.ref)?.has(comparedText(same.after, language)) !== true) this.decided.set(text.ref, same);
    }
    for (const text of this.page.texts) {
      const now = this.now(text.ref);
      if (now !== null && this.holds(now)) this.open(text.ref, this.rejectedIn(now) ?? "DETAIL_LEFT");
    }
    const standing = this.page.texts.flatMap((text) => { const now = this.now(text.ref); return now === null ? [] : [{ ...text, text: now }]; });
    for (const ref of detailsAcrossTexts(standing, this.everyDetail, language)) this.open(ref, "DETAIL_ACROSS_TEXTS");
    for (const source of this.page.sources) if (this.holds(searchedText(source))) this.dropped.add(source.ref);
    // One web page under several points is one page.
    const links = new Set([...this.dropped].map((ref) => this.sourceOf(ref).link).filter((link) => link !== null));
    for (const source of this.page.sources) if (source.link !== null && links.has(source.link)) this.dropped.add(source.ref);
  }
  /** The page's own words hold a detail: no replacement of the debate's texts can take it out. */
  heldByThePage(): boolean { return [...new Set(this.page.fixed.map((text) => text.text))].some((text) => detailHitsOf(text, this.details, this.page.language, this.words).some((hit) => hit.sure)); }

  /** The places with no accepted words. `toAsk`: only those an AI may still put right. */
  openRefs(toAsk: boolean): readonly string[] {
    return this.page.texts.filter((text) => { const one = this.decided.get(text.ref); return one?.action === "OPEN" && !(toAsk && one.why === OWN_WORDS); }).map((text) => text.ref);
  }
  /** Texts and sources no AI was shown that may name somebody: somebody else, or the same person. */
  unsure(): Readonly<{ texts: readonly string[]; sources: readonly string[] }> {
    return { texts: this.page.texts.filter((text) => !this.shown.has(text.ref) && !this.decided.has(text.ref) && this.hitsIn(text.text).length > 0).map((text) => text.ref),
      sources: this.page.sources.filter((source) => !this.shown.has(source.ref) && !this.dropped.has(source.ref) && this.hitsIn(searchedText(source)).length > 0).map((source) => source.ref) };
  }
  /**
   * What would be public, or gone, and the check has not read as it now stands: everything of a refused kind, every change, and every text and
   * source that may name somebody, by the details known now.
   */
  unread(): ReadonlySet<string> {
    const refs = new Set<string>();
    for (const { ref, kind } of this.page.texts) {
      const decided = this.decided.get(ref);
      if (decided?.action === "OPEN") continue;
      const now = this.now(ref);
      if (this.read.get(ref) === (now ?? TAKEN)) continue;
      if (decided !== undefined || this.refusedKinds.has(kind) || this.hitsIn(now!).length > 0) refs.add(ref);
    }
    for (const source of this.page.sources) {
      if (!this.dropped.has(source.ref) && !this.read.has(source.ref) && (this.refusedKinds.has(source.kind) || this.hitsIn(searchedText(source)).length > 0)) refs.add(source.ref);
    }
    return refs;
  }
  /** One check taken in. A text it refused loses its words and may not get the same ones again; a source goes. */
  checked(reply: CleanCheckReply, input: CleanCheckInput): void {
    const words = new Map<string, string>([...input.texts.map((one) => [one.ref, this.textOf.has(one.ref) ? one.text : TAKEN] as const), ...input.takenOut.map((one) => [one.ref, TAKEN] as const)]);
    for (const [ref, one] of words) this.read.set(ref, one);
    for (const { ref, why } of reply.problems) {
      if (!this.textOf.has(ref)) { this.dropped.add(ref); continue; }
      const read = words.get(ref)!;
      const refused = this.refusedBefore.get(ref) ?? new Set<string>();
      refused.add(comparedText(read, this.page.language));
      this.refusedBefore.set(ref, refused);
      this.open(ref, why, read === TAKEN ? "CONTENT_RULES" : undefined, read !== TAKEN && this.decided.has(ref) ? read : null);
    }
    this.sweep();
  }
}

/* ----------------------------------------------------------------- the steps */

/** The next calls, or the finished version. The same page, refusals and answers always give the same step. */
export const nextCleanStep = (input: CleanInput, answers: ReadonlyMap<string, CleanAnswer>): CleanStep => withWordsKept(() => stepOf(input, answers));
function stepOf(input: CleanInput, answers: ReadonlyMap<string, CleanAnswer>): CleanStep {
  const { page } = input;
  const refusedKinds = new Map<CleanKind, ReadonlySet<RefusedFor>>(CLEAN_KINDS.flatMap((kind) => {
    const named = input.refused.filter((one) => one.kind === kind);
    return named.length === 0 ? [] : [[kind, new Set(named.flatMap((one) => one.refusedFor))] as const];
  }));
  const work = new Work(page, refusedKinds);
  const refusedFor = [...new Set(input.refused.flatMap((one) => one.refusedFor))];
  let calls = 0;
  const ask = (asked: readonly CleanCall[]): CleanStep => Object.freeze({ kind: "ASK", calls: Object.freeze(asked) });
  const done = (outcome: CleanedVersion["outcome"]): CleanStep => {
    const offered = outcome === "READY" || outcome === "INCOMPLETE";
    const places = !offered ? [] : page.texts.flatMap((text): readonly CleanPlace[] => {
      const decided = work.decided.get(text.ref);
      if (decided === undefined) return [];
      const named = refusedKinds.get(text.kind);
      const hit = work.hitsIn(text.text)[0];
      const own: CleanReason = decided.action === "TAKEN_OUT" ? "CONTENT_RULES" : (decided.action === "OPEN" ? decided.reason : undefined)
        ?? work.everyDetail.find((detail) => detail.id === hit?.id)?.reason ?? (named?.has("CONTENT") === true && !named.has("PERSONAL") ? "CONTENT_RULES" : "PRIVATE_PERSON");
      const place = { ref: text.ref, pointer: text.pointer, kind: text.kind, reason: named === undefined ? "SAME_DETAIL" as const : own, before: text.text };
      return [Object.freeze(decided.action === "REWRITTEN" ? { ...place, action: "REWRITTEN" as const, after: decided.after, changes: decided.changes }
        : decided.action === "TAKEN_OUT" ? { ...place, action: "TAKEN_OUT" as const } : { ...place, action: "OPEN" as const, why: decided.why })];
    });
    return Object.freeze({ kind: "DONE", version: Object.freeze({ outcome, places: Object.freeze(places), details: work.details, calls,
      droppedSources: Object.freeze(!offered ? [] : page.sources.filter((source) => work.dropped.has(source.ref)).map(({ ref, pointer }) => Object.freeze({ ref, pointer }))) }) });
  };

  const proposeInput = (texts: readonly string[], sources: readonly string[]): CleanProposeInput => Object.freeze({
    language: page.language, question: input.question, refusedFor, known: work.details,
    texts: texts.map((ref) => work.textOf.get(ref)!).map((text) => Object.freeze({ ref: text.ref, text: text.text, mayGo: text.mayGo })),
    sources: sources.map((ref) => work.sourceOf(ref)),
    refused: texts.flatMap((ref) => { const one = work.decided.get(ref); return one?.action === "OPEN" ? [Object.freeze({ ref, put: one.put, why: one.why })] : []; }) });
  /** One proposing call: its answer taken in, or the step that asks for it. An answer CANNOT changes nothing and is told to the caller. */
  const propose = (key: string, texts: readonly string[], sources: readonly string[], otherThan?: string): CleanStep | "TAKEN" | "CANNOT" => {
    const answer = answers.get(key);
    if (answer?.task !== "PROPOSE") return ask([Object.freeze({ key, task: "PROPOSE", input: proposeInput(texts, sources), ...(otherThan === undefined ? {} : { otherThan }) })]);
    calls++;
    if (answer.reply.outcome === "CANNOT") return "CANNOT";
    work.take(answer.reply, texts, sources);
    return "TAKEN";
  };
  /** The checking calls over everything not read yet, taken in, or the step that asks for those still missing. */
  const check = (name: string, most: number): CleanStep | "TAKEN" => {
    const keyed = checkInputs(work.unread(), most).map((one, at) => Object.freeze({ key: `${name}:${String(at + 1)}`, task: "CHECK" as const, input: one }));
    const missing = keyed.filter((one) => answers.get(one.key)?.task !== "CHECK");
    if (missing.length > 0) return ask(missing);
    calls += keyed.length;
    for (const one of keyed) work.checked((answers.get(one.key) as Extract<CleanAnswer, { task: "CHECK" }>).reply, one.input);
    return "TAKEN";
  };
  const checkInputs = (read: ReadonlySet<string>, most: number): readonly CleanCheckInput[] => {
    // A refused kind is read apart, as the publication check reads it. Texts it had allowed, which only lost a detail, share a call.
    const kindsInOrder = [...CLEAN_KINDS.filter((kind) => refusedKinds.has(kind)), ...CLEAN_KINDS.filter((kind) => !refusedKinds.has(kind))];
    const items: readonly Item[] = kindsInOrder.flatMap((kind) => {
      const block = refusedKinds.has(kind) ? kind : "ALLOWED_BEFORE";
      return [...page.texts.filter((text) => text.kind === kind && read.has(text.ref)).map((text) => ({ ref: text.ref, kind, block, size: (work.now(text.ref) ?? text.text).length })),
        ...page.sources.filter((source) => source.kind === kind && read.has(source.ref)).map((source) => ({ ref: source.ref, kind, block, size: sourceText(source).length }))];
    });
    /** The nearest text of the same kind that stays, on one side of a text that would go. */
    const beside = (ref: string, step: 1 | -1): string | null => {
      const { kind } = work.textOf.get(ref)!;
      const near = page.texts.filter((text) => text.kind === kind);
      for (let at = near.findIndex((text) => text.ref === ref) + step; at >= 0 && at < near.length; at += step) { const now = work.now(near[at]!.ref); if (now !== null) return now; }
      return null;
    };
    return blocksOf(items, most).map((refs) => {
      const kinds = new Set(items.filter((item) => refs.includes(item.ref)).map((item) => item.kind));
      let room = CLEAN_CALLS.blockChars;
      const context = page.texts.filter((text) => !refs.includes(text.ref) && (kinds.has(text.kind) || text.pointer === "/question"))
        .flatMap((text) => { const now = work.now(text.ref); room -= now?.length ?? 0; return room < 0 || now === null ? [] : [Object.freeze({ ref: text.ref, text: now })]; });
      const gone = refs.filter((ref) => work.decided.get(ref)?.action === "TAKEN_OUT");
      return Object.freeze({ context: Object.freeze(context),
        takenOut: Object.freeze(gone.map((ref) => Object.freeze({ ref, words: work.textOf.get(ref)!.text, before: beside(ref, -1), after: beside(ref, 1) }))),
        texts: Object.freeze(refs.filter((ref) => !gone.includes(ref)).map((ref) => {
          const text = work.textOf.get(ref);
          if (text === undefined) return Object.freeze({ ref, text: sourceText(work.sourceOf(ref)) });
          const now = work.now(ref)!;
          return Object.freeze({ ref, text: now, ...(now === text.text ? {} : { was: text.text }) });
        })) });
    });
  };

  if (input.possiblyIllegal && !PROPOSE_WHEN_POSSIBLY_ILLEGAL) return done("FOR_THE_TEAM");
  if (refusedKinds.size === 0) return done("NOTHING_TO_CHANGE");
  if (page.texts.reduce((sum, text) => sum + text.text.length, 0) + page.sources.reduce((sum, source) => sum + sourceText(source).length, 0) > CLEAN_LIMITS.pageMaxChars) return done("CANNOT");

  // 1. The refused blocks, one after another.
  const items: readonly Item[] = CLEAN_KINDS.filter((kind) => refusedKinds.has(kind)).flatMap((kind) => [
    ...page.texts.filter((text) => text.kind === kind).map((text) => ({ ref: text.ref, kind, block: kind, size: text.text.length })),
    ...page.sources.filter((source) => source.kind === kind).map((source) => ({ ref: source.ref, kind, block: kind, size: sourceText(source).length }))]);
  let askedTwice = false;
  for (const [at, refs] of blocksOf(items, CLEAN_CALLS.proposing).entries()) {
    const key = `propose:${String(at + 1)}`;
    const [texts, sources] = [refs.filter((ref) => work.textOf.has(ref)), refs.filter((ref) => !work.textOf.has(ref))];
    const step = propose(key, texts, sources);
    if (step !== "TAKEN" && step !== "CANNOT") return step;
    if (step === "TAKEN" || askedTwice) continue;
    // One AI's word does not end the work: another company's is asked the same, once for a debate.
    askedTwice = true;
    const second = propose(`${key}:second`, texts, sources, answers.get(key)!.company);
    if (second === "CANNOT") return done("CANNOT");
    if (second !== "TAKEN") return second;
  }
  if (work.heldByThePage()) return done("CANNOT");

  // 2. Everywhere else code found a detail, and what a guard refused.
  const unsure = work.unsure();
  const again = [...work.openRefs(true), ...unsure.texts];
  if (again.length + unsure.sources.length > 0) {
    const step = propose("again:1", again, unsure.sources);
    if (step !== "TAKEN" && step !== "CANNOT") return step;
  }
  const mayGo = page.texts.filter((text) => text.mayGo).length;
  const tooMuchGone = (): boolean => [...work.decided.values()].filter((one) => one.action === "TAKEN_OUT").length > Math.max(1, mayGo * TAKEN_OUT_SHARE_MAX);
  if (tooMuchGone()) return done("CANNOT");

  // 3. The check.
  const first = check("check", Math.min(CLEAN_CALLS.checking, CLEAN_CALLS.most - calls));
  if (first !== "TAKEN") return first;

  // 4. Again for what is still refused, when both calls of a round fit.
  for (let round = 1; round <= CLEAN_CALLS.rounds; round++) {
    const left = work.openRefs(true);
    if (left.length === 0 || calls + CLEAN_CALLS.roundCalls > CLEAN_CALLS.most) break;
    const step = propose(`again:${String(round + 1)}`, left, []);
    if (step !== "TAKEN" && step !== "CANNOT") return step;
    if (tooMuchGone()) return done("CANNOT");
    // A name found only now is looked for on the whole page, and whatever it touches is read before anything is READY.
    if (work.unread().size === 0) break;
    const read = check(`check-again:${String(round)}`, 1);
    if (read !== "TAKEN") return read;
  }
  if (work.heldByThePage()) return done("CANNOT");
  // Nothing goes public unread, whatever the count allowed.
  for (const ref of work.unread()) if (work.textOf.has(ref)) work.decided.set(ref, Object.freeze({ action: "OPEN", why: "NOT_READ", put: null })); else work.dropped.add(ref);
  if (work.openRefs(false).length > 0) return done("INCOMPLETE");
  return done(work.decided.size + work.dropped.size === 0 ? "NOTHING_TO_CHANGE" : "READY");
}

/* ----------------------------------------------------------------- asking */

/** What came of one send. STOP: a money stop, after which nobody is asked. DECLINED: the vendor would not read the text. */
export type CleanSend = Readonly<{ ok: true; text: string }> | Readonly<{ ok: false; why: "NO_ANSWER" | "DECLINED" | "STOP" }>;
/** One AI that can be asked. `company` tells one company's AIs from another's; it is never shown to a person. */
export type CleanAi = Readonly<{ company: string; send: (packet: PromptPacket) => Promise<CleanSend> }>;

/**
 * The order the AIs are asked in. A proposal: as given; a second opinion: another company's first. A check: first the AIs of a company that
 * proposed none of what it reads, so that no company is the only one to read its own words where a second can be reached.
 */
export function cleanAisFor(call: CleanCall, ais: readonly CleanAi[], proposers: ReadonlySet<string>): readonly CleanAi[] {
  const last = call.task === "CHECK" ? proposers : new Set(call.otherThan === undefined ? [] : [call.otherThan]);
  return [...ais.filter((ai) => !last.has(ai.company)), ...ais.filter((ai) => last.has(ai.company))];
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
  const [first, ...others] = cleanAisFor(call, ais, proposers);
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
