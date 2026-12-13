"use client";

import { useRef, useState, type JSX, type ReactNode } from "react";
import type { ReplayCopy } from "./replayCopy";
import { ReplayEvidence, Scenario } from "./ReplayEvidence";
import { TransitScene } from "./TransitScene";

type Practice = { paidLabel: string; question: string; free: string; paid: string; objection: string; point: string };
type Side = 0 | 1;
type Props = {
  copy: ReplayCopy;
  locale: string;
  practice: Practice | null;
  plansHref: string;
  children: ReactNode;
  signup: ReactNode;
};

// No submission or model work. Even the saved debate only receives public excerpts.
export function LandingReplay({ copy: c, locale, practice, plansHref, children, signup }: Props): JSX.Element {
  const [side, setSide] = useState<Side | null>(null);
  const [answered, setAnswered] = useState(false);
  const [open, setOpen] = useState(false);
  const play = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const names = [c.metro, c.lanes];
  const phase = answered ? 3 : side === null ? 1 : 2;
  function showAnswer() {
    setAnswered(true);
    requestAnimationFrame(() => play.current?.focus());
  }
  function reset() {
    setSide(null);
    setAnswered(false);
    setOpen(false);
    requestAnimationFrame(() => next.current?.focus());
  }
  function expand() {
    setOpen(true);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start" });
    });
  }
  return <>
    <div className="replayIntro">
      <div className="replayPitch">
        {children}
        <div className="actions">
          {signup}
          <button type="button" className="replayText" onClick={answered ? reset : showAnswer}>
            {answered ? c.again : c.skip} →
          </button>
        </div>
        {practice && <p className="replayTerms">{c.terms}</p>}
      </div>
      <section className="replayGame" id="example" data-phase={phase} aria-label={c.example}>
        <TransitScene choice={side}/>
        <div className="replayBody">
          <div className="replayLine"><b>{c.example}</b><span>{phase} / 3</span></div>
          <div aria-live="polite" aria-atomic="true">
            {answered ? <>
              <h2>{c.verdict}</h2><p>{c.why}</p>
            </> : side === null ? <>
              <h2>{c.question}</h2><p>{c.choose}</p>
            </> : <>
              <h2>{names[side]}</h2><p>{side === 0 ? c.metroFor : c.busFor}</p>
              <strong>{c.challenge}</strong><p>{side === 0 ? c.metroAgainst : c.busAgainst}</p>
            </>}
          </div>
          {answered ? <button type="button" className="replayGo" ref={play} aria-expanded={open}
            aria-controls="replay-walk" onClick={expand}>{c.play} ↓</button> :
            side === null ? <div className="replayChoices">
              {([0, 1] as const).map(i => <button key={i} ref={i === 0 ? next : undefined} type="button"
                onClick={() => { setSide(i); requestAnimationFrame(() => next.current?.focus()); }}>
                {names[i]}</button>)}
            </div> : <div className="replayChoices">
              <button type="button" onClick={() => setSide(side === 0 ? 1 : 0)}>{c.switch}</button>
              <button type="button" ref={next} className="replayGo" onClick={showAnswer}>{c.reveal} →</button>
            </div>}
        </div>
      </section>
    </div>
    <section hidden={!open} className="replayWalk" id="replay-walk" aria-labelledby="replay-title">
      <h2 id="replay-title" ref={heading} tabIndex={-1}>{c.details}</h2>
      {open && <Walkthrough copy={c} locale={locale} practice={practice} side={side} plansHref={plansHref}
        close={() => { setOpen(false); play.current?.focus(); }}/>}
    </section>
  </>;
}

function Walkthrough({ copy: c, locale, practice, plansHref, side, close }:
  Omit<Props, "children" | "signup"> & { side: Side | null; close: () => void }): JSX.Element {
  const [fares, setFares] = useState(false);
  const [step, setStep] = useState(0);
  const [guess, setGuess] = useState<number | null>(null);
  const [value, setValue] = useState(35);
  const position = useRef<HTMLDivElement>(null);
  const record = fares ? practice : null;
  const steps = [c.initial, c.reasoning, c.research, practice ? c.compare : c.result];
  const choices = fares ? [c.revenue, c.riders] : [c.first, c.second, c.unknown];
  const feedback = fares ? [c.collectionGuess, c.ridershipGuess] : [c.trainGuess, c.busGuess, c.dependsGuess];
  const props = { copy: c, locale, value, onChange: setValue, fares };
  function go(index: number) {
    setStep(index);
    const nav = position.current;
    nav?.querySelectorAll("button")[index]?.focus({ preventScroll: true });
    if (nav && nav.getBoundingClientRect().top < 76) nav.scrollIntoView({ block: "start" });
  }
  function changeCase(next: boolean) {
    if (next === fares) return;
    setFares(next);
    setValue(next ? 50 : 35);
    setGuess(null);
    go(0);
  }
  const answer = record ? <p data-ai-generated="true">{record.free}</p> : <p>{c.noWeb}</p>;
  return <>
    {practice && <div className="replayChoices">
      <button type="button" aria-pressed={!fares} onClick={() => changeCase(false)}>{c.scenario}</button>
      <button type="button" aria-pressed={fares} onClick={() => changeCase(true)}>{c.recorded}</button>
    </div>}
    <div className="replaySteps" ref={position}>
      {steps.map((label, index) => <button key={index} type="button" aria-current={index === step ? "step" : undefined}
        className={index <= step ? "reached" : ""} onClick={() => go(index)}>
        <span>{index < step ? "✓" : index + 1}</span>{label}
      </button>)}
    </div>
    <div className="replayLayout">
      <div className="replayContext">
        <h3>{record ? record.question : c.question}</h3>
        {!fares && side !== null && <strong>{c.selected} · {side === 0 ? c.metro : c.lanes}</strong>}
        <p className="replayNote">{fares ? c.runs : c.demo}</p>
        {step >= 2 && <Scenario {...props}/>}
        <button type="button" className="replayText" onClick={close}>{c.close} ↑</button>
      </div>
      <div className="replayPage" key={step} aria-live="polite">
        {step === 0 && <>
          <strong>{fares ? c.arguments : c.metro}</strong>
          <p>{fares ? c.faresFor : c.metroFor}</p>
          <strong>{fares ? c.recordedPoint : c.lanes}</strong>
          {record ? <p data-ai-generated="true">{record.objection}</p> : <p>{c.busFor}</p>}
        </>}
        {step === 1 && <>
          <strong>{practice ? c.free : c.reasoning}</strong>{answer}
          <h3>{fares ? c.trial : c.factQuestion}</h3>
          {fares && <p>{c.trialHint}</p>}
          <div className="replayChoices">{choices.map((label, index) =>
            <button type="button" key={label} onClick={() => { setGuess(index); go(2); }}>{label}</button>)}</div>
        </>}
        {step === 2 && <>
          {guess !== null && <div className="replayFeedback">
            <strong>{c.prediction} · {choices[guess]}</strong>
            <p>{feedback[guess]}</p>
          </div>}
          <ReplayEvidence copy={c} fares={fares}/>
        </>}
        {step === 3 && <>
          <strong>{practice ? c.free : c.reasoning}</strong>{answer}
          <strong>{record ? record.paidLabel : practice ? c.paid : c.research}</strong>
          {record ? <>
            <p data-ai-generated="true">{record.paid}</p>
            <p data-ai-generated="true">{record.point}</p>
            <p>{c.limitation}</p>
            <a href="#twice">{c.recordLink} ↓</a>
          </> : <p>{c.pilot}</p>}
          <button type="button" className="replayText" onClick={() => go(2)}>{c.jump}</button>
          <h3>{c.action}</h3>
          <div className="replayChoices">
            <a className="replayGo" href="/sign-up?next=%2Fdebates">{c.signup} →</a>
            {practice && <a href={plansHref}>{c.plans}</a>}
          </div>
        </>}
        <div className="replayControls">
          {step > 0 && <button type="button" className="replayText" onClick={() => go(step - 1)}>← {c.previous}</button>}
          {step < 3 ? <button type="button" className={step === 1 ? "replayText" : "replayGo"}
            onClick={() => { if (step === 1) setGuess(null); go(step + 1); }}>
            {step === 1 ? c.check : steps[step + 1]} →
          </button> : practice && <button type="button" className="replayText" onClick={() => changeCase(!fares)}>{c.alternate} →</button>}
        </div>
      </div>
    </div>
  </>;
}
