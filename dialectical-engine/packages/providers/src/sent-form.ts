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
import { MACHINE_FIELD_NAMES, assertFramedPrompt } from "./prompt-frame.js";

/** A reference that does not stand as a whole JSON text inside a material block. */
export const PROVIDER_PAGE_TEXT_UNPLACED = "PROVIDER_PAGE_TEXT_UNPLACED" as const;
/** A sent form that is not the recorded packet with only its material filled in. */
export const PROVIDER_SENT_FORM_INVALID = "PROVIDER_SENT_FORM_INVALID" as const;
/** A sent form at or over the call's input line (`ProviderCallRequest.sentInputTokensBelow`). */
export const PROVIDER_SENT_INPUT_OVER_LIMIT = "PROVIDER_SENT_INPUT_OVER_LIMIT" as const;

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
  let writtenBlock: boolean | undefined;
  const standsBefore = (at: number, head: string): boolean => at >= head.length && content.startsWith(head, at - head.length);
  const isFieldContent = (at: number): boolean => !(writtenBlock ??= isWrittenMaterialBlock(content))
    || (standsBefore(at, FIELD_CONTENT_KEY) && !MACHINE_FIELD_HEADS.some((head) => standsBefore(at, head)));
  const places: { at: number; end: number; written: string }[] = [];
  for (const [ref, text] of texts) {
    for (let level = 0; level < PASSAGE_ESCAPE_LEVELS; level += 1) {
      const whole = escapedTimes(JSON.stringify(text), level);
      const written = escapedTimes(JSON.stringify(ref), level);
      for (let at = content.indexOf(whole); at >= 0; at = content.indexOf(whole, at + 1)) {
        if (content[at - 1] !== "\\" && (level > 0 || isFieldContent(at))) places.push({ at, end: at + whole.length, written });
      }
    }
  }
  if (places.length === 0) return content;
  // Places of one length are taken from the start; one place found for two references (a text named twice) keeps the first.
  places.sort((one, other) => (other.end - other.at) - (one.end - one.at) || one.at - other.at);
  const covered = new Uint8Array(content.length);
  const taken = places.filter((place) => {
    if (covered[place.at] === 1 || covered[place.end - 1] === 1) return false;
    covered.fill(1, place.at, place.end);
    return true;
  });
  taken.sort((one, other) => one.at - other.at);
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

/** The packet with only `texts` put back to their references, the same object when none stands in it. */
function packetNaming(packet: PromptPacket, texts: readonly (readonly [string, string])[]): PromptPacket {
  let changed = false;
  const messages = packet.messages.map((message) => {
    if (message.role !== "user") return message;
    const content = withPassageRefs(message.content, texts);
    if (content === message.content) return message;
    changed = true;
    return Object.freeze({ role: message.role, content });
  });
  return changed ? Object.freeze({ messages: Object.freeze(messages) }) : packet;
}

/** Whether filling `named` into `recorded` gives back `packet` byte for byte. */
function fillsBack(packet: PromptPacket, recorded: PromptPacket, named: ReadonlyMap<string, string>): boolean {
  try {
    const again = packetWithPageTexts(recorded, named);
    return again.messages.every((message, index) => message.content === packet.messages[index]!.content);
  } catch (error) {
    if (error instanceof TypedDomainError && error.code === PROVIDER_PAGE_TEXT_UNPLACED) return false;
    throw error;
  }
}

/** What `packetWithExactPassageRefs` makes of a packet. */
export type PassageRecordedForm = Readonly<{
  /** The packet as the record may keep it. */
  packet: PromptPacket;
  /** The texts the recorded form names by reference, in the order the sent form fills them back (`packetWithPageTexts`). */
  named: ReadonlyMap<string, string>;
  /** How many texts still stand whole in the recorded form because their swap could not be made exact. */
  leftIn: number;
  /** The refusal the swap of every text at once gave, when it gave one; null when every swap was exact. */
  refused: typeof PROVIDER_PAGE_TEXT_UNPLACED | typeof PROVIDER_SENT_FORM_INVALID | null;
}>;

/**
 * The recorded form, never refused. When every text's swap is exact this is `packetWithPassageRefs` and fills back with every text,
 * byte for byte as it always was. When it is refused (PROVIDER_PAGE_TEXT_UNPLACED or PROVIDER_SENT_FORM_INVALID: what is left of
 * that is a text holding another text's reference name), the texts are taken one at a time instead and a text whose swap cannot be
 * made exact stays in the recorded form as it is, so the call still goes out. The owner chose this: our bookkeeping must not end
 * work a person paid for, and a text left in stays only in that call's record, which goes when the debate is deleted.
 *
 * One at a time: the texts that stand in the packet, by reference name (so the answer never depends on the order they are held in).
 * First each alone: a text whose swap alone fills back exactly is a candidate (one whose reference name stands elsewhere in the
 * packet never is). Then all candidates together; when that still does not fill back exactly, they are added one by one, each kept
 * only when the packet still fills back with it. The sent form fills back the texts in `named` only, in that order, so a reference
 * name inside a text left in is never touched. The same packet and texts always give the same form, on a retry and on a continued
 * copy alike.
 */
export function packetWithExactPassageRefs(packet: PromptPacket, texts: ReadonlyMap<string, string>): PassageRecordedForm {
  let refused: PassageRecordedForm["refused"];
  try {
    return Object.freeze({ packet: packetWithPassageRefs(packet, texts), named: texts, leftIn: 0, refused: null });
  } catch (error) {
    if (!(error instanceof TypedDomainError) || (error.code !== PROVIDER_PAGE_TEXT_UNPLACED && error.code !== PROVIDER_SENT_FORM_INVALID)) {
      throw error;
    }
    refused = error.code;
  }
  const standing = [...texts]
    .filter(([, text]) => text !== "")
    .sort(([one], [other]) => (one < other ? -1 : one > other ? 1 : 0))
    .filter((entry) => packetNaming(packet, [entry]) !== packet);
  const alone = standing.filter((entry) => fillsBack(packet, packetNaming(packet, [entry]), new Map([entry])));
  let named = new Map(alone);
  let recorded = packetNaming(packet, alone);
  if (!fillsBack(packet, recorded, named)) {
    named = new Map();
    recorded = packet;
    for (const entry of alone) {
      const trial = new Map([...named, entry]);
      const trialRecorded = packetNaming(packet, [...trial]);
      if (!fillsBack(packet, trialRecorded, trial)) continue;
      named = trial;
      recorded = trialRecorded;
    }
  }
  const leftIn = standing.filter((entry) => !named.has(entry[0]) && packetNaming(recorded, [entry]) !== recorded).length;
  return Object.freeze({ packet: recorded, named, leftIn, refused });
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
