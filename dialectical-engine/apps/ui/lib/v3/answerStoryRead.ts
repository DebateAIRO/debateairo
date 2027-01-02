import { ContractHttpError, type AnswerStory, type ContractClient } from "@debateai/contract";

/*
 * One read of an answer's story, as the owner page's poll judges it (lib/v3/useAnswerStory.ts). A plain module, with
 * no hook in it, so the page's server file can read the story beside the answer and hand it to the poll as its first
 * state: the answer slab is then drawn once, as the story, instead of as the composed answer first and the story after.
 */

export type StoryReader = Pick<ContractClient, "readAnswerStory">;

/** The three failures that end the poll at once as a local UNAVAILABLE record. */
export const TERMINAL_READ_FAILURES: ReadonlySet<string> = new Set(["NOT_FOUND", "SESSION_REQUIRED", "FORBIDDEN"]);

/**
 * The one UNAVAILABLE reason that may pass (Task 10): the server could not read
 * the stored story, perhaps for a moment. It counts as a failed read.
 */
export const PASSING_UNAVAILABLE_REASON = "STORY_UNREADABLE";

/** What the panel shows when the story cannot be read at all: today's composed text. */
export function unreadableStory(answerId: string, answerVersion: number, reason: string): AnswerStory {
  return {
    answer_id: answerId,
    answer_version: answerVersion,
    status: "UNAVAILABLE",
    unavailable_reason: reason,
    shape: null,
    pack: null,
    written_at: null,
    storyteller: null,
    checker: null,
    rounds: null,
    language: null,
    reservation: null,
    verdict_basis: null,
    point_numbers: null,
    story: null
  };
}

/** Whether `story` is the server's own "could not read it, perhaps for a moment" answer, which the poll tries again. */
export function storyReadPassed(story: AnswerStory): boolean {
  return story.status === "UNAVAILABLE" && story.unavailable_reason === PASSING_UNAVAILABLE_REASON;
}

/**
 * The story of one answer version for the page's first look, read once. It never throws. The poll's own first reply is
 * what comes back: the story, or the local UNAVAILABLE record for a failure that ends the poll. Null for everything the
 * poll would try again (a failed read, STORY_UNREADABLE) and for a story of another version than the answer read beside
 * it: the browser then reads it itself, as it always did.
 */
export async function readStoryForFirstLook(client: StoryReader, answerId: string, answerVersion: number): Promise<AnswerStory | null> {
  let story: AnswerStory;
  try {
    // Inside the promise chain on purpose: a client without the method is a failure, never a crash.
    story = await Promise.resolve().then(() => client.readAnswerStory(answerId));
  } catch (failure) {
    return failure instanceof ContractHttpError && TERMINAL_READ_FAILURES.has(failure.code)
      ? unreadableStory(answerId, answerVersion, `STORY_${failure.code}`)
      : null;
  }
  if (storyReadPassed(story) || story.answer_id !== answerId || story.answer_version !== answerVersion) return null;
  return story;
}
