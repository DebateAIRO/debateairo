"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PublicDigRefusalCauseSchema, type ClarifyQuestion, type DigBriefRequest, type DigBriefResponse, type PublicDigRefusalCause, type PurposeAnswer } from "@debateai/contract";
import { I } from "@/components/ui/kit";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { candidateStartPaths, useDigBrief, type DigBriefRefusal } from "@/lib/v4/digBrief";
import { publicDigCauseKey, redrawnDigCauseKey, type DigPageChange } from "@/lib/v4/digPageChange";
import { NOT_DRAWN, type ReadPageAgain } from "@/lib/v4/pageRedraw";
import type { DigBriefWide } from "@/lib/v4/digBriefWide";
import { digWordsLate, digWordsOf, keepDigWords, openDigKept, useDigKeptLate } from "@/lib/v4/digKept";
import type { DigTypedWords } from "@/lib/v4/digUndo";
import { pageText, typedPartOf, writtenOver, writtenOverOf, type WrittenOver } from "@/lib/v4/typedPart";
import { useWordsInBox } from "@/lib/v4/wordsInBoxes";
import type { DigBriefChoice } from "@/lib/v4/types";

function isCause(code: DigBriefRefusal): code is PublicDigRefusalCause {
  return PublicDigRefusalCauseSchema.safeParse(code).success;
}

/** What a refused brief says of the page around it: out of date for a card taken or a cause named; null for the private copy's refusals. */
function pageChangeOf(code: DigBriefRefusal): DigPageChange | null {
  if (isCause(code)) return { cause: code };
  return code === "PUBLIC_DIG_CARD_DIGGING" || code === "PUBLIC_DIG_CARD_DUG" ? { cause: null } : null;
}

/** The sentence for a brief the dig's own admission refused: a card someone is digging, one already dug, or a place gone from the page. */
function refusalKey(code: DigBriefRefusal, where: "MAP" | "PUBLIC"): string {
  if (isCause(code)) return publicDigCauseKey(code);
  // A dig on the private copy that Start would refuse: the sentence Start's refusal of it is said in.
  if (code !== "PUBLIC_DIG_CARD_DIGGING" && code !== "PUBLIC_DIG_CARD_DUG") return `v4.privateCopy.refused.${code}`;
  if (where === "MAP") return code === "PUBLIC_DIG_CARD_DIGGING" ? "v4.nest.publicCardDigging" : "v4.nest.publicCardDug";
  return code === "PUBLIC_DIG_CARD_DIGGING" ? "v4.public.refusal.cardDigging" : "v4.public.refusal.cardDug";
}

/** The longest question the person may write in place of the brief's: the dig's question is cut to the API's limit anyway. */
const QUESTION_MAX_CHARS = 1_000;

type Given = Readonly<{ answer: string; other: boolean }>;

/** What the person gave in the box, as this tab kept it (lib/v4/digKept.ts); anything of another shape is as if not given. */
function givenKept(keptAt: string | undefined, wordsOf = digWordsOf): Readonly<{ changed: WrittenOver | null; editing: boolean; answers: ReadonlyMap<string, Given>; each: boolean }> {
  const held = keptAt === undefined ? null : wordsOf(keptAt);
  const answers = new Map<string, Given>();
  for (const one of Array.isArray(held?.answers) ? held.answers as unknown[] : []) {
    if (!Array.isArray(one)) continue;
    const [text, given] = one as unknown as readonly [unknown, Partial<Given> | null | undefined];
    if (typeof text === "string" && typeof given?.answer === "string") answers.set(text, { answer: given.answer, other: given.other === true });
  }
  return { changed: writtenOverOf(held?.changed), editing: held?.editing === true, answers, each: held?.each === true };
}

/** One of the brief's questions to the person: its offered answers, "Other…" with a box, and no answer at all (skipped). */
function BriefQuestion({ question, given, onGiven, catalog }: Readonly<{ question: ClarifyQuestion; given: Given | null; onGiven: (given: Given | null) => void;
  catalog: MessageCatalog }>) {
  const name = useId();
  return (
    <fieldset className="stack g4 m4DigBriefQuestion" data-dig-brief-question="">
      <legend className="sm b">{question.text}</legend>
      {question.answers.map((answer) => (
        <label key={answer} className="row g8 sm">
          <input type="radio" name={name} checked={given !== null && !given.other && given.answer === answer} onChange={() => onGiven({ answer, other: false })} />
          <span>{answer}</span>
        </label>
      ))}
      <label className="row g8 sm">
        <input type="radio" name={name} checked={given?.other === true} onChange={() => onGiven({ answer: "", other: true })} />
        <span>{t(catalog, "v4.digBrief.other")}</span>
      </label>
      {given?.other === true ? (
        <input className="input" type="text" dir="auto" aria-label={t(catalog, "v4.digBrief.otherLabel")} value={given.answer}
          maxLength={120} onChange={(event) => onGiven({ answer: event.target.value, other: true })} />
      ) : null}
      {given === null ? null : (
        <button type="button" className="pd-plain link sm" onClick={() => onGiven(null)}>{t(catalog, "v4.digBrief.skip")}</button>
      )}
    </fieldset>
  );
}

export type { DigBriefWide };

/**
 * THE BRIEF BEFORE A DIG (the owner's map side panel and a public page's dig box). What the dig will try to settle, with Edit; what was
 * already found beside the point, not to be redone; the brief's questions to the person with their answers to choose from; one line about
 * facts, only when the point needs facts and this person's plan has no web search; how wide the dig is; and Start. Nothing of the dig is
 * spent before Start. Without a brief (refused, failed, too slow) the point's own words are the question, which the person may change,
 * with one sentence that the brief could not be prepared: a dig is never blocked by its brief.
 * "How wide" offers one path, the candidate answers argued against each other, with the dig's usual share of the quota (`shareLine`),
 * preselected; and, where the server signed the candidates, the brief wrote the note for such a dig and the host knows the share of that
 * many paths (`wide`), one path for each candidate with its own usual share, shown but off when the plan does not allow that many paths,
 * the quota left does not hold it, or the box holds the person's own words. With the choice shown, each option says its share and Start
 * says none; without it, the one path's share stands beside Start.
 */
export function V4DigBrief(props: Readonly<{
  request: DigBriefRequest;
  /** The box this brief stands in (lib/v4/beforeStartId.ts digBoxKey). Absent: its reads name none. */
  box?: string;
  /** False: no brief is asked (the box shows the point's own words, as when no brief could be made). Absent: asked. */
  asks?: boolean;
  /** The point's own words: the question when no brief could be made. */
  fallback: string;
  /** This person's plan searches the web (Free never does): then the facts line is not shown. */
  searchesWeb: boolean;
  /** The dig's usual share of the quota, as the dig button says it; null: none known. */
  shareLine: string | null;
  /** How wide's second option, one path per candidate; absent: one path only, as before. */
  wide?: DigBriefWide;
  /**
   * Start. `choice` is absent when no brief could be made and the person left the point's own words as they were: the dig then goes
   * exactly as a dig without a brief goes (its question written from the point, lib/v4/askText.ts digQuestion).
   */
  onStart: (choice?: DigBriefChoice) => void;
  onCancel: () => void;
  /** Start is held while the host checks the press (the click checks, a dig already waiting): it stays focusable and does nothing. */
  blocked?: boolean;
  /** Start is off while the page is busy sending (as the box's own Start is). */
  disabled?: boolean;
  /** The sentences a refused brief is said in: the owner's own map's ("MAP") or a public page's ("PUBLIC"). */
  refusalWords?: "MAP" | "PUBLIC";
  /**
   * The brief was refused because the page around it is out of date: the host reads its page again and redraws it. The reason is said once
   * that is done (or could not be, or waits for another box), so it stands beside what it speaks of. Absent: the reason is said at once.
   */
  onPageChanged?: ReadPageAgain;
  /** The redrawn page no longer holds this box: the reason, for the host to say elsewhere, with what the person had typed in it. */
  onLeftBehind?: (message: string, typed: readonly DigTypedWords[]) => void;
  /** What the host adds before Start (a public card's box: the person's own views and the Quick look / Thorough choice). */
  between?: ReactNode;
  /**
   * A wording for the dig's question the person chose to use (the check's proposed rewrite of it): it takes the question's place and the
   * question opens for editing. `serial` tells two offers apart. Nothing is sent.
   */
  questionOffer?: Readonly<{ text: string; serial: number }>;
  catalog: MessageCatalog;
  /** A test's stand-in for the server read. */
  read?: (request: DigBriefRequest, signal: AbortSignal) => Promise<DigBriefResponse>;
  /** A new number asks the brief again for the same point (the one read was found out of date at Start). Absent: 0. */
  round?: number;
  /** The box this brief is drawn in, as this tab keeps it over a reload (lib/v4/digKept.ts); absent: nothing of it is kept. */
  keptAt?: string;
  /**
   * The line the box says about a brief asked again after Start found the last one out of date: `ready` once the fresh brief is shown,
   * `none` when none came. Nothing while it is being asked (the usual waiting line), and nothing of it when the fresh ask is refused (that
   * refusal's own sentence stands), so the box never says to press Start when there is nothing new to press it on. Absent: no such line.
   */
  againWords?: Readonly<{ ready: string; none: string }>;
}>) {
  const { catalog } = props;
  const ids = useId();
  const { keptAt } = props;
  // The box is open: it has a try from now on, before anything is asked for it.
  useEffect(() => {
    if (keptAt !== undefined) openDigKept(keptAt);
  }, [keptAt]);
  const state = useDigBrief(props.asks === false ? null : props.request, props.read, props.round ?? 0, props.box, keptAt);
  const brief = state.kind === "READY" ? state.brief : null;
  const offered = brief?.goal_question ?? props.fallback;
  const [before] = useState(() => givenKept(keptAt));
  const [changed, setChanged] = useState<WrittenOver | null>(before.changed);
  const question = changed?.text ?? null;
  // Of a changed question, the part the person typed, where some of it is not theirs.
  const ownPart = changed === null ? "" : typedPartOf(changed);
  const ownQuestion = question !== null && ownPart !== question.trim() ? { own: ownPart } : {};
  const [editing, setEditing] = useState(before.editing);
  const [answers, setAnswers] = useState<ReadonlyMap<string, Given>>(before.answers);
  // The choice belongs to the point it was made for: another point's box starts at one path again, whoever hosts the box.
  const place = props.request.place;
  const [perCandidateAt, setPerCandidateAt] = useState<string | null>(before.each ? place : null);
  const perCandidate = perCandidateAt === place;
  useEffect(() => {
    if (keptAt !== undefined) keepDigWords(keptAt, { changed, editing, answers: [...answers], each: perCandidate });
  }, [keptAt, changed, editing, answers, perCandidate]);
  // What the tab kept of this box came only after it was opened again: what the person has given since stays, and the rest comes back.
  const late = useDigKeptLate();
  const lateSeen = useRef(late);
  useEffect(() => {
    if (lateSeen.current === late) return;
    lateSeen.current = late;
    const held = givenKept(keptAt, digWordsLate);
    setChanged((now) => now ?? held.changed);
    setEditing((now) => now || held.editing);
    setAnswers((now) => new Map([...held.answers, ...now]));
    if (held.each) setPerCandidateAt((now) => now ?? place);
  }, [late, keptAt, place]);
  const setPerCandidate = (on: boolean): void => setPerCandidateAt(on ? place : null);
  // The wider dig goes only with the note that tells its debaters what each path argues, and is offered only with its own share known:
  // never one path's share for it, and never none.
  const signed = state.kind === "READY" && props.wide !== undefined && state.brief.note_per_candidate !== undefined ? state.candidatePaths : null;
  const wideShare = signed === null || props.wide === undefined ? null : props.wide.shareLine(signed.length);
  const candidatePaths = wideShare === null ? null : signed;
  const count = candidatePaths?.length ?? 0;
  // Why the wider dig cannot start now, in the existing words where there are some: the plan's widest, or the quota left.
  const wideRefusal = candidatePaths === null || props.wide === undefined ? null
    : props.wide.picks ? t(catalog, "v4.digBrief.perCandidateWithViews")
    : props.wide.widest !== null && props.wide.widest < count
      ? (props.wide.free ? tPlural(catalog, "v4.start.freeLine", props.wide.widest, props.wide.locale) : t(catalog, "v4.digBrief.perCandidateTooWide", { count: props.wide.widest }))
      : props.wide.over(count) ? t(catalog, "v4.digBrief.perCandidateOver") : null;
  const wide = perCandidate && candidatePaths !== null && wideRefusal === null;
  // With the width choice shown, each option says its own share and Start says none; without it, the one path's share beside Start.
  const startShare = candidatePaths === null ? props.shareLine : null;
  const box = useRef<HTMLTextAreaElement | null>(null);
  const status = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (editing) box.current?.focus();
  }, [editing]);
  const offer = props.questionOffer;
  const appliedOffer = useRef(0);
  useEffect(() => {
    if (offer === undefined || offer.serial === appliedOffer.current) return;
    appliedOffer.current = offer.serial;
    setChanged(pageText(offer.text));
    setEditing(true);
    box.current?.focus();
  }, [offer]);
  // The brief takes the dig button's place: focus moves to its first line, so a keyboard or screen reader follows it.
  useEffect(() => {
    status.current?.focus({ preventScroll: true });
  }, []);
  // A refusal that says the page is out of date is told only once the page was read again; meanwhile the box waits as for its brief.
  const change = state.kind === "REFUSED" ? pageChangeOf(state.code) : null;
  const [told, setTold] = useState<Readonly<{ state: unknown; key: string }> | null>(null);
  const here = useRef(true);
  useLayoutEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const host = useRef(props);
  useEffect(() => { host.current = props; });
  // Held while the brief is asked again too, when the box does not show them.
  const typed: readonly DigTypedWords[] = [
    ...(question !== null && question.trim() !== "" && question.trim() !== offered.trim() ? [{ of: "QUESTION" as const, text: question.trim(), ...ownQuestion }] : []),
    ...[...answers.values()].filter((one) => one.other && one.answer.trim() !== "").map((one) => ({ of: "ANSWER" as const, text: one.answer.trim() }))
  ];
  useWordsInBox(typed);
  const typedNow = useRef(typed);
  useLayoutEffect(() => { typedNow.current = typed; });
  useEffect(() => {
    if (state.kind !== "REFUSED" || change === null) return;
    const { onPageChanged, refusalWords, request: { place } } = host.current;
    if (onPageChanged === undefined) return;
    const plain = refusalKey(state.code, refusalWords ?? "PUBLIC");
    // The box this brief stands in: on a public page it also holds the person's views.
    const own = status.current?.closest("[data-public-dig]") ?? status.current?.closest("[data-dig-brief]") ?? null;
    void onPageChanged(change, own).catch(() => NOT_DRAWN).then((read) => {
      const key = redrawnDigCauseKey(change, read, [place]) ?? plain;
      if (here.current) setTold({ state, key });
      else host.current.onLeftBehind?.(t(catalog, key), typedNow.current);
    });
    // Once for each refusal read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const redrawing = change !== null && props.onPageChanged !== undefined && told?.state !== state;
  const waiting = state.kind === "WAITING" || redrawing;
  const refused = state.kind === "REFUSED" && !redrawing;
  // The person's own words stay theirs once they changed the question; until then it follows the brief as it arrives.
  const shown = question ?? offered;
  const start = (): void => {
    if (waiting || refused || props.blocked === true) return;
    const written = shown.trim().length === 0 ? offered : shown;
    // No brief, and the point's own words as they were: the dig goes as a dig without a brief goes.
    if (brief === null && written.trim() === props.fallback.trim()) {
      props.onStart();
      return;
    }
    const given: PurposeAnswer[] = (brief?.questions ?? []).flatMap((asked) => {
      const one = answers.get(asked.text);
      return one === undefined || one.answer.trim().length === 0 ? [] : [{ question: asked.text, answer: one.answer.trim() }];
    });
    const typed = [...answers.values()].filter((one) => one.other && one.answer.trim().length > 0).map((one) => one.answer.trim());
    // The note for the debaters: one path for each candidate goes with the note that tells each path to argue how likely its candidate is
    // and what would follow from it (the brief wrote it in the debate's language); one path, with the note that weighs them together.
    const note = brief === null ? null : wide ? brief.note_per_candidate ?? null : brief.note_for_debaters;
    props.onStart({ question: written.trim(), answers: given, ...(note === null ? {} : { note }),
      ownWords: [...(question !== null && written.trim() !== offered.trim() ? [written.trim()] : []), ...typed],
      ...(ownQuestion.own === undefined ? {} : { ownQuestion: ownQuestion.own }),
      // One path for each candidate: the candidates go as the server signed them, whatever the person made of the question.
      ...(wide ? { paths: candidateStartPaths(candidatePaths!) } : {}),
      // The brief's lines as the server signed them: at Start it can tell the ones kept as they were from the person's own.
      ...(state.kind === "READY" && state.wordsRef !== null ? { wordsRef: state.wordsRef } : {}),
      ...(brief === null ? {} : { made: true as const }) });
  };
  const editor = (
    <div className="field">
      <label className="label" htmlFor={`${ids}-question`}>{t(catalog, brief === null ? "v4.digBrief.noneLabel" : "v4.digBrief.editLabel")}</label>
      <textarea id={`${ids}-question`} ref={box} className="textarea" rows={3} dir="auto" value={shown} maxLength={QUESTION_MAX_CHARS}
        onChange={(event) => setChanged(writtenOver(changed ?? pageText(shown), event.target.value))} data-dig-brief-edit="" />
    </div>
  );
  return (
    <div className="stack g12 m4DigBrief" data-dig-brief={redrawing ? "waiting" : state.kind.toLowerCase()} aria-busy={waiting ? "true" : undefined}>
      {/* The brief's first line: where focus lands when it takes the dig button's place, and where its state is said. */}
      <p ref={status} tabIndex={-1} className="sm t2 m4DigBriefStatus" role={refused ? "alert" : "status"}
        {...(waiting ? { "data-dig-brief-waiting": "" } : state.kind === "NONE" ? { "data-dig-brief-none": "" } : refused ? { "data-dig-brief-refused": "" } : {})}>
        {waiting ? t(catalog, "v4.digBrief.preparing") : state.kind === "NONE" ? t(catalog, "v4.digBrief.none")
          : refused && state.kind === "REFUSED" ? t(catalog, told?.state === state ? told.key : refusalKey(state.code, props.refusalWords ?? "PUBLIC")) : t(catalog, "v4.digBrief.ready")}
      </p>
      {props.againWords === undefined || (state.kind !== "READY" && state.kind !== "NONE") ? null : (
        <p className="err" role="alert" data-dig-brief-again="">{state.kind === "READY" ? props.againWords.ready : props.againWords.none}</p>
      )}
      {state.kind === "NONE" ? editor : null}
      {brief === null ? null : (
        <>
          <section className="stack g4" aria-labelledby={`${ids}-goal`}>
            <p className="sm b" id={`${ids}-goal`}>{t(catalog, "v4.digBrief.goalHeading")}</p>
            {editing ? editor : (
              <div className="row g8 between">
                <p className="m4DigBriefGoal" dir="auto" data-dig-brief-goal="">{shown}</p>
                <button type="button" className="btn quiet sm" onClick={() => setEditing(true)} data-dig-brief-edit-open=""
                  aria-label={t(catalog, "v4.digBrief.editAria")}>
                  {t(catalog, "v4.digBrief.edit")}
                </button>
              </div>
            )}
            <p className="sm t2" dir="auto">{t(catalog, "v4.digBrief.doneWhen", { text: brief.done_when })}</p>
          </section>
          {brief.already_found.length === 0 ? null : (
            <section className="stack g4" aria-labelledby={`${ids}-found`}>
              <p className="sm b" id={`${ids}-found`}>{t(catalog, "v4.digBrief.alreadyHeading")}</p>
              <ul className="sm" data-dig-brief-found="">
                {brief.already_found.map((line) => <li key={line} dir="auto">{line}</li>)}
              </ul>
            </section>
          )}
          {brief.questions.length === 0 ? null : (
            <section className="stack g8" aria-labelledby={`${ids}-ask`}>
              <p className="sm b" id={`${ids}-ask`}>{t(catalog, "v4.digBrief.questionsHeading")}</p>
              {brief.questions.map((asked) => (
                <BriefQuestion key={asked.text} question={asked} given={answers.get(asked.text) ?? null} catalog={catalog}
                  onGiven={(given) => setAnswers((before) => {
                    const next = new Map(before);
                    if (given === null) next.delete(asked.text);
                    else next.set(asked.text, given);
                    return next;
                  })} />
              ))}
            </section>
          )}
          {brief.needs_facts && !props.searchesWeb ? (
            <section className="stack g4" aria-labelledby={`${ids}-facts`} data-dig-brief-facts="">
              <p className="sm b" id={`${ids}-facts`}>{t(catalog, "v4.digBrief.factsHeading")}</p>
              <p className="sm t2">{t(catalog, "v4.digBrief.facts")}</p>
            </section>
          ) : null}
          <section className="stack g4" aria-labelledby={`${ids}-wide`}>
            <p className="sm b" id={`${ids}-wide`}>{t(catalog, "v4.digBrief.wideHeading")}</p>
            {candidatePaths === null || props.wide === undefined ? (
              <p className="sm" data-dig-brief-wide="">{t(catalog, "v4.digBrief.onePath")}</p>
            ) : (
              <fieldset className="stack g4" data-dig-brief-wide="" aria-labelledby={`${ids}-wide`}>
                {/* Each choice beside the first line of its words (never wrapped onto a line of its own above them). */}
                <label className="row g8 sm top" data-dig-brief-wide-choice="">
                  <input type="radio" name={`${ids}-wide-choice`} checked={!wide} onChange={() => setPerCandidate(false)} data-dig-brief-wide-one="" />
                  <span className="grow">{t(catalog, "v4.digBrief.onePath")}{props.shareLine === null ? null : <span className="t2"> {props.shareLine}</span>}</span>
                </label>
                <label className="row g8 sm top" data-dig-brief-wide-choice="">
                  <input type="radio" name={`${ids}-wide-choice`} checked={wide} disabled={wideRefusal !== null}
                    aria-describedby={wideRefusal === null ? undefined : `${ids}-wide-why`} onChange={() => setPerCandidate(true)} data-dig-brief-wide-each="" />
                  <span className="grow">
                    {tPlural(catalog, "v4.digBrief.perCandidate", count, props.wide.locale)}
                    {wideRefusal !== null ? null : <span className="t2"> {wideShare}</span>}
                  </span>
                </label>
                {wideRefusal === null ? null : <p id={`${ids}-wide-why`} className="sm t2" data-dig-brief-wide-why="">{wideRefusal}</p>}
              </fieldset>
            )}
            <ul className="sm t2" aria-label={t(catalog, "v4.digBrief.candidates")} data-dig-brief-candidates="">
              {brief.candidates.map((candidate) => <li key={candidate} dir="auto">{candidate}</li>)}
            </ul>
          </section>
        </>
      )}
      {props.between ?? null}
      <div className="row g8 m4DigBtnRow">
        {refused ? null : (
          <button type="button" className="btn cta m4Btn m4Cta" disabled={props.disabled === true}
            aria-disabled={waiting || props.blocked === true ? "true" : undefined} onClick={start}
            data-dig-brief-start="">
            <I.search />{t(catalog, "v4.digBrief.start")}
          </button>
        )}
        {startShare === null ? null : <span className="sm t2 m4DigPeriod">{startShare}</span>}
        <button type="button" className="btn quiet sm" onClick={props.onCancel} data-dig-brief-cancel="">{t(catalog, "v4.digBrief.cancel")}</button>
      </div>
    </div>
  );
}
