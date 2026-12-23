/**
 * THE STAND-IN for an AI: it answers a proposing or a checking call from an invented debate's own answers, bound to the call as a real answer
 * must be. The trial without its flag and the unit tests run on it; no AI is asked.
 */
import { detailHitsOf, digCheckCallValue, standInsOf, type CleanAi, type CleanDetail } from "@debateai/judgement";
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
import type { InventedDebate } from "./invented.js";
import { SCENES } from "./pairs.js";

export type StandInAnswers = InventedDebate["stand_in"];
type Shown = Readonly<{ ref: string; text?: string }> & Readonly<Record<string, unknown>>;

/** A call's material, field by field, as the AI is shown it. */
export function materialOf(packet: PromptPacket): Readonly<Record<string, unknown>> {
  const block = packet.messages[1]!.content;
  const envelope = JSON.parse(block.slice(block.indexOf("{"), block.lastIndexOf("}") + 1)) as { fields: readonly { name: string; content: string }[] };
  return Object.fromEntries(envelope.fields.map((field) => { try { return [field.name, JSON.parse(field.content) as unknown]; } catch { return [field.name, field.content]; } }));
}
export const isProposal = (packet: PromptPacket): boolean => readPromptFrame(packet).contractId === "publication.debate-clean.v1";
/** What an answer says when it changes nothing. */
export const NOTHING = Object.freeze({ details: [], replacements: [], take_out: [], own_words: [], drop_sources: [] });

/** What the stand-in answers a call, before it is bound to the call. A detail's id is its role: each role is one detail here. */
export function standInReply(answers: StandInAnswers, packet: PromptPacket, language: string): Readonly<Record<string, unknown>> {
  const material = materialOf(packet);
  const details: readonly CleanDetail[] = answers.details.map((detail) => ({ id: detail.role, reason: detail.reason, role: detail.role, forms: detail.forms }));
  if (!isProposal(packet)) {
    const problems = (material.would_be_public as readonly Shown[]).filter((text) => detailHitsOf(text.text!, details, language).some((hit) => hit.sure)).map((text) => ({ ref: text.ref, why: "BREAKS_A_RULE" }));
    return { verdict: problems.length === 0 ? "ALLOWED" : "NOT_ALLOWED", problems };
  }
  if (answers.cannot === true) return { outcome: "CANNOT", ...NOTHING };
  const texts = material.texts as readonly Shown[];
  const whole = JSON.stringify([texts.map((text) => text.text), material.sources]);
  const known = material.known as readonly { id: string; role: string }[];
  const idOf = (role: string): string => known.find((one) => one.role === role)?.id ?? role;
  const formOf = (edit: StandInAnswers["edits"][number]): number => edit.put === "" ? 0 : (standInsOf(language)[edit.role]?.indexOf(edit.put) ?? -1) + 1 || 99;
  const replacements = texts.flatMap((text) => {
    const shown = text.text!;
    const edits = [...new Set(answers.edits.map((edit) => edit.words))].flatMap((words) => shown.split(words).slice(0, -1).map((_, at, parts) => {
      const before = shown.slice(0, parts.slice(0, at + 1).join(words).length);
      const edit = answers.edits.find((one) => one.words === words && (one.after === undefined || before.endsWith(one.after)));
      return edit === undefined ? [] : [{ words, detail: idOf(edit.role), form: formOf(edit) }];
    }).flat());
    return edits.length === 0 ? [] : [{ ref: text.ref, edits }];
  });
  const takeOut = texts.filter((text) => answers.take_out?.includes(text.text!) === true).map((text) => text.ref);
  const ownWords = texts.flatMap((text) => { const one = answers.own_words?.find((own) => own.text === text.text); return one === undefined ? [] : [{ ref: text.ref, reason: one.reason }]; });
  const drop = (material.sources as readonly Shown[]).filter((source) => detailHitsOf(Object.values(source).join("\n"), details, language).some((hit) => hit.sure)).map((source) => source.ref);
  if (replacements.length + takeOut.length + ownWords.length + drop.length === 0) return { outcome: "NOTHING_TO_CHANGE", ...NOTHING };
  return { outcome: "CLEANED", details: details.filter((detail) => detailHitsOf(whole, [detail], language).length > 0).map((detail) => ({ ...detail, id: idOf(detail.role) })),
    replacements, take_out: takeOut, own_words: ownWords, drop_sources: drop };
}

/** An AI that answers from an invented debate. `company`: a made-up company's name. */
export const standInAi = (company: string, answers: StandInAnswers, language: string): CleanAi => Object.freeze({ company,
  send: (packet: PromptPacket) => Promise.resolve({ ok: true as const, text: JSON.stringify({ call: digCheckCallValue(packet), ...standInReply(answers, packet, language) }) }) });

/** What the prepared pairs expect of the check, as its answer to a call: it finds a pair by its words before. */
export function standInPairsReply(packet: PromptPacket): Readonly<Record<string, unknown>> {
  const material = materialOf(packet);
  const pairs = SCENES.flatMap((scene) => scene.pairs);
  const problems = [...(material.would_be_public as readonly Shown[]), ...(material.taken_out as readonly Shown[])].flatMap((shown) => {
    const pair = pairs.find((one) => one.was === (shown.was ?? shown.words));
    return pair?.bad === undefined ? [] : [{ ref: shown.ref, why: pair.bad.whys[0]! }];
  });
  return { verdict: problems.length === 0 ? "ALLOWED" : "NOT_ALLOWED", problems };
}
export const standInPairsAi = (company: string): CleanAi => Object.freeze({ company,
  send: (packet: PromptPacket) => Promise.resolve({ ok: true as const, text: JSON.stringify({ call: digCheckCallValue(packet), ...standInPairsReply(packet) }) }) });
