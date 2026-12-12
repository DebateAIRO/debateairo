import type { PublicStoryShort } from "@debateai/contract";
import type { PostgresLateWorkOwnerRepository, RunOwnershipAccess } from "@debateai/db";
import { publicStoryNotChecked, toPublicStoryShort, type StoredStory, type StoryRepository } from "@debateai/story";
import type { PublicationStoryReader } from "./publications.js";

/**
 * Verdict story (spec 2026-09-26 §10): the owner-gated read behind
 * GET /v1/answers/{id}/story. The repository applies the ownership predicate;
 * this layer only adapts the API's ownership record to the repository's shape.
 */
export interface AnswerStoryApplication {
  /** The story of the latest version at or below `answerVersion` that has one (M5 review, I1). */
  readStory(input: Readonly<{
    answerId: string;
    answerVersion: number;
    ownership: RunOwnershipAccess;
  }>): Promise<StoredStory | null>;
  /**
   * The version a story is written for — the answer's first, the one the
   * runner persisted — and when it was stored: the waiting window for a story
   * not stored yet runs from it (M5 review, I1), never from a catch-up version.
   */
  readStoryAnchor(input: Readonly<{
    answerId: string;
    ownership: RunOwnershipAccess;
  }>): Promise<Readonly<{ answerVersion: number; storedAt: Date }> | null>;
  /**
   * Late, not lost (0242): whether the answer's story is kept as late (its writers all failed on our side): RETRYING while the site
   * tries it again, GIVEN_UP once the team is looking into it; null when it is not late. Absent: never late.
   */
  readStoryLate?(input: Readonly<{
    answerId: string;
    runId: string;
    ownership: RunOwnershipAccess;
  }>): Promise<"RETRYING" | "GIVEN_UP" | null>;
}

/** The API resolves exactly one of the two keys; the repository takes it as an optional field. */
export function storyOwnership(ownership: RunOwnershipAccess): { ownerRef?: string; legacyAskerId?: string } {
  return {
    ...(ownership.ownerRef === null ? {} : { ownerRef: ownership.ownerRef }),
    ...(ownership.legacyAskerId === null ? {} : { legacyAskerId: ownership.legacyAskerId })
  };
}

export class RepositoryAnswerStoryApplication implements AnswerStoryApplication {
  constructor(
    private readonly repository: Pick<StoryRepository, "readForAnswer" | "readStoryAnchor">,
    /** 0242's owner read (`PostgresLateWorkOwnerRepository`); absent: no story is ever read as late. */
    private readonly late?: Pick<PostgresLateWorkOwnerRepository, "readOwn">
  ) {}

  async readStoryLate(input: Readonly<{
    answerId: string;
    runId: string;
    ownership: RunOwnershipAccess;
  }>): Promise<"RETRYING" | "GIVEN_UP" | null> {
    if (this.late === undefined || input.ownership.ownerRef === null) return null;
    const items = await this.late.readOwn(input.ownership.ownerRef, input.runId);
    return items.find((item) => item.kind === "STORY" && item.item_id.toLowerCase() === input.answerId.toLowerCase())?.state ?? null;
  }

  readStoryAnchor(input: Readonly<{
    answerId: string;
    ownership: RunOwnershipAccess;
  }>): Promise<Readonly<{ answerVersion: number; storedAt: Date }> | null> {
    return this.repository.readStoryAnchor({ answerId: input.answerId, ownership: storyOwnership(input.ownership) });
  }

  readStory(input: Readonly<{
    answerId: string;
    answerVersion: number;
    ownership: RunOwnershipAccess;
  }>): Promise<StoredStory | null> {
    return this.repository.readForAnswer({
      answerId: input.answerId,
      answerVersion: input.answerVersion,
      ownership: storyOwnership(input.ownership)
    });
  }
}

/**
 * Publish-time reader: the owner's own story for the answer version being
 * published — the latest version at or below it that has one, so a review
 * catch-up version publishes the story it carries forward (M5 review, I1).
 */
export class RepositoryPublicationStoryReader implements PublicationStoryReader {
  constructor(private readonly repository: Pick<StoryRepository, "readForAnswer">) {}

  async readStoryShort(input: Readonly<{
    answerId: string;
    answerVersion: number;
    ownerRef: string;
  }>): Promise<PublicStoryShort | null> {
    const stored = await this.repository.readForAnswer({
      answerId: input.answerId,
      answerVersion: input.answerVersion,
      ownership: { ownerRef: input.ownerRef }
    });
    return stored === null ? null : toPublicStoryShort(stored);
  }

  async readStoryNotChecked(input: Readonly<{
    answerId: string;
    answerVersion: number;
    ownerRef: string;
  }>): Promise<boolean> {
    const stored = await this.repository.readForAnswer({
      answerId: input.answerId,
      answerVersion: input.answerVersion,
      ownership: { ownerRef: input.ownerRef }
    });
    return stored !== null && publicStoryNotChecked(stored);
  }
}
