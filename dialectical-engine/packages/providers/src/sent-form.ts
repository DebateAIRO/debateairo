// packages/providers/src/sent-form.ts
/**
 * THE SENT FORM (Perplexity plan 2026-10-30, task W3-0; the owner's privacy rows: a page's text is never copied into the
 * records of the AI calls, it lives only in its own encrypted store, migration 0132).
 *
 * Plain words: a call that carries web pages has two forms. The RECORDED form names each page by a reference
 * (`webPageTextRef`, packages/db/src/web-evidence.ts): it is what `ledger.call_prompt` keeps and what a resumed run
 * replays. The SENT form has the page texts filled in, and only the vendor ever gets it. The gateway (./index.ts) makes
 * the sent form from the recorded one just before each POST (`ProviderCallRequest.vendorPacketOf`), checks it here,
 * measures its guards on it, and then forgets it: it is never stored, logged or put in an error.
 *
 * The two rules every sent form follows:
 * - `packetWithPageTexts` fills the texts in. A reference stands in a material block as a whole JSON text (`"<ref>"`),
 *   at whatever escape level the material put it (a field's content is JSON inside the block's own JSON). Each one is
 *   replaced by its text written at that same level, so the block reads back as the same JSON with the texts in it. A
 *   reference anywhere else (the instructions, the AI's own earlier answer), or not standing as a whole text, is refused.
 * - `assertSentForm` holds the sent form to the recorded one: the same turns, the instructions and any answer turn byte
 *   for byte, and the door (`assertFramedPrompt`) passed again with the same fence, canary and contract, so a page text
 *   can never close or forge the frame it was put into.
 */
import { TypedDomainError } from "@debateai/kernel";
import type { PromptPacket } from "./index.js";
import { MACHINE_FIELD_NAMES, PROMPT_DOOR_REFUSALS, assertFramedPrompt } from "./prompt-frame.js";

/** A reference that does not stand as a whole JSON text inside a material block. */
export const PROVIDER_PAGE_TEXT_UNPLACED = "PROVIDER_PAGE_TEXT_UNPLACED" as const;
/** A sent form that is not the recorded packet with only its material filled in. */
export const PROVIDER_SENT_FORM_INVALID = "PROVIDER_SENT_FORM_INVALID" as const;
/** A sent form at or over the call's input line (`ProviderCallRequest.sentInputTokensBelow`). */
export const PROVIDER_SENT_INPUT_OVER_LIMIT = "PROVIDER_SENT_INPUT_OVER_LIMIT" as const;
/**
 * The refusals of our own prompt checks, the only ones whose prompt is kept (`ProviderCallRequest.refusedPromptRecord`): a page
 * reference that cannot be placed, a sent form that is not the recorded one, the call's input line, the frame's door (also run on
 * the sent form), and a passage swap's round trip (`packetWithPassageRefs`), which raises the first two; the runner's passage record
 * swaps with `packetWithExactPassageRefs`, which never refuses. A step's own throw inside the sent form (a page
 * whose text was wiped, a database or lease fault) is no refusal of a prompt, and keeps nothing.
 */
export const PROMPT_CHECK_REFUSALS: ReadonlySet<string> = new Set([PROVIDER_PAGE_TEXT_UNPLACED, PROVIDER_SENT_FORM_INVALID,
  PROVIDER_SENT_INPUT_OVER_LIMIT, ...PROMPT_DOOR_REFUSALS]);

/** The deepest a material text stands: a JSON text in a field's JSON in a list's JSON in the block's own. */
const PASSAGE_ESCAPE_LEVELS = 4;
/** The name of a whole saved reply (`webReplyTextRef`, packages/db passage-retention.ts): the one reference an answer turn may be. */
const WHOLE_REPLY_REF = /^web-reply-text:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** One escape level more: how a JSON text's characters stand inside another JSON text. */
const escapedOnce = (text: string): string => JSON.stringify(text).slice(1, -1);
function escapedTimes(text: string, times: number): string {
  let escaped = text;
  for (let level = 0; level < times; level += 1) escaped = escapedOnce(escaped);
  return escaped;
}

const unplaced = (): TypedDomainError =>
  new TypedDomainError(PROVIDER_PAGE_TEXT_UNPLACED, "A page reference stands only as a whole text inside a material block");

/** What stands right before a field's content in a material block as the frame writes it. */
const FIELD_CONTENT_KEY = "\"content\":";
/** What stands right before the content of a field the program writes for itself, as every writer of one writes it. */
const MACHINE_FIELD_HEADS = MACHINE_FIELD_NAMES.map((name) => `{"name":${JSON.stringify(name)},${FIELD_CONTENT_KEY}`);

/** Whether `content` is the fence, one line of `JSON.stringify` output, and the fence again: a block as the frame writes it. */
function isWrittenMaterialBlock(content: string): boolean {
  const lines = content.split("\n");
  if (lines.length !== 3 || lines[0] !== lines[2]) return false;
  try {
    return JSON.stringify(JSON.parse(lines[1]!)) === lines[1];
  } catch {
    return false;
  }
}

/** `content` with every whole-text `ref` replaced by `text`, each written at the escape level its reference stood at. */
function withText(content: string, ref: string, text: string): string {
  let written = "";
  let from = 0;
  for (let at = content.indexOf(ref); at >= 0; at = content.indexOf(ref, from)) {
    // At level L a quote stands as 2^L - 1 backslashes and the quote; the reference needs the same before and after.
    const quoteAt = at - 1;
    if (content[quoteAt] !== "\"") throw unplaced();
    let slashes = 0;
    while (quoteAt - 1 - slashes >= 0 && content[quoteAt - 1 - slashes] === "\\") slashes += 1;
    const level = Math.log2(slashes + 1);
    const closing = `${"\\".repeat(slashes)}"`;
    const end = at + ref.length;
    if (!Number.isInteger(level) || content.slice(end, end + closing.length) !== closing) throw unplaced();
    written += content.slice(from, quoteAt - slashes) + escapedTimes(JSON.stringify(text), level);
    from = end + closing.length;
  }
  return written + content.slice(from);
}

/**
 * The packet with each reference in `texts` (reference to text) filled in. A reference the packet does not hold is
 * skipped; a packet holding none comes back as it is. A reference is plain characters only (no quote, backslash or
 * control character), so it reads the same at every escape level.
 */
export function packetWithPageTexts(packet: PromptPacket, texts: ReadonlyMap<string, string>): PromptPacket {
  for (const [ref, text] of texts) {
    if (typeof ref !== "string" || ref === "" || /["\\\u0000-\u001f]/u.test(ref) || typeof text !== "string") {
      throw new TypeError("PROVIDER_PAGE_TEXT_REF_INVALID");
    }
  }
  const held = [...texts.keys()].filter((ref) => packet.messages.some((message) => message.content.includes(ref)));
  if (held.length === 0) return packet;
  return Object.freeze({
    messages: Object.freeze(packet.messages.map((message) => {
      let content = message.content;
      for (const ref of held) {
        if (!content.includes(ref)) continue;
        // R22: the AI's own earlier answer as a follow-up hands it back: its whole turn names the reply, and nothing else.
        if (message.role === "assistant" && content === ref && WHOLE_REPLY_REF.test(ref)) {
          content = texts.get(ref)!;
          break;
        }
        if (message.role !== "user") throw unplaced();
        content = withText(content, ref, texts.get(ref)!);
      }
      return content === message.content ? message : Object.freeze({ role: message.role, content });
    }))
  });
}

/**
 * `content` with each place where one of `texts` stands as a whole JSON text written as its reference at the same level.
 *
 * At level L a text is written as `whole`: 2^L - 1 backslashes and a quotation mark, the text's characters, and the same
 * run again. A place counts only when the character before its opening run is not a backslash: then the opening mark
 * stands at level L, and `withText` reads the reference back at level L. Otherwise the mark is an escaped one inside a
 * longer text (a value ending with a quotation mark, or a passage quoting another) and the place stays as it is. The
 * closing run needs no check: what stands before the closing mark is inside `whole`, the same at every place. Places are
 * found in the content as built, not as partly rewritten, where a reference just before a place would hide the backslash
 * that refuses it.
 *
 * Places may overlap: a short text can stand whole inside a longer text's place, and two places in free prose can share a
 * quotation mark. Longer places are taken first and a place overlapping a taken one stays, so a long passage goes on
 * record whole rather than as its words around a shorter passage's reference. Taken places share no character, so filling
 * one back never changes what stands around another. A taken place is at least as long as any later one, so if they
 * overlap it covers the later one's first or last character: only those two are checked.
 *
 * Only a field's content is material; the block's own words are not. Every user turn the door lets through is one
 * material block, and the frame writes each one (`renderMaterialBlock`, for the first block, a re-ask's, a patch's and a
 * revision's alike) as the fence, the envelope as one line of `JSON.stringify` output, and the fence again:
 * `{"format":…,"frame":…,"fields":[{"name":…,"content":…},…]}`. A JSON text at level 0 there is a key, one of the
 * frame's two fixed values, a field's name or a field's content, and only a field's content has `"content":` right before
 * its opening mark. So in such a block a level-0 place counts only there, and it is then that field's whole content. A
 * field the program writes for itself (`MACHINE_FIELD_NAMES`: a refusal's code, path, limit or reason, the reply form) is
 * not material either: the door and the full re-ask read it back to the letter, so its content is never taken. Every
 * writer writes one as `{"name":…,"content":…}`, and its content holds no quotation mark, so no deeper place stands in
 * it. Level 1 and deeper need no rule of their own: every quotation mark of such a place is escaped, so it lies inside
 * one JSON text of the block, a text holding a backslash, and only a field's content can (the keys and fixed values are
 * plain words, and a field's name is a code name the door holds to lowercase letters, digits and underscores). A user
 * turn not written that way (not three lines, or a middle line `JSON.stringify` would not write) keeps the backslash rule
 * alone: no builder writes one, the door refuses it unless it is a block spelled with other spacing, and there taking a
 * place is what keeps a passage out of the record.
 */
function withPassageRefs(content: string, texts: readonly (readonly [string, string])[]): string {
  return withPlaces(content, takenPlaces(passagePlaces(content, texts)));
}

/** One place a passage stands whole in a content: where, how long, the reference written at its level, and which reference. */
type PassagePlace = Readonly<{ at: number; end: number; written: string; ref: string }>;

/** Every place where one of `texts` stands as a whole JSON text in `content`, as `withPassageRefs` counts one, in the order found. */
function passagePlaces(content: string, texts: readonly (readonly [string, string])[]): PassagePlace[] {
  let writtenBlock: boolean | undefined;
  const standsBefore = (at: number, head: string): boolean => at >= head.length && content.startsWith(head, at - head.length);
  const isFieldContent = (at: number): boolean => !(writtenBlock ??= isWrittenMaterialBlock(content))
    || (standsBefore(at, FIELD_CONTENT_KEY) && !MACHINE_FIELD_HEADS.some((head) => standsBefore(at, head)));
  const places: PassagePlace[] = [];
  for (const [ref, text] of texts) {
    for (let level = 0; level < PASSAGE_ESCAPE_LEVELS; level += 1) {
      const whole = escapedTimes(JSON.stringify(text), level);
      const written = escapedTimes(JSON.stringify(ref), level);
      for (let at = content.indexOf(whole); at >= 0; at = content.indexOf(whole, at + 1)) {
        if (content[at - 1] !== "\\" && (level > 0 || isFieldContent(at))) places.push({ at, end: at + whole.length, written, ref });
      }
    }
  }
  return places;
}

/**
 * The places taken: longer places first, places of one length from the start; one place found for two references (a text named
 * twice) keeps the first found; a place overlapping a taken one stays. In the order they stand.
 */
function takenPlaces(found: readonly PassagePlace[]): PassagePlace[] {
  if (found.length === 0) return [];
  const places = [...found].sort((one, other) => (other.end - other.at) - (one.end - one.at) || one.at - other.at);
  const covered = new Uint8Array(places.reduce((most, place) => Math.max(most, place.end), 0));
  const taken = places.filter((place) => {
    if (covered[place.at] === 1 || covered[place.end - 1] === 1) return false;
    covered.fill(1, place.at, place.end);
    return true;
  });
  return taken.sort((one, other) => one.at - other.at);
}

/** `content` with each taken place written as its reference. */
function withPlaces(content: string, taken: readonly PassagePlace[]): string {
  if (taken.length === 0) return content;
  let recorded = "";
  let from = 0;
  for (const place of taken) {
    recorded += content.slice(from, place.at) + place.written;
    from = place.end;
  }
  return recorded + content.slice(from);
}

/**
 * R22 (plan 2026-10-31 decisions 6, 7): the other way round. The packet with every whole-text occurrence of each text put
 * back to its reference, in the user turns, at whatever escape level it stands: what `ledger.call_prompt` may keep of a
 * prompt built over real passages (the frame is built over the texts, so the fence is checked against them). The sent form
 * is `packetWithPageTexts(recorded, texts)`, and it must give back `packet` byte for byte, or nothing is sent
 * (PROVIDER_SENT_FORM_INVALID: the refusal names no content). A text that stands only inside a longer one stays: it is the
 * longer text's writer's own words. An empty text is never put on record by a reference: there is nothing in it to keep
 * out of the record. A packet holding none comes back as it is, the same object.
 */
export function packetWithPassageRefs(packet: PromptPacket, texts: ReadonlyMap<string, string>): PromptPacket {
  const swapped = [...texts].filter(([, text]) => text !== "");
  let changed = false;
  const messages = packet.messages.map((message) => {
    if (message.role !== "user") return message;
    const content = withPassageRefs(message.content, swapped);
    if (content === message.content) return message;
    changed = true;
    return Object.freeze({ role: message.role, content });
  });
  if (!changed) return packet;
  const recorded: PromptPacket = Object.freeze({ messages: Object.freeze(messages) });
  const again = packetWithPageTexts(recorded, texts);
  if (again.messages.some((message, index) => message.content !== packet.messages[index]!.content)) {
    throw new TypedDomainError(PROVIDER_SENT_FORM_INVALID, "A recorded form must give back the packet it names");
  }
  return recorded;
}

/** What a passage reference starts with before its own id (`web-extract-text:`), for finding every held reference in one pass. */
function referenceHeadOf(ref: string): string {
  const colon = ref.indexOf(":");
  return colon > 0 ? ref.slice(0, colon + 1) : ref;
}

/** One place a held reference stands as a whole JSON text: from its opening run to its closing one, its text and its level. */
type ReferencePlace = Readonly<{ start: number; end: number; text: string; level: number }>;

/**
 * Every place where a reference of `texts` stands as a whole JSON text in `content`, at whatever escape level, found in the content
 * as it is, in the order they stand. A reference name that does not stand as a whole text (inside a longer text) is not a place.
 * References are found by what they start with, so the cost is one scan of the content per kind of reference, however many are held.
 */
function wholeReferencePlaces(content: string, texts: ReadonlyMap<string, string>): ReferencePlace[] {
  const lengthsByHead = new Map<string, Set<number>>();
  for (const ref of texts.keys()) {
    const head = referenceHeadOf(ref);
    const lengths = lengthsByHead.get(head) ?? new Set<number>();
    lengths.add(ref.length);
    lengthsByHead.set(head, lengths);
  }
  const places: ReferencePlace[] = [];
  for (const [head, lengths] of lengthsByHead) {
    for (let at = content.indexOf(head); at >= 0; at = content.indexOf(head, at + 1)) {
      for (const length of lengths) {
        const text = texts.get(content.slice(at, at + length));
        if (text === undefined) continue;
        // At level L a quote stands as 2^L - 1 backslashes and the quote; the reference needs the same before and after.
        const quoteAt = at - 1;
        if (content[quoteAt] !== "\"") break;
        let slashes = 0;
        while (quoteAt - 1 - slashes >= 0 && content[quoteAt - 1 - slashes] === "\\") slashes += 1;
        const level = Math.log2(slashes + 1);
        const closing = `${"\\".repeat(slashes)}"`;
        const end = at + length;
        if (Number.isInteger(level) && content.slice(end, end + closing.length) === closing) {
          places.push({ start: quoteAt - slashes, end: end + closing.length, text, level });
        }
        break;
      }
    }
  }
  return places.sort((one, other) => one.start - other.start);
}

/**
 * THE SENT FORM OF A RECORDED PASSAGE PACKET: every held reference that stands as a whole JSON text in a user turn is replaced by its
 * text, written at the level the reference stood at, in one pass over the turn as recorded, so a text put in is never read again for
 * references and the order the texts are held in never matters. A reference name standing inside a longer text is that text's own
 * words and stays. Other turns are not touched. A packet holding none comes back as it is, the same object. This is how a packet
 * that already holds references (a resent lost send, a follow-up built on a recorded packet) gets every quote back, not only the
 * ones its own swap took.
 */
export function packetWithPassageTexts(packet: PromptPacket, texts: ReadonlyMap<string, string>): PromptPacket {
  return filledPassages(packet, texts, null);
}

/**
 * `packetWithPassageTexts`, leaving a reference that stands inside one of `inside`'s places of its turn (a passage's own words, in a
 * packet as built) as it is. Null: no such places.
 */
function filledPassages(packet: PromptPacket, texts: ReadonlyMap<string, string>, inside: readonly (readonly PassagePlace[])[] | null): PromptPacket {
  if (texts.size === 0) return packet;
  let changed = false;
  const messages = packet.messages.map((message, index) => {
    if (message.role !== "user") return message;
    const within = inside?.[index] ?? [];
    const places = wholeReferencePlaces(message.content, texts)
      .filter((place) => !within.some((passage) => passage.at <= place.start && place.end <= passage.end));
    if (places.length === 0) return message;
    let content = "";
    let from = 0;
    for (const place of places) {
      content += message.content.slice(from, place.start) + escapedTimes(JSON.stringify(place.text), place.level);
      from = place.end;
    }
    changed = true;
    return Object.freeze({ role: message.role, content: content + message.content.slice(from) });
  });
  return changed ? Object.freeze({ messages: Object.freeze(messages) }) : packet;
}

/** Whether two packets carry the same turns, byte for byte. */
function sameTurns(one: PromptPacket, other: PromptPacket): boolean {
  return one === other || (one.messages.length === other.messages.length
    && one.messages.every((message, index) => message.role === other.messages[index]!.role && message.content === other.messages[index]!.content));
}

/** What `packetWithExactPassageRefs` makes of a packet. */
export type PassageRecordedForm = Readonly<{
  /** The packet as the record may keep it; its sent form is `packetWithPassageTexts(packet, texts)`. */
  packet: PromptPacket;
  /** How many texts still stand whole in the recorded form because their swap could not be made exact. */
  leftIn: number;
  /** PROVIDER_SENT_FORM_INVALID when swapping every text at once would not give the packet back; null when every swap was exact. */
  refused: typeof PROVIDER_SENT_FORM_INVALID | null;
}>;

const byReference = ([one]: readonly [string, string], [other]: readonly [string, string]): number => (one < other ? -1 : one > other ? 1 : 0);

/**
 * The recorded form, never refused. The vendor must get the packet as built with every held reference in it filled back
 * (`packetWithPassageTexts`, leaving a reference name that stands inside a passage's own words as those words): for a packet built over
 * the texts that is the packet itself; for a resent lost send, which already holds references, the packet as first sent. Every text is swapped for its reference where it stands whole, as `packetWithPassageRefs`
 * swaps it, and when the sent form of that gives the vendor's packet back, that is the form. Otherwise (what is left of that: a text
 * holding another text's reference name as a whole text) the texts are taken one at a time and a text whose swap cannot be made exact
 * stays in the recorded form as it is, so the call still goes out. The owner chose this: our bookkeeping must not end work a person
 * paid for, and a text left in stays only in that call's record, which goes when the debate is deleted.
 *
 * Independent of the order the texts are held in: every text is looked for in the order of its reference name, so where one place
 * stands for two references (two texts that are the same words) the one named first is recorded, and the sent form never depends on
 * an order. For a packet with no two held texts of the same words this is exactly `packetWithPassageRefs`.
 *
 * One at a time: the texts that stand in the packet, by reference name. First every one but one, each left out in turn: the first
 * that gives the vendor's packet back is the form, with that one text left in. Otherwise they are added one by one from none, each
 * kept only when the packet still comes back with it. Every place is found once, in one scan per text and level, and each try only
 * writes the taken places and fills the result back (one scan per kind of reference), so a packet holding k standing texts out of n
 * held costs one search for n texts and at most 2k + 1 writes and fills, never a search per try.
 */
export function packetWithExactPassageRefs(packet: PromptPacket, texts: ReadonlyMap<string, string>): PassageRecordedForm {
  const entries = [...texts].filter(([, text]) => text !== "").sort(byReference);
  const found = packet.messages.map((message) => (message.role === "user" ? passagePlaces(message.content, entries) : []));
  // A reference standing inside a passage's own words is those words, never one to fill (`filledPassages`).
  const expanded = filledPassages(packet, texts, found);
  /** The packet with the places of `refs` (null: every text) taken, the same object when none is. */
  const recordedWith = (refs: ReadonlySet<string> | null): PromptPacket => {
    let changed = false;
    const messages = packet.messages.map((message, index) => {
      const places = found[index]!;
      if (places.length === 0) return message;
      const content = withPlaces(message.content, takenPlaces(refs === null ? places : places.filter((place) => refs.has(place.ref))));
      if (content === message.content) return message;
      changed = true;
      return Object.freeze({ role: message.role, content });
    });
    return changed ? Object.freeze({ messages: Object.freeze(messages) }) : packet;
  };
  const givesBack = (recorded: PromptPacket): boolean => sameTurns(packetWithPassageTexts(recorded, texts), expanded);
  const all = recordedWith(null);
  if (givesBack(all)) return Object.freeze({ packet: all, leftIn: 0, refused: null });
  const standing = [...new Set(found.flat().map((place) => place.ref))].sort();
  // First every quote but one, each in turn: the usual case leaves one quote in.
  for (const out of standing) {
    const kept = new Set(standing.filter((ref) => ref !== out));
    const recorded = recordedWith(kept);
    if (givesBack(recorded)) return Object.freeze({ packet: recorded, leftIn: 1, refused: PROVIDER_SENT_FORM_INVALID });
  }
  // Then one at a time from none, each kept only when the packet still comes back with it.
  let kept = new Set<string>();
  let recorded = packet;
  for (const ref of standing) {
    const trial = new Set([...kept, ref]);
    const trialRecorded = recordedWith(trial);
    if (!givesBack(trialRecorded)) continue;
    kept = trial;
    recorded = trialRecorded;
  }
  const leftIn = standing.filter((ref) => !kept.has(ref)
    && recorded.messages.some((message) => message.role === "user" && passagePlaces(message.content, [[ref, texts.get(ref)!]]).length > 0)).length;
  return Object.freeze({ packet: recorded, leftIn, refused: PROVIDER_SENT_FORM_INVALID });
}

/**
 * Refuses a sent form that is not `recorded` with only its material blocks changed: the same number of turns, each with
 * the same role, every non-user turn byte for byte, and the door passed again with the same fence, canary and contract
 * (the door's own refusal, such as PROMPT_FRAME_FENCE_FORGED, passes through). The refusal names no content.
 */
export function assertSentForm(recorded: PromptPacket, sent: PromptPacket): void {
  if (sent === recorded) return;
  const invalid = (): TypedDomainError => new TypedDomainError(PROVIDER_SENT_FORM_INVALID,
    "The packet as sent must be the recorded packet with only its material filled in");
  if (typeof sent !== "object" || sent === null || !Array.isArray(sent.messages)
    || sent.messages.length !== recorded.messages.length) throw invalid();
  for (const [index, message] of recorded.messages.entries()) {
    const other = sent.messages[index];
    if (other === undefined || other.role !== message.role || typeof other.content !== "string"
      || (message.role !== "user" && other.content !== message.content
        && !(message.role === "assistant" && WHOLE_REPLY_REF.test(message.content)))) throw invalid();
  }
  const before = assertFramedPrompt(recorded);
  const after = assertFramedPrompt(sent);
  if (after.fence !== before.fence || after.canary !== before.canary || after.contractId !== before.contractId) throw invalid();
}
