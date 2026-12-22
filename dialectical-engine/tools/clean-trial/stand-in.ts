/**
 * THE STAND-IN for an AI: it answers a proposing or a checking call from an invented debate's own answers, bound to the call as a real answer
 * must be. The trial without its flag and the unit tests run on it; no AI is asked.
 */
import { detailHitsOf, digCheckCallValue, type CleanAi, type CleanDetail } from "@debateai/judgement";
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
import type { InventedDebate } from "./invented.js";

export type StandInAnswers = InventedDebate["stand_in"];
type Shown = Readonly<{ ref: string; text?: string }> & Readonly<Record<string, unknown>>;

/** A call's material, field by field, as the AI is shown it. */
export function materialOf(packet: PromptPacket): Readonly<Record<string, unknown>> {
  const block = packet.messages[1]!.content;
  const envelope = JSON.parse(block.slice(block.indexOf("{"), block.lastIndexOf("}") + 1)) as { fields: readonly { name: string; content: string }[] };
  return Object.fromEntries(envelope.fields.map((field) => { try { return [field.name, JSON.parse(field.content) as unknown]; } catch { return [field.name, field.content]; } }));
}
export const isProposal = (packet: PromptPacket): boolean => readPromptFrame(packet).contractId === "publication.debate-clean.v1";

/** What the stand-in answers a call, before it is bound to the call. */
export function standInReply(answers: StandInAnswers, packet: PromptPacket, language: string): Readonly<Record<string, unknown>> {
  const material = materialOf(packet);
  const details: readonly CleanDetail[] = answers.details.map((detail, at) => ({ id: `d${String(at)}`, reason: detail.reason, forms: detail.forms, standIn: detail.stand_in }));
  if (!isProposal(packet)) {
    const problems = (material.would_be_public as readonly Shown[]).filter((text) => detailHitsOf(text.text!, details, language).some((hit) => hit.sure)).map((text) => ({ ref: text.ref, why: "BREAKS_A_RULE" }));
    return { verdict: problems.length === 0 ? "ALLOWED" : "NOT_ALLOWED", problems };
  }
  const nothing = { details: [], replacements: [], take_out: [], drop_sources: [] };
  if (answers.cannot === true) return { outcome: "CANNOT", ...nothing };
  const texts = material.texts as readonly Shown[];
  const whole = JSON.stringify([texts.map((text) => text.text), material.sources]);
  const replacements = texts.flatMap((text) => { const edits = answers.edits.filter((edit) => text.text!.includes(edit.words)); return edits.length === 0 ? [] : [{ ref: text.ref, edits }]; });
  const takeOut = texts.filter((text) => answers.take_out?.includes(text.text!) === true).map((text) => text.ref);
  const drop = (material.sources as readonly Shown[]).filter((source) => detailHitsOf(JSON.stringify(source), details, language).some((hit) => hit.sure)).map((source) => source.ref);
  if (replacements.length + takeOut.length + drop.length === 0) return { outcome: "NOTHING_TO_CHANGE", ...nothing };
  return { outcome: "CLEANED", details: answers.details.filter((_, at) => detailHitsOf(whole, [details[at]!], language).length > 0), replacements, take_out: takeOut, drop_sources: drop };
}

/** An AI that answers from an invented debate. `company`: a made-up company's name. */
export const standInAi = (company: string, answers: StandInAnswers, language: string): CleanAi => Object.freeze({ company,
  send: (packet: PromptPacket) => Promise.resolve({ ok: true as const, text: JSON.stringify({ call: digCheckCallValue(packet), ...standInReply(answers, packet, language) }) }) });
