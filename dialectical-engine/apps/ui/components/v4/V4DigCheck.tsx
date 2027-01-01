"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { DIG_CHECK_LIMITS, type AnswerContribution, type ContractClient } from "@debateai/contract";
import { I } from "@/components/ui/kit";
import { SignInEndsHere } from "@/components/auth/SignInEnds";
import { SignInAndSend, SignInEndedLine, useSignInToSend } from "@/components/auth/SignInToSend";
import { useHoldCodesCard } from "@/components/auth/useHoldCodesCard";
import { contractClient, holdsNoSession } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { askSignInAgain, pressNow } from "@/lib/signInAgain";
import { signInEnded } from "@/lib/signInEnd";
import { signInTripNotSent } from "@/lib/signInTrip";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { currentReturnPath, signInHrefFor } from "@/lib/signInWayBack";
import {
  choicesFor, digCheckWhyKey, draftProblems, draftsForRead, firstDrafts, holdsOwnWords, nextRound, pressBasisPoints, readDigCheck, sendDigCheckVersion,
  versionRequestOf, versionWasSent, wentPublicWithNoCheck, type DigCheckChoice, type DigCheckDrafts, type DigCheckGuard, type DigCheckNamedText, type DigCheckRead,
  type DigCheckRefusal
} from "@/lib/v4/digCheck";
import { digCheckShareLine } from "@/lib/v4/money";

/*
 * The one check on the person's own dig of a public debate (migration 0250), on the debate page where that dig is shown apart with what
 * became of it (V4DigApart, under its note). When the check refused the dig and offers a version, the person reads each named text as it
 * is and as proposed, with the reason and the web pages the proposed version leaves out; for each text they take the proposed version,
 * write their own words (within that text's limit), or take it out where that is allowed; before the press the page says what it is
 * expected to take of their month; then they send it. Tries of their own are counted; at none left only the proposed version can be sent,
 * or they write to the team. While a check runs or a version waits for room, the page reads the check again on its own (paused while the
 * tab is hidden, read at once when it is shown again), so a waiting version starts once the month has room while the page is open (the
 * server opens it on the person's read). Every other state has one calm sentence; a state the dig's note above already says is not said
 * twice. A read that fails once something is shown never replaces it: the typed words stay, and the failure is said beside them.
 */

/** How often the page reads the check again while a check runs or a version waits. */
const RECHECK_MS = 30_000;

const SUPPORT_ADDRESS = /([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/u;

/** The address in a sentence is a link that writes to it; the rest stays the sentence. */
function withMailLink(text: string): ReactNode {
  const parts = text.split(SUPPORT_ADDRESS);
  if (parts.length === 1) return text;
  return parts.map((part, index) => index % 2 === 1
    ? <a key={index} className="link" href={`mailto:${part}`}>{part}</a>
    : <Fragment key={index}>{part}</Fragment>);
}

/** A named text's name on the page, from where it sits in the dig: never the code's own name for it. */
function textLabel(pointer: string, catalog: MessageCatalog): string {
  if (pointer === "line") return t(catalog, "v4.digCheck.text.line");
  if (pointer === "summary") return t(catalog, "v4.digCheck.text.summary");
  if (pointer === "settled") return t(catalog, "v4.digResult.settled");
  if (pointer === "still_open/text") return t(catalog, "v4.digResult.stillOpen");
  if (pointer === "still_open/would_settle") return t(catalog, "v4.digCheck.text.wouldSettle");
  const parts = pointer.split("/");
  const at = (part: string | undefined): number => Number.parseInt(part ?? "", 10) + 1;
  if (parts[0] === "what_changed") return t(catalog, "v4.digCheck.text.whatChanged", { n: at(parts[1]) });
  if (parts[0] === "dig_paths" && parts[2] === "line") return t(catalog, "v4.digCheck.text.digPathLine", { n: at(parts[1]) });
  if (parts[0] === "dig_paths" && parts[2] === "points") return t(catalog, "v4.digCheck.text.digPathPoint", { n: at(parts[1]), m: at(parts[3]) });
  return t(catalog, "v4.digCheck.text.other");
}

/** What the page says beside a text its owner must fix, by the guard that refused it. */
const GUARD_KEY: Readonly<Record<DigCheckGuard, string>> = Object.freeze({
  EMPTY_TEXT: "v4.digCheck.guard.EMPTY_TEXT",
  TOO_LONG: "v4.digCheck.guard.TOO_LONG",
  HIDDEN_CHARACTERS: "v4.digCheck.guard.HIDDEN_CHARACTERS",
  NEW_DETAIL: "v4.digCheck.guard.NEW_DETAIL",
  ALREADY_REFUSED: "v4.digCheck.guard.ALREADY_REFUSED"
});

/** What the page says when the server did not take a version, by why; TOO_MUCH is the page's own (too many words to send together). */
const REFUSAL_KEY: Readonly<Record<DigCheckRefusal | "TOO_MUCH", string>> = Object.freeze({
  INVALID: "v4.digCheck.error.INVALID",
  NO_OWN_EDITS_LEFT: "v4.digCheck.error.NO_OWN_EDITS_LEFT",
  NO_PROPOSAL: "v4.digCheck.error.NO_PROPOSAL",
  ALREADY_SENT: "v4.digCheck.error.ALREADY_SENT",
  NOT_SAVED: "v4.digCheck.error.NOT_SAVED",
  NOT_FOUND: "v4.digCheck.error.NOT_FOUND",
  TOO_MANY: "v4.digCheck.error.TOO_MANY",
  SIGNED_OUT: "v4.digCheck.error.SIGNED_OUT",
  NOT_ACCEPTED: "v4.digCheck.error.NOT_ACCEPTED",
  NOT_CONFIRMED: "v4.digCheck.error.NOT_CONFIRMED",
  TOO_MUCH: "v4.digCheck.error.TOO_MUCH"
});

/** The refusals after which the page reads the check again, because what it shows is no longer where the dig stands. */
const READ_AGAIN: ReadonlySet<DigCheckRefusal> = new Set(["INVALID", "NO_OWN_EDITS_LEFT", "NO_PROPOSAL", "ALREADY_SENT", "NOT_FOUND", "NOT_CONFIRMED"]);

const CHOICE_KEY: Readonly<Record<DigCheckChoice, string>> = Object.freeze({
  OFFER: "v4.digCheck.choice.OFFER",
  OWN: "v4.digCheck.choice.OWN",
  REMOVE: "v4.digCheck.choice.REMOVE"
});

type TextError = Readonly<{ key: string; max: number }>;

export function V4DigCheck({ runId, publicRef, noteState, catalog, locale, client = contractClient, recheckMs = RECHECK_MS, sendGiveUpMs, onMoved }: Readonly<{
  runId: string;
  /** The public debate the dig was made on (its page, for "See the public page"). */
  publicRef: string;
  /** What the dig's note above already says (its contribution's state): a sentence that would say the same is left out. */
  noteState: AnswerContribution["state"];
  catalog: MessageCatalog;
  locale: string;
  client?: Pick<ContractClient, "readOwnDigCheck" | "sendDigCheckVersion">;
  recheckMs?: number;
  /** How long a send may go unanswered (lib/v4/digCheck.ts DIG_CHECK_SEND_GIVE_UP_MS); tests give a shorter one. */
  sendGiveUpMs?: number;
  /** Told when the check moved on (a version taken, or a read in a new state), so the page can read the dig's note again. */
  onMoved?: () => void;
}>) {
  const ids = useId();
  const [read, setRead] = useState<DigCheckRead | null>(null);
  /** The read shown now, for `load` to compare with (a failed read never replaces it). */
  const shown = useRef<DigCheckRead | null>(null);
  /** A read after the first one failed: said beside what is shown, which stays. */
  const [readFailedAgain, setReadFailedAgain] = useState(false);
  /** Counts every read that answered or failed, so the page's next read is planned after each. */
  const [reads, setReads] = useState(0);
  /** The server said no tries of the person's own are left: only the check's version, whatever the read before said. */
  const [noOwnLeft, setNoOwnLeft] = useState(false);
  /** A version the server took, for the round it answered, said at once while the read that follows is on its way. */
  const [accepted, setAccepted] = useState<Readonly<{ state: "CHECKING" | "WAITING_FOR_ROOM"; round: number }> | null>(null);
  const movedRef = useRef(onMoved);
  useEffect(() => {
    movedRef.current = onMoved;
  });
  const [drafts, setDrafts] = useState<DigCheckDrafts>({});
  /** The round the drafts were made for: a newer refusal gives fresh drafts, the same one keeps what was typed. */
  const draftsRound = useRef<number | null>(null);
  const [sending, setSending] = useState(false);
  const [textErrors, setTextErrors] = useState<ReadonlyMap<string, TextError>>(new Map());
  const [formError, setFormError] = useState<DigCheckRefusal | "TOO_MUCH" | null>(null);
  /** Said once a version was taken, above the state the check is in now. */
  const [justSent, setJustSent] = useState(false);
  const fields = useRef(new Map<string, HTMLTextAreaElement>());
  const errorBox = useRef<HTMLDivElement>(null);
  const stateBox = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  const sendButton = useRef<HTMLButtonElement>(null);
  /** Where focus goes once the page has drawn: a text to fix, the form's error, the state after a send, or Send again. */
  const focusNext = useRef<"ERROR" | "STATE" | "SEND" | string | null>(null);

  useHoldCodesCard(sending);
  const signIn = useSignInToSend(read?.kind === "READ" && read.read.proposal !== null && read.read.may_send);

  const load = useCallback(async () => {
    const answer = await readDigCheck(runId, client);
    if (!live.current) return;
    setReads((count) => count + 1);
    const before = shown.current;
    if (answer.kind !== "READ" && before?.kind === "READ") {
      setReadFailedAgain(true);
      return;
    }
    setReadFailedAgain(false);
    shown.current = answer;
    setRead(answer);
    if (answer.kind === "READ" && before?.kind === "READ" && before.read.state !== answer.read.state) movedRef.current?.();
    const proposal = answer.kind === "READ" ? answer.read.proposal : null;
    if (answer.kind === "READ" && proposal !== null && draftsRound.current !== nextRound(answer.read)) {
      draftsRound.current = nextRound(answer.read);
      setDrafts(firstDrafts(proposal));
      setTextErrors(new Map());
      setNoOwnLeft(false);
    }
  }, [runId, client]);

  useEffect(() => {
    live.current = true;
    void load();
    return () => { live.current = false; };
  }, [load]);

  // A page left for a sign-in with Google comes back with every text as it was chosen and typed, and a version that was being sent goes again.
  const [sendsAgain, setSendsAgain] = useState(false);
  const proposalNow = read?.kind === "READ" && read.read.may_send ? read.read.proposal : null;
  const roundNow = read?.kind === "READ" ? nextRound(read.read) : null;
  useSignInTrip(`dig-check:${runId}`, {
    carry: () => (proposalNow === null || (!sending && !holdsOwnWords(proposalNow, drafts)) ? null : { for: sending ? "VERSION" : null, data: { round: roundNow, drafts } }),
    ready: proposalNow !== null,
    putBack: (data, goes) => {
      const kept = data as Readonly<{ round: number; drafts: DigCheckDrafts }>;
      // A newer refusal names other texts: what was written for the one before does not fit them.
      if (kept.round !== roundNow) {
        if (goes) signInTripNotSent();
        return;
      }
      setDrafts(kept.drafts);
      setSendsAgain(goes);
    }
  });
  useEffect(() => {
    if (!sendsAgain) return;
    setSendsAgain(false);
    sendButton.current?.form?.requestSubmit();
  }, [sendsAgain]);

  // While a check runs or a version waits for room, read again now and then: the page then shows the answer, and a waiting version starts.
  // Not while the tab is hidden: a read that falls due then waits until the tab is shown again, and is made at once. After a failed read,
  // once the browser holds no session, none: each would only be refused again (lib/v4/useWaitPolling.ts `needsSession`).
  const readNow = read?.kind === "READ" ? read.read : null;
  const state = readNow?.state ?? null;
  // A version just taken while the read still shows the refusal it answered (the read that follows failed or has not come yet).
  const awaitingRead = accepted !== null && readNow !== null && readNow.state === "KEPT_PRIVATE" && readNow.proposal !== null
    && nextRound(readNow) === accepted.round;
  const polling = state === "CHECKING" || state === "WAITING_FOR_ROOM" || awaitingRead;
  useEffect(() => {
    if (!polling || (readFailedAgain && holdsNoSession())) return;
    let dueWhileHidden = false;
    const due = (): void => {
      if (document.visibilityState === "hidden") dueWhileHidden = true;
      else void load();
    };
    const onVisibility = (): void => {
      if (!dueWhileHidden || document.visibilityState === "hidden") return;
      dueWhileHidden = false;
      void load();
    };
    const timer = setTimeout(due, recheckMs);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [polling, reads, readFailedAgain, load, recheckMs]);

  // Focus goes where it was asked once that place is drawn: a send's answer may come before the read that shows its state, so the target
  // waits for it rather than being dropped.
  useEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    const target = next === "ERROR" ? errorBox.current : next === "STATE" ? stateBox.current : next === "SEND" ? sendButton.current : fields.current.get(next) ?? null;
    if (target === null) return;
    focusNext.current = null;
    target.focus();
  });

  if (read === null || read.kind === "NONE") return null;
  if (read.kind === "FAILED") {
    return (
      <div className="stack g8" data-dig-check="FAILED">
        <p className="sm t2" role="status">{t(catalog, "v4.digCheck.readFailed")}</p>
        <div className="row g8"><button type="button" className="btn out sm" onClick={() => { void load(); }}>{t(catalog, "v4.digCheck.readAgain")}</button></div>
      </div>
    );
  }
  const check = noOwnLeft ? { ...read.read, own_edits_left: 0 } : read.read;
  const readAgainLine = readFailedAgain ? <p className="sm t2" role="status" data-dig-check-read-failed="">{t(catalog, "v4.digCheck.readFailed")}</p> : null;
  const sentLine = justSent ? <p className="b">{t(catalog, "v4.digCheck.sent")}</p> : null;
  const askTeam = <p className="sm t2" data-dig-check-ask-team="">{withMailLink(t(catalog, "v4.digCheck.askTeam"))}</p>;
  const stateLine = (key: string, extra: ReactNode = null, mark: string = check.state) => (
    <div ref={stateBox} className="stack g8" role="status" tabIndex={-1} data-dig-check={mark}>
      {sentLine}
      <p className="t2">{t(catalog, key)}</p>
      {extra}
      {readAgainLine}
    </div>
  );
  const sent = versionWasSent(check) || justSent;
  // A version just taken, while the read still shows the refusal it answered: its state at once, as the server said it.
  if (awaitingRead) {
    return stateLine(accepted.state === "CHECKING" ? "v4.digCheck.state.CHECKING_VERSION" : "v4.digCheck.state.WAITING_FOR_ROOM", null, accepted.state);
  }
  switch (check.state) {
    case "CHECKING":
      if (!sent && noteState === "CHECKING") return null;
      return stateLine(sent ? "v4.digCheck.state.CHECKING_VERSION" : "v4.digCheck.state.CHECKING");
    case "ON_THE_PAGE":
      if (!sent && noteState === "ON_THE_PAGE") return null;
      // A dig that went public with nothing new to check was never checked: "passed the check" would be untrue, and the note above says
      // where it stands.
      if (!sent && wentPublicWithNoCheck(check)) return null;
      return stateLine(sent ? "v4.digCheck.state.ON_THE_PAGE_VERSION" : "v4.digCheck.state.ON_THE_PAGE",
        <p><Link className="link" href={`/public/debate/${encodeURIComponent(publicRef)}`}>{t(catalog, "v4.contribution.seePage")}</Link></p>);
    case "WAITING_FOR_ROOM": return stateLine("v4.digCheck.state.WAITING_FOR_ROOM");
    case "CANNOT_SEND": return stateLine("v4.digCheck.state.CANNOT_SEND");
    case "UNAVAILABLE": return stateLine("v4.digCheck.state.UNAVAILABLE", askTeam);
    case "KEPT_PRIVATE": break;
  }
  const proposal = check.proposal;
  if (proposal === null || !check.may_send) {
    // Refused with nothing that can be sent: off its subject (the check proposes nothing then), or a version of theirs refused with none.
    const why = digCheckWhyKey(check);
    if (sent) return stateLine("v4.digCheck.state.REFUSED_NO_PROPOSAL", askTeam);
    if (why === "v4.refusal.why.OFF_TOPIC") return stateLine("v4.digCheck.state.OFF_TOPIC");
    return null;
  }

  const ownLeft = check.own_edits_left;
  // With no tries of their own left, every text is the check's version: what was typed is neither shown nor sent.
  const used = draftsForRead(check, drafts);
  const ownWords = holdsOwnWords(proposal, used);
  const share = digCheckShareLine(pressBasisPoints(check, ownWords), locale);
  const why = digCheckWhyKey(check);
  const draftFor = (text: DigCheckNamedText) => used[text.pointer] ?? { choice: "OFFER" as const, own: text.after ?? text.before };
  // Picking a choice never moves focus: arrow keys go on through the choices, and the own-words box follows the group (Tab reaches it).
  const choose = (pointer: string, choice: DigCheckChoice): void => {
    setDrafts((now) => ({ ...now, [pointer]: { choice, own: now[pointer]?.own ?? "" } }));
    setTextErrors((now) => { const next = new Map(now); next.delete(pointer); return next; });
  };
  const write = (pointer: string, own: string): void => {
    setDrafts((now) => ({ ...now, [pointer]: { choice: "OWN", own } }));
    setTextErrors((now) => { if (!now.has(pointer)) return now; const next = new Map(now); next.delete(pointer); return next; });
  };

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (sending || proposal === null) return;
    setFormError(null);
    const problems = draftProblems(proposal, used);
    if (problems.size > 0) {
      const errors = new Map<string, TextError>();
      for (const text of proposal.texts) {
        const problem = problems.get(text.pointer);
        if (problem !== undefined) errors.set(text.pointer, { key: GUARD_KEY[problem], max: text.max_chars });
      }
      setTextErrors(errors);
      focusNext.current = proposal.texts.find((text) => problems.has(text.pointer))!.pointer;
      return;
    }
    const version = versionRequestOf(check, used);
    if (version === null) {
      setFormError("TOO_MUCH");
      focusNext.current = "ERROR";
      return;
    }
    setSending(true);
    const pressedAtMs = Date.now();
    const press = pressNow();
    // Known to be signed out: nothing is sent before the sign-in, which this press makes.
    const first = signIn.first();
    let answer: Awaited<ReturnType<typeof sendDigCheckVersion>> = first === undefined ? await sendDigCheckVersion(runId, version, client, sendGiveUpMs)
      : { kind: "REFUSED", why: "SIGNED_OUT" };
    // A sign-in that ended took nothing: after the sign-in the same version is sent once more, with every word as it was typed. Long
    // after the press it is not: the person is signed in, the words are where they were, and Send is there to press again.
    if (answer.kind === "REFUSED" && answer.why === "SIGNED_OUT" && live.current) {
      const signedIn = await askSignInAgain({ pressedAtMs, press, purpose: "VERSION", returnFocus: sendButton, ...(first === undefined ? {} : { first }) });
      if (signedIn === "PRESS_AGAIN") {
        if (live.current) {
          setSending(false);
          focusNext.current = "SEND";
        }
        return;
      }
      if (signedIn === "GO_ON" && live.current) answer = await sendDigCheckVersion(runId, version, client, sendGiveUpMs);
    }
    if (!live.current) return;
    setSending(false);
    if (answer.kind === "ACCEPTED") {
      setJustSent(true);
      setAccepted({ state: answer.state, round: version.round });
      setTextErrors(new Map());
      focusNext.current = "STATE";
      movedRef.current?.();
      await load();
      return;
    }
    if (answer.kind === "TEXT_REFUSED" && proposal.texts.some((text) => text.pointer === answer.pointer)) {
      const text = proposal.texts.find((one) => one.pointer === answer.pointer)!;
      setTextErrors(new Map([[answer.pointer, { key: GUARD_KEY[answer.guard], max: text.max_chars }]]));
      focusNext.current = draftFor(text).choice === "OWN" ? answer.pointer : "ERROR";
      if (draftFor(text).choice !== "OWN") setFormError("INVALID");
      return;
    }
    const refusal = answer.kind === "REFUSED" ? answer.why : "INVALID";
    // The line above the button says it already, and the button is the way on.
    if (refusal === "SIGNED_OUT" && signInEnded() !== null) {
      focusNext.current = "SEND";
      return;
    }
    if (refusal === "NO_OWN_EDITS_LEFT") setNoOwnLeft(true);
    setFormError(refusal);
    focusNext.current = "ERROR";
    if (READ_AGAIN.has(refusal)) await load();
  }

  return (
    <section className="card stack g16" aria-labelledby={`${ids}-title`} data-dig-check="FORM">
      <div className="stack g8">
        <h2 className="h-sec" id={`${ids}-title`}>{t(catalog, "v4.digCheck.title")}</h2>
        <p className="t2">{t(catalog, "v4.digCheck.intro")}</p>
        {why === null ? null : <p className="t2" data-dig-check-why={why}>{t(catalog, "v4.digCheck.why", { why: t(catalog, why) })}</p>}
      </div>
      <form className="stack g16" noValidate onSubmit={(event) => { void submit(event); }} data-dig-check-form="">
        {proposal.texts.map((text) => {
          const draft = draftFor(text);
          const choices = choicesFor(text, ownLeft);
          const error = textErrors.get(text.pointer) ?? null;
          const base = `${ids}-${text.pointer.replace(/\//gu, "-")}`;
          return (
            // One group per named text, named by its heading (a group, not a framed fieldset, as the site's cards draw no frames).
            <div key={text.pointer} className="stack g8" role="group" aria-labelledby={`${base}-name`} data-dig-check-text={text.pointer}
              aria-describedby={error === null ? undefined : `${base}-error`}>
              <p className="b" id={`${base}-name`} data-dig-check-name="">{textLabel(text.pointer, catalog)}</p>
              <p className="sm mut">{t(catalog, "v4.digCheck.now")}</p>
              <p className="t2" dir="auto" data-ai-generated="true" data-dig-check-before="">{text.before}</p>
              {text.after !== null ? (
                <>
                  <p className="sm mut">{t(catalog, "v4.digCheck.proposed")}</p>
                  <p dir="auto" data-ai-generated="true" data-dig-check-after="">{text.after}</p>
                </>
              ) : text.remove_offered ? (
                <p className="sm" data-dig-check-after="OUT">{t(catalog, "v4.digCheck.proposedOut")}</p>
              ) : (
                <p className="sm" data-dig-check-after="NONE">{t(catalog, "v4.digCheck.noProposal")}</p>
              )}
              {choices.length > 1 ? (
                <div className="stack g4" data-dig-check-choices="">
                  {choices.map((choice) => (
                    <label key={choice} className="row g8 sm top">
                      <input type="radio" name={`${base}-choice`} checked={draft.choice === choice} disabled={sending}
                        onChange={() => choose(text.pointer, choice)} data-dig-check-choice={choice} />
                      <span className="grow">{t(catalog, choice === "OFFER" && text.after === null ? "v4.digCheck.choice.OFFER_OUT" : CHOICE_KEY[choice])}</span>
                    </label>
                  ))}
                </div>
              ) : null}
              {draft.choice === "OWN" ? (
                <div className={`field${error === null ? "" : " bad"}`}>
                  <label className="label" htmlFor={`${base}-own`}>{t(catalog, "v4.digCheck.ownLabel")}</label>
                  <textarea
                    ref={(node) => { if (node === null) fields.current.delete(text.pointer); else fields.current.set(text.pointer, node); }}
                    id={`${base}-own`} className="textarea" dir="auto" rows={4} maxLength={text.max_chars} value={draft.own} disabled={sending}
                    aria-invalid={error === null ? undefined : true}
                    aria-describedby={[`${base}-count`, ...(error === null ? [] : [`${base}-error`])].join(" ")}
                    onChange={(event) => write(text.pointer, event.target.value)} data-dig-check-own=""
                  />
                  <p className="sm mut" id={`${base}-count`}>{t(catalog, "v4.digCheck.count", { used: draft.own.length, max: text.max_chars })}</p>
                </div>
              ) : null}
              {error === null ? null : (
                <p id={`${base}-error`} className="err" role="alert" data-dig-check-error={text.pointer}>
                  <I.warn /><span>{t(catalog, error.key, { max: error.max })}</span>
                </p>
              )}
            </div>
          );
        })}
        {proposal.drop_sources.length === 0 ? null : (
          <div className="stack g4" data-dig-check-sources="">
            <p className="sm">{t(catalog, "v4.digCheck.sourcesOut")}</p>
            <ul className="sm t2">
              {proposal.drop_sources.map((source) => (
                <li key={source.pointer} dir="auto">{source.title === null ? source.site : t(catalog, "v4.digCheck.source", { title: source.title, site: source.site })}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="stack g4" data-dig-check-press="">
          {ownLeft > 0
            ? <p className="sm" data-dig-check-tries={ownLeft}>{t(catalog, "v4.digCheck.triesLeft", { count: ownLeft, max: DIG_CHECK_LIMITS.ownEditsMax })}</p>
            : <p className="sm" data-dig-check-tries="0">{t(catalog, "v4.digCheck.triesNone", { max: DIG_CHECK_LIMITS.ownEditsMax })}</p>}
          <p className="sm t2" data-dig-check-kind={check.recheck_rewrites === true ? "REWRITE" : ownWords ? "FULL" : "SMALL"}>
            {t(catalog, check.recheck_rewrites === true ? "v4.digCheck.rewrites" : ownWords ? "v4.digCheck.fullCheck" : "v4.digCheck.smallCheck")}
          </p>
          <p className="sm t2" data-dig-check-share={share === null ? "UNKNOWN" : ownWords ? "OWN" : "OFFER"}>
            {share === null ? t(catalog, "v4.digCheck.shareUnknown") : t(catalog, share.key, share.values)}
          </p>
        </div>
        {formError === null ? null : (
          <div ref={errorBox} className="note bad" role="alert" tabIndex={-1} data-dig-check-form-error={formError}>
            <I.warn /><div className="stack g4"><p className="t2">{t(catalog, REFUSAL_KEY[formError])}</p>
              {formError === "SIGNED_OUT" ? (
                <p><a className="link" href={signInHrefFor(currentReturnPath())} target="_blank" rel="noopener" data-dig-check-sign-in="">
                  {t(catalog, "v4.digCheck.signIn")}
                </a></p>
              ) : null}
            </div>
          </div>
        )}
        {readAgainLine}
        <SignInEndsHere catalog={catalog} />
        <SignInEndedLine ended={signIn.ended} catalog={catalog} />
        <div className="row g8">
          <button ref={sendButton} className="btn" type="submit" disabled={sending} data-dig-check-send={ownWords ? "OWN" : "OFFER"}>
            {signIn.ended !== null ? <SignInAndSend catalog={catalog} busy={sending} />
              : t(catalog, sending ? "v4.digCheck.sending" : ownWords ? "v4.digCheck.sendOwn" : "v4.digCheck.sendOffer")}
          </button>
        </div>
        {ownLeft > 0 ? null : askTeam}
      </form>
    </section>
  );
}
