import { randomUUID } from "node:crypto";
import type { CleanedVersionAnswerPress, CleanedVersionAnswerSaid, CleanedVersionShown } from "@debateai/contract";
import { CLEANED_VERSION_CARRIERS, decryptContentForRun, withRunContentLease, type CleanedVersionOwn, type Pool, type PostgresCleanedVersionRepository } from "@debateai/db";
import { exhaustive } from "@debateai/kernel";
import { detailHitsOf } from "@debateai/judgement";
import type { KeptVersion } from "./prepare.js";

/*
 * THE DEBATE'S OWNER AND THE VERSION THAT CAN GO PUBLIC, inside their own request (migration 0301): what they read of it, and their answer.
 * "Publish this version" publishes nothing by itself: it says yes to one exact copy, and the press of Make public that follows is bound to
 * that copy's digest, so nothing else can go public by it.
 */

type Asker = Readonly<{ ownerRef: string; runId: string }>;
export type CleanedVersions = Readonly<{
  read(asker: Asker): Promise<CleanedVersionShown>;
  answer(asker: Asker, press: CleanedVersionAnswerPress): Promise<CleanedVersionAnswerSaid>;
  /**
   * The digest a press of Make public is bound to, for a debate whose own copy has this digest: `named` is the press's own word (the
   * contract's `cleaned_version`). Null: it is for a version that no longer stands, and is not kept.
   */
  pressedDigest(asker: Asker, named: string | null | undefined, copyDigest: string): Promise<string | null>;
  /** Whether the press of Make public that is open now is for this version, and not for the debate's own copy or for another version. */
  openPressIsFor(asker: Asker, proposalId: string): Promise<boolean>;
  /** Of these debates of theirs, those with a version that waits for their answer. */
  waiting(ownerRef: string, runIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** Whether details were taken out of this public page before it was published. */
  tookDetailsOut(publicationRef: string): Promise<boolean>;
  /**
   * Whether a text of the owner's own debate that its public page never had (a path left out before Start) may be used on that page, when
   * details were taken out of it. False when it says one of them, may say one, or what was taken out cannot be read.
   */
  mayGoOnPage(asker: Asker, publicationRef: string, text: string): Promise<boolean>;
}>;

const NONE = Object.freeze({ state: "NONE" as const });

export function cleanedVersionShownOf(own: CleanedVersionOwn | null, kept: KeptVersion | null): CleanedVersionShown {
  if (own === null) return NONE;
  switch (own.state) {
    case "PREPARING": return Object.freeze({ state: "PREPARING" as const });
    case "OFFERED": case "ACCEPTED": {
      if (own.outcome !== "READY" || kept === null) return NONE;
      return { state: own.state, proposal_id: own.proposal_id, changes: kept.changes.map(({ reason, before, after }) => ({ reason, before, after })),
        dropped_sources: kept.dropped_sources.map((source) => ({ ...source })) };
    }
    // Nothing to change, or text for the team: the refusal's own words stand, and there is nothing to say of a version.
    case "NOT_POSSIBLE": return own.outcome === "CANNOT" ? Object.freeze({ state: "NOT_POSSIBLE" as const }) : NONE;
    case "WORDS_CHECKING": case "KEPT_PRIVATE": case "PUBLISHED": case "OUT_OF_DATE": return NONE;
    default: return exhaustive(own.state);
  }
}

export function cleanedVersionsOf(pool: Pool, proposals: Pick<PostgresCleanedVersionRepository, "readOwn" | "readOwnList" | "answerOwn" | "readPublicMark">,
  open: (runId: string, own: CleanedVersionOwn) => Promise<KeptVersion | null> = async (runId, own) => own.content === null ? null
    : await withRunContentLease(pool, [runId], () => decryptContentForRun<KeptVersion | null>(pool, runId, CLEANED_VERSION_CARRIERS.proposal, own.proposal_id, own.content, null))): CleanedVersions {
  const newest = async ({ ownerRef, runId }: Asker): Promise<Readonly<{ own: CleanedVersionOwn; kept: KeptVersion | null }> | null> => {
    const own = await proposals.readOwn(ownerRef, runId);
    return own === null ? null : { own, kept: await open(runId, own) };
  };
  return Object.freeze({
    async read(asker: Asker) {
      const found = await newest(asker);
      return cleanedVersionShownOf(found?.own ?? null, found?.kept ?? null);
    },
    async answer(asker: Asker, press: CleanedVersionAnswerPress) {
      const found = await newest(asker);
      if (found === null || found.own.proposal_id !== press.proposal_id) return { state: "OUT_OF_DATE" as const };
      const { own, kept } = found;
      const digest = own.outcome === "READY" ? kept?.cleaned_digest : undefined;
      // Said before, by a press whose answer was lost.
      if (press.answer === "KEEP_IT_PRIVATE" ? own.state === "KEPT_PRIVATE" : own.state === "ACCEPTED" && own.accepted_digest === digest) return { state: "SAID" as const };
      if (press.answer === "PUBLISH_THIS_VERSION" && digest === undefined) return { state: "OUT_OF_DATE" as const };
      const said = await proposals.answerOwn({ ownerRef: asker.ownerRef, runId: asker.runId, proposalId: own.proposal_id, answerId: randomUUID(),
        copyDigest: own.copy_digest, answer: press.answer === "KEEP_IT_PRIVATE" ? { kind: "KEPT_PRIVATE" } : { kind: "TAKEN", cleanedDigest: digest! } });
      return { state: said === "RECORDED" || said === "ALREADY" ? "SAID" as const : "OUT_OF_DATE" as const };
    },
    async pressedDigest({ ownerRef, runId }: Asker, named: string | null | undefined, copyDigest: string) {
      if (named === null) return copyDigest;
      const own = await proposals.readOwn(ownerRef, runId);
      if (named === undefined && (own === null || own.accepted_digest === null || own.state === "PUBLISHED")) return copyDigest;
      return own?.state === "ACCEPTED" && (named === undefined || own.proposal_id === named.toLowerCase()) && own.copy_digest === copyDigest ? own.accepted_digest : null;
    },
    async openPressIsFor({ ownerRef, runId }: Asker, proposalId: string) {
      const own = await proposals.readOwn(ownerRef, runId);
      return own !== null && own.proposal_id === proposalId.toLowerCase() && own.accepted_digest !== null && own.open_press_digest === own.accepted_digest;
    },
    waiting: async (ownerRef: string, runIds: readonly string[]) => new Set((await proposals.readOwnList(ownerRef, runIds)).map((runId) => runId.toLowerCase())),
    tookDetailsOut: async (publicationRef: string) => await proposals.readPublicMark(publicationRef) !== null,
    async mayGoOnPage(asker: Asker, publicationRef: string, text: string) {
      const found = await newest(asker);
      if (found === null || found.kept === null || found.own.state !== "PUBLISHED" || found.own.publication_ref !== publicationRef) return false;
      const { details } = found.kept.version;
      // No page's words are given, so an ordinary word that is also part of a name counts as the name.
      return detailHitsOf(text, details, found.kept.language).length === 0;
    }
  });
}
