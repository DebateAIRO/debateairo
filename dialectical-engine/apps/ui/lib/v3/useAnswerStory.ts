import { useEffect, useState } from "react";
import { ContractHttpError, type AnswerStory } from "@debateai/contract";
import { contractClient } from "@/lib/contractClient";
import { storyReadPassed, TERMINAL_READ_FAILURES, unreadableStory, type StoryReader } from "./answerStoryRead.js";

/**
 * The owner page's story poll (spec 2026-09-26 §10). The first read is
 * immediate; while the story is WRITING the next read waits 5 s, then 10 s,
 * 20 s, and 30 s from then on. Any other status ends the poll, and so does
 * leaving the page. The server's waiting window decides when WRITING becomes
 * UNAVAILABLE, so a story lost to a dead runner stops the poll too.
 */
export const STORY_POLLING = Object.freeze({
  firstDelayMs: 5_000,
  maxDelayMs: 30_000,
  readFailureLimit: 4
});

// One read's rules live in a plain module, so the page's server file can read the story too (lib/v3/answerStoryRead.ts).
export { unreadableStory, type StoryReader };

export function nextStoryPollDelay(previous: number | null): number {
  return previous === null ? STORY_POLLING.firstDelayMs : Math.min(STORY_POLLING.maxDelayMs, previous * 2);
}

type StoryOptions = Readonly<{
  answerVersion?: number;
  client?: StoryReader;
  /**
   * The story the page's server read beside the answer (lib/v3/answerStoryRead.ts readStoryForFirstLook). When it is
   * this answer version's, it is the poll's first reply: the first render already has it, and no read is made for it.
   */
  initial?: AnswerStory | null;
}>;

/**
 * The story of `answerId`, kept fresh while it is written; null before the
 * first reply. NOT_FOUND, SESSION_REQUIRED and FORBIDDEN end the poll at once
 * as a local UNAVAILABLE. Any other failed read, a STORY_UNREADABLE answer
 * included, keeps what the panel shows and tries again on the same backoff;
 * the fourth failure in a row ends the poll: with the server's own
 * STORY_UNREADABLE answer if that was the fourth, else as STORY_READ_FAILED.
 * A new answer (a re-run), or a new version of the same answer (a superseding
 * serve keeps the id and adds one to the version), drops the old story and
 * starts again at once, and a late reply for the old one never lands.
 */
export function useAnswerStory(answerId: string | null, options: StoryOptions = {}): AnswerStory | null {
  // The version keys the story with the id, and labels a locally made UNAVAILABLE record.
  const answerVersion = options.answerVersion ?? 1;
  const client = options.client;
  // The server's story counts only for the answer version it was read for, and never when it is the passing
  // "could not read it" answer, which the poll tries again.
  const initial = options.initial ?? null;
  const seed = initial !== null && answerId !== null && initial.answer_id === answerId
    && initial.answer_version === answerVersion && !storyReadPassed(initial) ? initial : null;
  const [state, setState] = useState<Readonly<{ answerId: string; answerVersion: number; story: AnswerStory }> | null>(
    () => (seed === null || answerId === null ? null : { answerId, answerVersion, story: seed })
  );
  useEffect(() => {
    if (answerId === null) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay: number | null = null;
    let failures = 0;
    const settle = (story: AnswerStory) => {
      if (active) setState({ answerId, answerVersion, story });
    };
    const schedule = () => {
      delay = nextStoryPollDelay(delay);
      timer = setTimeout(() => {
        timer = null;
        void poll();
      }, delay);
    };
    const fail = (last: AnswerStory) => {
      failures += 1;
      if (failures >= STORY_POLLING.readFailureLimit) settle(last);
      else schedule();
    };
    const poll = async (): Promise<void> => {
      let story: AnswerStory;
      try {
        // Inside the promise chain on purpose: a client without the method is a failure, never a crash.
        story = await Promise.resolve().then(() => (client ?? contractClient).readAnswerStory(answerId));
      } catch (failure) {
        if (!active) return;
        if (failure instanceof ContractHttpError && TERMINAL_READ_FAILURES.has(failure.code)) {
          settle(unreadableStory(answerId, answerVersion, `STORY_${failure.code}`));
          return;
        }
        fail(unreadableStory(answerId, answerVersion, "STORY_READ_FAILED"));
        return;
      }
      if (!active) return;
      if (storyReadPassed(story)) {
        fail(story);
        return;
      }
      failures = 0;
      settle(story);
      if (story.status === "WRITING") schedule();
    };
    if (seed === null) void poll();
    else {
      // The server's read was the first reply: keep it (the state may hold another answer's story by now), and go on
      // from where a first reply goes on: a story still being written is read again after the first wait.
      setState((current) => (current !== null && current.answerId === answerId && current.answerVersion === answerVersion
        ? current : { answerId, answerVersion, story: seed }));
      if (seed.status === "WRITING") schedule();
    }
    return () => {
      active = false;
      if (timer !== null) clearTimeout(timer);
    };
    // `seed` is read when the poll for an answer version starts; a new object for the same story starts nothing again.
  }, [answerId, answerVersion, client]);
  return state !== null && state.answerId === answerId && state.answerVersion === answerVersion ? state.story : null;
}
