"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { DIG_CHECK_LIMITS, type AnswerContribution, type ContractClient } from "@debateai/contract";
import { I } from "@/components/ui/kit";
import { contractClient } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import {
  choicesFor, digCheckWhyKey, draftProblems, firstDrafts, holdsOwnWords, nextRound, pressBasisPoints, readDigCheck, sendDigCheckVersion,
  versionRequestOf, versionWasSent, type DigCheckChoice, type DigCheckDrafts, type DigCheckGuard, type DigCheckNamedText, type DigCheckRead,
  type DigCheckRefusal
} from "@/lib/v4/digCheck";
import { digCheckShareLine } from "@/lib/v4/money";

/*
 * The one check on the person's own dig of a public debate (migration 0250), on the debate page where that dig is shown apart with what
 * became of it (V4DigApart, under its note). When the check refused the dig and offers a version, the person reads each named text as it
 * is and as proposed, with the reason and the web pages the proposed version leaves out; for each text they take the proposed version,
 * write their own words (within that text's limit), or take it out where that is allowed; before the press the page says what it is
 * expected to take of their month; then they send it. Tries of their own are counted; at none left only the proposed version can be sent,
 * or they write to the team. While a check runs or a version waits for room, the page reads the check again on its own, so a waiting
 * version starts once the month has room while the page is open (the server opens it on the person's read). Every other state has one
 * calm sentence; a state the dig's note above already says is not said twice.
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
  NOT_CONFIRMED: "v4.digCheck.error.NOT_CONFIRMED",
  TOO_MUCH: "v4.digCheck.error.TOO_MUCH"
});

/** The refusals after which the page reads the check again, because what it shows is no longer where the dig stands. */
const READ_AGAIN: ReadonlySet<DigCheckRefusal> = new Set(["NO_OWN_EDITS_LEFT", "NO_PROPOSAL", "ALREADY_SENT", "NOT_FOUND", "NOT_CONFIRMED"]);

const CHOICE_KEY: Readonly<Record<DigCheckChoice, string>> = Object.freeze({
  OFFER: "v4.digCheck.choice.OFFER",
  OWN: "v4.digCheck.choice.OWN",
  REMOVE: "v4.digCheck.choice.REMOVE"
});

type TextError = Readonly<{ key: string; max: number }>;

export function V4DigCheck({ runId, publicRef, noteState, catalog, locale, client = contractClient, recheckMs = RECHECK_MS }: Readonly<{
  runId: string;
  /** The public debate the dig was made on (its page, for "See the public page"). */
  publicRef: string;
  /** What the dig's note above already says (its contribution's state): a sentence that would say the same is left out. */
  noteState: AnswerContribution["state"];
  catalog: MessageCatalog;
  locale: string;
  client?: Pick<ContractClient, "readOwnDigCheck" | "sendDigCheckVersion">;
  recheckMs?: number;
}>) {
  const ids = useId();
  const [read, setRead] = useState<DigCheckRead | null>(null);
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
  /** Where focus goes once the page has drawn: a text to fix, the form's error, or the state after a send. */
  const focusNext = useRef<"ERROR" | "STATE" | string | null>(null);

  const load = useCallback(async () => {
    const answer = await readDigCheck(runId, client);
    if (!live.current) return;
    setRead(answer);
    const proposal = answer.kind === "READ" ? answer.read.proposal : null;
    if (answer.kind === "READ" && proposal !== null && draftsRound.current !== nextRound(answer.read)) {
      draftsRound.current = nextRound(answer.read);
      setDrafts(firstDrafts(proposal));
      setTextErrors(new Map());
    }
  }, [runId, client]);

  useEffect(() => {
    live.current = true;
    void load();
    return () => { live.current = false; };
  }, [load]);

  // While a check runs or a version waits for room, read again now and then: the page then shows the answer, and a waiting version starts.
  const state = read?.kind === "READ" ? read.read.state : null;
  useEffect(() => {
    if (state !== "CHECKING" && state !== "WAITING_FOR_ROOM") return;
    const timer = setTimeout(() => { void load(); }, recheckMs);
    return () => clearTimeout(timer);
  }, [state, read, load, recheckMs]);

  useEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    focusNext.current = null;
    if (next === "ERROR") errorBox.current?.focus();
    else if (next === "STATE") stateBox.current?.focus();
    else fields.current.get(next)?.focus();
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
  const check = read.read;
  const sentLine = justSent ? <p className="b">{t(catalog, "v4.digCheck.sent")}</p> : null;
  const askTeam = <p className="sm t2" data-dig-check-ask-team="">{withMailLink(t(catalog, "v4.digCheck.askTeam"))}</p>;
  const stateLine = (key: string, extra: ReactNode = null) => (
    <div ref={stateBox} className="stack g8" role="status" tabIndex={-1} data-dig-check={check.state}>
      {sentLine}
      <p className="t2">{t(catalog, key)}</p>
      {extra}
    </div>
  );
  const sent = versionWasSent(check) || justSent;
  switch (check.state) {
    case "CHECKING":
      if (!sent && noteState === "CHECKING") return null;
      return stateLine(sent ? "v4.digCheck.state.CHECKING_VERSION" : "v4.digCheck.state.CHECKING");
    case "ON_THE_PAGE":
      if (!sent && noteState === "ON_THE_PAGE") return null;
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
  const ownWords = holdsOwnWords(proposal, drafts);
  const share = digCheckShareLine(pressBasisPoints(check, ownWords), locale);
  const why = digCheckWhyKey(check);
  const draftFor = (text: DigCheckNamedText) => drafts[text.pointer] ?? { choice: "OFFER" as const, own: text.after ?? text.before };
  const choose = (pointer: string, choice: DigCheckChoice): void => {
    setDrafts((now) => ({ ...now, [pointer]: { choice, own: now[pointer]?.own ?? "" } }));
    setTextErrors((now) => { const next = new Map(now); next.delete(pointer); return next; });
    if (choice === "OWN") focusNext.current = pointer;
  };
  const write = (pointer: string, own: string): void => {
    setDrafts((now) => ({ ...now, [pointer]: { choice: "OWN", own } }));
    setTextErrors((now) => { if (!now.has(pointer)) return now; const next = new Map(now); next.delete(pointer); return next; });
  };

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (sending || proposal === null) return;
    setFormError(null);
    const problems = draftProblems(proposal, drafts);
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
    const version = versionRequestOf(check, drafts);
    if (version === null) {
      setFormError("TOO_MUCH");
      focusNext.current = "ERROR";
      return;
    }
    setSending(true);
    const answer = await sendDigCheckVersion(runId, version, client);
    if (!live.current) return;
    setSending(false);
    if (answer.kind === "ACCEPTED") {
      setJustSent(true);
      setTextErrors(new Map());
      focusNext.current = "STATE";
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
            <I.warn /><div><p className="t2">{t(catalog, REFUSAL_KEY[formError])}</p></div>
          </div>
        )}
        <div className="row g8">
          <button className="btn" type="submit" disabled={sending} data-dig-check-send={ownWords ? "OWN" : "OFFER"}>
            {t(catalog, sending ? "v4.digCheck.sending" : ownWords ? "v4.digCheck.sendOwn" : "v4.digCheck.sendOffer")}
          </button>
        </div>
        {ownLeft > 0 ? null : askTeam}
      </form>
    </section>
  );
}
