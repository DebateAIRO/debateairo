"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ContractHttpError, type AskClarifyEarlier, type AskClarifyResponse } from "@debateai/contract";
import { contractClient } from "@/lib/contractClient";
import { saying } from "@/lib/v4/beforeStartId";
import { crisisCheckNow } from "@/lib/crisisCheck";
import { throughSignIn } from "@/lib/signInAgain";
import { signInHasEnded } from "@/lib/signInEnded";
import { ASK_CLARIFY_GO_ON_MS, ASK_CLARIFY_KEPT_LOOK_MS, ASK_CLARIFY_LISTEN_AGAIN_MS, ASK_CLARIFY_LISTEN_MS, ASK_CLARIFY_PAGE_WAIT_MS } from "@/lib/v4/clarifyWait";

/**
 * The page stops waiting after this and shows no questions. V4 start step, Task 76h: the value lives in lib/v4/clarifyWait.ts with the
 * other wait times; re-exported here, where the page's tests read it.
 */
export { ASK_CLARIFY_PAGE_WAIT_MS };

const NONE: AskClarifyResponse = Object.freeze({ source: "NONE" });
/**
 * Whether `reply` answers the line, or only says that it could not be asked. The AI always writes at least the question about the purpose, so
 * "no questions" is never its own answer: it is the quiet answer to a person in crisis (the words sent, each read by the page's own check),
 * and otherwise a call that failed on the way or on the server, or that a limit refused. The check is read through its loader, never plainly:
 * its lists are a script fetched after the page. Before it is here, and for words past the server's cap, which the page's check has not, the
 * reply counts as no answer: nothing is kept, and asked again the server answers the same words as before, with no AI call.
 */
function answers(reply: AskClarifyResponse, line: string, earlier: AskClarifyEarlier | null): boolean {
  if (reply.source === "AI") return true;
  const check = crisisCheckNow();
  return check !== null && [line, ...(earlier?.answers ?? []).map((given) => given.answer)].some((words) => check.readsAsCrisis(words));
}

/**
 * One clarifying call: its line, the earlier wording's questions and answers it was sent with (Task 76g; null: none), when the
 * wait for that line began, its answer (NONE on any failure or after the page's wait; null once stopped, which nobody shows), and
 * how to stop it. `waitsFrom`: from when the time counts after which the person may go on (null: it stands still, a sign-in is asked for).
 */
type ClarifyCall = Readonly<{
  question: string;
  earlier: AskClarifyEarlier | null;
  joinOnly: boolean;
  startedAt: number;
  waitsFrom: () => number | null;
  answer: Promise<AskClarifyResponse | null>;
  stop: () => void;
}>;
/** What the hook gives every call: the question the account keeps, read for its reply, and who is told that a call ended or its time began anew. */
type ClarifyCallPorts = Readonly<{
  keptAnswer: () => Promise<AskClarifyResponse | null>;
  settled: (call: ClarifyCall, answer: AskClarifyResponse) => void;
  timed: () => void;
}>;

/**
 * Asks once for `question`, then only listens. The question the account keeps is read first: a reply it already holds was paid for, also
 * when the page had stopped waiting for it and the server no longer remembers it, so no AI is asked again.
 * Stage 1 repairs (2026-12-24): the AI may take up to two minutes, and the website's own
 * forwarding cuts a request at 30 s; so after ASK_CLARIFY_LISTEN_MS, or when the connection breaks, the page lets the request go and
 * listens for the same call's answer (`join_only`, which asks no AI and spends nothing), again and again, until an answer comes, the
 * server says there is none, or the page's whole wait ends. Before it takes a "none" it only heard by listening, and when that wait ends,
 * it reads the question the account keeps once more: the reply may have gone there while nothing reached the page (a locked phone), or the
 * listening reached a new server, which knows of no call.
 *
 * Intent first (plan 2026-12-21, Task 4): the page shows the outcome question, so every call asks for it (`with_outcome`). Final review A2:
 * an API from before the outcome question refuses that member (its strict request schema answers 400), so a 400 is asked once more without
 * it, and that API is listened to without it too; a second 400, or any other refusal, is no questions. That API does not know the
 * question's id either, so what is sent without the one is sent without the other. A call of a press whose
 * sign-in has ended asks for it over the page and goes once more after it, every limit standing still meanwhile and starting anew; one
 * that only listens never asks.
 */
function clarifyCall(question: string, earlier: AskClarifyEarlier | null, joinOnly: boolean, startedAt: number, beforeStartId: string | undefined,
  ports: ClarifyCallPorts): ClarifyCall {
  let over = false;
  let stopped = false;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  let letGo: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | null = null;
  let from: number | null = startedAt;
  let withOutcome = true;
  let waitedOut = false;
  const end = (): void => {
    over = true;
    clearTimeout(giveUp);
    clearTimeout(letGo);
    request?.abort();
  };
  const asked = new Promise<AskClarifyResponse>((resolve) => {
    const time = (at: number | null): void => {
      from = at;
      clearTimeout(giveUp);
      if (at === null) return;
      giveUp = setTimeout(() => {
        waitedOut = true;
        end();
        void ports.keptAnswer().then((kept) => resolve(kept ?? NONE));
      }, ASK_CLARIFY_PAGE_WAIT_MS);
    };
    /** One request: its answer; LET_GO by the page after its time; BROKEN on the way. A refusal is thrown. */
    const send = async (listens: boolean): Promise<AskClarifyResponse | "LET_GO" | "BROKEN"> => {
      const controller = new AbortController();
      request = controller;
      letGo = setTimeout(() => controller.abort(), ASK_CLARIFY_LISTEN_MS);
      const body = { question_line: question, ...(earlier === null ? {} : { earlier }), ...(listens ? { join_only: true as const } : {}) };
      try {
        if (withOutcome) {
          try {
            return await contractClient.clarifyAsk(saying({ ...body, with_outcome: true as const }, beforeStartId), controller.signal);
          } catch (error) {
            if (!(error instanceof ContractHttpError) || error.status !== 400 || controller.signal.aborted) throw error;
            withOutcome = false;
          }
        }
        return await contractClient.clarifyAsk(body, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) return "LET_GO";
        // A connection that broke has no status (0); above 499 the website or the server could not answer now.
        if (error instanceof ContractHttpError && error.status !== 0 && error.status < 500) throw error;
        return "BROKEN";
      } finally {
        clearTimeout(letGo);
      }
    };
    const listen = async (broke: boolean): Promise<AskClarifyResponse> => {
      let breaks = broke ? 1 : 0;
      while (!over) {
        const pauseMs = ASK_CLARIFY_LISTEN_AGAIN_MS[Math.min(breaks, ASK_CLARIFY_LISTEN_AGAIN_MS.length) - 1];
        if (pauseMs !== undefined) await new Promise((go) => setTimeout(go, pauseMs));
        if (over) break;
        const heard = await send(true).catch((error: unknown) => {
          if (signInHasEnded(error)) throw error;
          return NONE;
        });
        if (heard === "LET_GO") breaks = 0;
        else if (heard === "BROKEN") breaks += 1;
        else return heard.source === "AI" ? heard : await ports.keptAnswer() ?? heard;
      }
      return NONE;
    };
    const ask = async (): Promise<AskClarifyResponse> => {
      let sent = false;
      const first = await throughSignIn(async () => {
        // Stopped while the sign-in was asked for: nothing is asked for a page that no longer waits.
        if (over) return NONE;
        // The first send counts from when the wait began ("Try again" keeps it); one after a sign-in starts every limit anew.
        time(sent ? Date.now() : startedAt);
        if (sent) ports.timed();
        sent = true;
        const kept = await ports.keptAnswer();
        if (kept?.source === "AI") return kept;
        if (over) return NONE;
        try {
          return await send(false);
        } catch (error) {
          if (!over && signInHasEnded(error)) {
            time(null);
            ports.timed();
          }
          throw error;
        }
      });
      return typeof first === "string" ? await listen(first === "BROKEN") : first;
    };
    if (joinOnly) time(startedAt);
    // Once the whole wait is over, the last look says whether there are none; questions still being read then are shown all the same.
    const say = (answer: AskClarifyResponse): void => { if (!waitedOut || answer.source === "AI") resolve(answer); };
    (joinOnly ? listen(false) : ask()).then(say, () => say(NONE));
  });
  const call: ClarifyCall = {
    question,
    earlier,
    joinOnly,
    startedAt,
    waitsFrom: () => from,
    answer: asked.then((answer) => {
      end();
      // Task 76h: a call stopped by "Try again" (or a new line, or leaving) is never shown, so a fresh one is never undone.
      if (stopped) return null;
      ports.settled(call, answer);
      return answer;
    }),
    stop: () => {
      stopped = true;
      end();
    }
  };
  return call;
}

/**
 * Decision 29: what step 2 shows for the question. Nothing here can hold the page up: Start works while it waits, and any failure is no questions.
 * V4 start step, Task 70b (read-f14, read-d2): `question` is the line read at Next, never the step-2 box; it is asked at once whenever it
 * changes (Back, new words, Next), and a line this page already holds an answer for, or is still asking about, is not asked again (Back
 * and Next with the same words). Nothing typed on step 2 is read again. `mayCall` false (the consent was refused, or the words read as a person in crisis): no
 * call, no questions.
 * Task 76h (ask-d3, read-f23): `startedAt` is when the wait for this line began (null when not waiting), so the page's wait lines follow
 * it; `retry()` ("Try again") stops this page's waiting request and asks the same line again (the server joins the reading still running
 * or answers its cached reply), and the page's own wait starts again. The first frame of a new reading already waits, so the held rows
 * show from it and a reply this page holds shows at once.
 * Task 76g (read-f1): `earlier`, the earlier wording's questions and answers, goes with a call for a new line (read when the call
 * starts; "Try again" sends it again); it never changes which reply is reused. `line` is the line `reply` answers, so the page
 * knows when the reading of a new line has landed (null: no reply yet).
 * Task 76e (owner answer S1 A; read-f23): `seed`, a reply the page already holds for `question` (a kept step 2's questions as
 * shown), is that line's reply at once: no call, never waiting. An AI seed is then known for the line, as an answer would be.
 * `answered`: whether `reply` is an answer to the line, or none could be had (`answers` above); a seed is as it was kept.
 * `joinOnly`: a page that came back while the questions may still be on their way: it hears them if so, and no AI is asked for it.
 * `beforeStartId`: which question the call is made for (lib/v4/beforeStartId.ts), read when the call starts; it never changes which reply is reused.
 * Stage 1 repairs (Task 4b): `mayGoOn`, whether the person may go on without the questions: nothing is waited for, or the wait has lasted
 * `goOnMs` (the server's setting; ASK_CLARIFY_GO_ON_MS without it). The page still listens then, and shows the questions when they come.
 * `keptAnswer`: the reply the account's copy of this question holds, read before an AI is asked and before a page that waited says there is none.
 */
export function useAskClarify(input: Readonly<{
  active: boolean; question: string; mayCall: boolean; earlier?: AskClarifyEarlier | null; seed?: AskClarifyResponse; joinOnly?: boolean;
  goOnMs?: number | undefined; keptAnswer?: () => Promise<AskClarifyResponse | null>; beforeStartId?: string
}>): Readonly<{
  reply: AskClarifyResponse | null;
  line: string | null;
  answered: boolean;
  waiting: boolean;
  mayGoOn: boolean;
  startedAt: number | null;
  retry(): void;
}> {
  const { active, question, mayCall, seed } = input;
  const joinOnly = input.joinOnly === true;
  const goOnMs = input.goOnMs ?? ASK_CLARIFY_GO_ON_MS;
  const keptAnswer = useRef(input.keptAnswer);
  keptAnswer.current = input.keptAnswer;
  // Task 76g: the earlier wording's questions and answers as the page has them now; a call takes them when it starts.
  const earlier = useRef<AskClarifyEarlier | null>(null);
  earlier.current = input.earlier ?? null;
  const beforeStartId = useRef<string | undefined>(undefined);
  beforeStartId.current = input.beforeStartId;
  // Task 76g: the reply together with the line it answers (`asked`: the answers of the earlier wording its call was sent with).
  const [replied, setReplied] = useState<Readonly<{ reply: AskClarifyResponse; line: string; answered: boolean }> | null>(null);
  const setReply = useCallback((reply: AskClarifyResponse, line: string, asked: AskClarifyEarlier | null = null): void =>
    setReplied({ reply, line, answered: answers(reply, line, asked) }), []);
  const [waiting, setWaiting] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  // Task 76h: one more ask of the same line ("Try again").
  const [asks, setAsks] = useState(0);
  const known = useRef(new Map<string, AskClarifyResponse>());
  /**
   * The one call still running, and its line (review of Task 70b; read-d2, ask-f12). Leaving step 2 (Back) never stops it, so
   * Next with the same words waits for that call instead of asking again; a new line stops it, and so does leaving the page.
   */
  const running = useRef<ClarifyCall | null>(null);

  const settled = useCallback((done: ClarifyCall, answer: AskClarifyResponse): void => {
    // A failure may be asked again (Back and Next); the server's limit bounds that.
    if (answer.source === "AI") known.current.set(done.question, answer);
    if (running.current === done) running.current = null;
  }, []);
  // Task 4b: from when the wait counts after which the person may go on, and the wait of which that time has passed.
  const [waitsFrom, setWaitsFrom] = useState<number | null>(null);
  const [passed, setPassed] = useState<number | null>(null);
  const ports = useMemo((): ClarifyCallPorts => ({
    settled,
    timed: () => setWaitsFrom(running.current?.waitsFrom() ?? null),
    keptAnswer: async () => {
      const read = keptAnswer.current;
      if (read === undefined) return null;
      let limit: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([read(), new Promise<null>((late) => { limit = setTimeout(() => late(null), ASK_CLARIFY_KEPT_LOOK_MS); })]);
      } catch {
        return null;
      } finally {
        clearTimeout(limit);
      }
    }
  }), [settled]);
  useEffect(() => {
    if (!waiting || waitsFrom === null) return undefined;
    const timer = setTimeout(() => setPassed(waitsFrom), Math.max(0, waitsFrom + goOnMs - Date.now()));
    return () => clearTimeout(timer);
  }, [waiting, waitsFrom, goOnMs]);

  // Task 76h (read-f23): what this hook is asked for is known while the page draws, so its first frame for a new line already
  // waits (and a reply it already holds shows at once), before the effect below asks.
  // Task 76e: a seed's first frame already shows it.
  const asking = active ? `${seed !== undefined ? "SEED" : !mayCall ? "NO" : joinOnly ? "JOIN" : "ASK"}\n${question}` : null;
  const [drawnFor, setDrawnFor] = useState<string | null>(null);
  if (asking !== drawnFor) {
    setDrawnFor(asking);
    const seen = known.current.get(question);
    if (asking === null) {
      setWaiting(false);
      setStartedAt(null);
    } else if (seed !== undefined) {
      setReply(seed, question);
      setWaiting(false);
      setStartedAt(null);
    } else if (seen !== undefined || !mayCall) {
      setReply(seen ?? NONE, question);
      setWaiting(false);
      setStartedAt(null);
    } else {
      setWaiting(true);
      setStartedAt(running.current?.question === question ? running.current.startedAt : null);
      setWaitsFrom(running.current?.question === question ? running.current.waitsFrom() : null);
    }
  }

  useEffect(() => () => {
    running.current?.stop();
    running.current = null;
  }, []);

  useEffect(() => {
    if (!active) {
      setWaiting(false);
      setStartedAt(null);
      return;
    }
    // Task 76e: a seed is the line's reply, with no call; a call still running for another line stops, as for a new line.
    if (seed !== undefined) {
      if (seed.source === "AI") known.current.set(question, seed);
      if (running.current !== null && running.current.question !== question) {
        running.current.stop();
        running.current = null;
      }
      setReply(seed, question);
      setWaiting(false);
      setStartedAt(null);
      return;
    }
    const seen = known.current.get(question);
    if (seen !== undefined || !mayCall) {
      setReply(seen ?? NONE, question);
      setWaiting(false);
      setStartedAt(null);
      return;
    }
    if (running.current !== null && running.current.question !== question) {
      running.current.stop();
      running.current = null;
    }
    // One that only listens gives way to one that asks (Next pressed): the server lets the second join the same reading.
    if (running.current !== null && running.current.joinOnly && !joinOnly) {
      running.current.stop();
      running.current = null;
    }
    const call = running.current ?? clarifyCall(question, earlier.current, joinOnly, Date.now(), beforeStartId.current, ports);
    running.current = call;
    setWaiting(true);
    setStartedAt(call.startedAt);
    setWaitsFrom(call.waitsFrom());
    let shown = true;
    void call.answer.then((answer) => {
      if (!shown || answer === null) return;
      setReply(answer, call.question, call.earlier);
      setWaiting(false);
      setStartedAt(null);
    });
    return () => { shown = false; };
  }, [active, question, mayCall, asks, ports, setReply, seed, joinOnly]);

  /**
   * Task 76h (ask-d3): "Try again". The wait keeps its start (its words stay as they are); only the page's own wait starts again.
   * Task 76g: with the same earlier questions and answers.
   */
  const retry = useCallback((): void => {
    const call = running.current;
    if (call === null) return;
    call.stop();
    running.current = clarifyCall(call.question, call.earlier, call.joinOnly, call.startedAt, beforeStartId.current, ports);
    setAsks((count) => count + 1);
  }, [ports]);

  return { reply: replied?.reply ?? null, line: replied?.line ?? null, answered: replied?.answered ?? false, waiting,
    mayGoOn: !waiting || (waitsFrom !== null && passed === waitsFrom), startedAt, retry };
}
