// apps/runner/src/passage-record.ts
/**
 * PASSAGES OUT OF THE CALL RECORDS (plan 2026-10-31 decisions 6 and 7; migration 0139).
 *
 * Plain words: the AI call records are append-only and replay exactly, so a passage must never enter them, or it could never
 * be deleted. Every prompt of a debate that carries a checked extract (a leg's pack, a reviewer's, grader's, judge's, writer's
 * or storyteller's cited extract, a rewrite's sources) is built over the real text, so the fence is checked against it, and
 * is RECORDED with `webExtractTextRef(extractId)` in its place; only the vendor gets the text (`vendorPacketOf`).
 *
 * The one place: `passageRecordedRequest`, at the bottom of every call of every lane (`createPostgresProviderGateway`), so no
 * prompt builder can forget it; and the replay book's fingerprint reads the same form (`passageRecordedPacket`), since that is
 * what the record holds. A debate's passages are held here from the moment its packs are read until its work item's stages
 * end (`holdRunPassages`, `releaseRunPassages`); a run holding none is today's, the same request object.
 *
 * THE LAST RESORT (the owner's rule: a check of ours must not end work a person paid for). When a text's swap cannot be made exact
 * (`packetWithExactPassageRefs`), the call still goes out: it is recorded with the swaps that are exact and that text left in, the
 * sent form fills back only the texts the record names, and the team is alarmed (PASSAGE_TEXT_KEPT_ON_RECORD: the refusal's code,
 * the run, the call site, how many texts were left in, and whether it was a repair packet). The text then stays in that call's
 * record until the debate is deleted.
 */
import { teamAlarm } from "@debateai/kernel";
import {
  packetWithExactPassageRefs, packetWithPageTexts, type PassageRecordedForm, type PromptPacket, type ProviderCallRequest, type ProviderGateway,
  type SentPacketCount
} from "@debateai/providers";

const held = new Map<string, ReadonlyMap<string, string>>();

/** Reference to text, for one run. Added to what it already holds (a dig's rewrite adds to its packs). */
export function holdRunPassages(runId: string, passages: ReadonlyMap<string, string>): void {
  if (passages.size === 0) return;
  held.set(runId, new Map([...(held.get(runId) ?? []), ...passages]));
}

export function releaseRunPassages(runId: string): void {
  held.delete(runId);
}

/** The team alarm of a call recorded with a text left in (`passageRecordedRequest`). */
export const PASSAGE_TEXT_KEPT_ON_RECORD = "PASSAGE_TEXT_KEPT_ON_RECORD" as const;

/** The packet as the record holds it: the same form `passageRecordedRequest` records, so a replay compares like with like. */
export function passageRecordedPacket(runId: string | null, packet: PromptPacket): PromptPacket {
  const passages = runId === null ? undefined : held.get(runId);
  return passages === undefined ? packet : packetWithExactPassageRefs(packet, passages).packet;
}

/** `packet` in the recorded form, alarming the team when a text had to be left in. */
function recordedForm(request: ProviderCallRequest, packet: PromptPacket, passages: ReadonlyMap<string, string>, repairPacket: boolean)
  : PassageRecordedForm {
  const form = packetWithExactPassageRefs(packet, passages);
  if (form.refused !== null) {
    teamAlarm(PASSAGE_TEXT_KEPT_ON_RECORD, { code: form.refused, runId: request.runId, callSiteKey: request.callSiteKey,
      textsLeftIn: form.leftIn, repairPacket });
  }
  return form;
}

/**
 * The request with its packet (and every repair packet) in the recorded form; the same request when it carries no passage. Each
 * recorded packet is filled back for the vendor with the texts its own record names; a packet this file did not make (the gateway's
 * short follow-up, built on the first packet) with the first packet's.
 */
export function passageRecordedRequest(request: ProviderCallRequest): ProviderCallRequest {
  const passages = request.runId === null ? undefined : held.get(request.runId);
  if (passages === undefined) return request;
  const first = recordedForm(request, request.packet, passages, false);
  const repair = request.buildRepairPacket;
  if (first.packet === request.packet && repair === undefined) return request;
  const namedBy = new WeakMap<PromptPacket, ReadonlyMap<string, string>>([[first.packet, first.named]]);
  const inner = request.vendorPacketOf;
  return Object.freeze({
    ...request,
    packet: first.packet,
    ...(repair === undefined ? {} : {
      buildRepairPacket: (rejected: Parameters<typeof repair>[0]) => {
        const form = recordedForm(request, repair(rejected), passages, true);
        namedBy.set(form.packet, form.named);
        return form.packet;
      }
    }),
    vendorPacketOf: async (recorded: PromptPacket, count?: SentPacketCount) =>
      packetWithPageTexts(inner === undefined ? recorded : await inner(recorded, count), namedBy.get(recorded) ?? first.named)
  });
}

/** A gateway whose every call is recorded in that form. */
export function passageRecordingGateway(gateway: ProviderGateway): ProviderGateway {
  return Object.freeze({ call: (request: ProviderCallRequest) => gateway.call(passageRecordedRequest(request)) });
}
