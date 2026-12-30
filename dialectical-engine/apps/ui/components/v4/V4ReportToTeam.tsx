"use client";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { SignInAndSend, SignInEndedLine } from "@/components/auth/SignInToSend";
import { I, Spinner, Tile } from "@/components/ui/kit";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import type { SignInEnded } from "@/lib/signInEnd";

/**
 * A report the automatic check stopped (the owner's pick of 30 Dec 2026, design C "Three stamps"). What the check found, the person's own report
 * as a letter, and the day's three stamps, each with a person on it: a person reads every report sent from here. The Key puts the last stamp on
 * the letter and sends it straight to the team (0304); once it is there the stamp is postmarked and the Key stays down and says so. With none left
 * there is no Key: tomorrow, or the address. The routes of the law (a complaint, an out-of-court body, a court) stay one press away in every state.
 */
export type ReportToTeamPhase = "READY" | "SIGNING_IN" | "SENDING" | "SENT";
/** How long the stamp is in the air (.pdT-go in 18-public-help.css): a faster answer waits for it, so the postmark meets the stamp on the letter. */
const STAMP_LANDS_MS = 640;
export function stampLanded(): Promise<void> {
  const still = typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return still ? Promise.resolve() : new Promise((done) => { window.setTimeout(done, STAMP_LANDS_MS); });
}

/** One stamp, 64 by 80: the perforated edge, and three people in profile, so that no two of the day's are the same. */
const EDGE = "M0 0l1.70 0.00a2.3 2.3 0 0 0 4.60 0.00l3.40 0.00a2.3 2.3 0 0 0 4.60 0.00l3.40 0.00a2.3 2.3 0 0 0 4.60 0.00l3.40 0.00a2.3 2.3 0 0 0 4.60 0.00l3.40 0.00a2.3 2.3 0 0 0 4.60 0.00l3.40 0.00a2.3 2.3 0 0 0 4.60 0.00l3.40 0.00a2.3 2.3 0 0 0 4.60 0.00l3.40 0.00a2.3 2.3 0 0 0 4.60 0.00l1.70 0.00l0.00 1.70a2.3 2.3 0 0 0 0.00 4.60l0.00 3.40a2.3 2.3 0 0 0 0.00 4.60l0.00 3.40a2.3 2.3 0 0 0 0.00 4.60l0.00 3.40a2.3 2.3 0 0 0 0.00 4.60l0.00 3.40a2.3 2.3 0 0 0 0.00 4.60l0.00 3.40a2.3 2.3 0 0 0 0.00 4.60l0.00 3.40a2.3 2.3 0 0 0 0.00 4.60l0.00 3.40a2.3 2.3 0 0 0 0.00 4.60l0.00 3.40a2.3 2.3 0 0 0 0.00 4.60l0.00 3.40a2.3 2.3 0 0 0 0.00 4.60l0.00 1.70l-1.70 0.00a2.3 2.3 0 0 0 -4.60 0.00l-3.40 0.00a2.3 2.3 0 0 0 -4.60 0.00l-3.40 0.00a2.3 2.3 0 0 0 -4.60 0.00l-3.40 0.00a2.3 2.3 0 0 0 -4.60 0.00l-3.40 0.00a2.3 2.3 0 0 0 -4.60 0.00l-3.40 0.00a2.3 2.3 0 0 0 -4.60 0.00l-3.40 0.00a2.3 2.3 0 0 0 -4.60 0.00l-3.40 0.00a2.3 2.3 0 0 0 -4.60 0.00l-1.70 0.00l0.00 -1.70a2.3 2.3 0 0 0 0.00 -4.60l0.00 -3.40a2.3 2.3 0 0 0 0.00 -4.60l0.00 -3.40a2.3 2.3 0 0 0 0.00 -4.60l0.00 -3.40a2.3 2.3 0 0 0 0.00 -4.60l0.00 -3.40a2.3 2.3 0 0 0 0.00 -4.60l0.00 -3.40a2.3 2.3 0 0 0 0.00 -4.60l0.00 -3.40a2.3 2.3 0 0 0 0.00 -4.60l0.00 -3.40a2.3 2.3 0 0 0 0.00 -4.60l0.00 -3.40a2.3 2.3 0 0 0 0.00 -4.60l0.00 -3.40a2.3 2.3 0 0 0 0.00 -4.60l0.00 -1.70z";
const PEOPLE = [
  { turned: false,
    head: "M15 74C16 65 21 61.5 26.4 59.2C27.6 57 27.8 54.6 27.3 52.2C24.6 53.2 21.8 52.9 20.8 50.8C20.2 49.4 20.9 48.4 20.4 47.2C19.3 46.6 19.4 45.6 20.1 45C19.2 44.4 19.2 43.4 19.8 42.5C20 41.5 18.6 41.2 17.4 40.5C16.5 39.9 17 38.7 18.1 37.1C19.6 34.8 20 33 19.6 31C19.4 21.6 25.6 16 33.6 16C42.6 16 48 21.8 47.6 30C47.3 36 43.8 40 42.4 44.4C41.4 48.4 41.7 52.6 43 56.2C48 60 53.6 63.6 54.6 74Z",
    hair: "M19.8 29.4C25 29.6 29.6 27.4 31.8 24.2C32.2 30 34 33.6 36.8 36.4C39.2 38.8 41 41.4 42.4 44.4C43.8 40 47.3 36 47.6 30C48 21.8 42.6 16 33.6 16C26 16 20 21 19.8 29.4Z",
    lines: "M26.4 59.2C31 63 38.4 62 43 56.2" },
  { turned: true,
    head: "M10.500 74C11.500 66 17.500 62.600 26 60C27 58.600 27.400 57.300 27.400 56C24 57.800 20.600 56.600 19.600 53.200C19 51.200 19.600 49.200 20 47.600C19.100 46.900 19.200 45.800 19.900 45.100C19 44.400 19.100 43.400 19.600 42.400C19.800 41.400 18.200 41.100 16.900 40.400C16 39.800 16.500 38.500 17.700 36.900C19.200 34.600 19.600 33 19.200 30.600C18.900 27.600 19.200 25.400 20 23.400C17.400 21.600 18 17.400 21.600 16.200C25.600 13.400 33 13 38.400 15.600C44.600 18.400 47.400 24.400 46.600 31C46.200 35.400 44.800 38.600 44 42C43.400 46 43.800 52 44.600 56.400C50 60 55.800 63.400 56.800 74Z",
    hair: "M20 23.400C24 25.600 29 25.400 32.600 23.600C32.200 27.200 33 29.600 34.600 31.600C34 35.600 34.400 39.600 32 42.600C29.600 45.200 26.400 43.200 23.400 43.800C21.600 44.200 20.400 45.200 19.600 46.200L23.600 47.400L20 47.900C19.600 49.300 19 51.200 19.600 53.200C20.600 56.600 24 57.800 27.400 56C33.400 53.600 37 48 37.400 40.600C40.400 41.200 42.600 41.600 44 42C44.800 38.600 46.200 35.400 46.600 31C47.400 24.400 44.600 18.400 38.400 15.600C33 13 25.600 13.400 21.600 16.200C18 17.400 17.400 21.600 20 23.400Z",
    lines: "M26 60L31 67.200L37.600 61.800L44.600 56.600" },
  { turned: false,
    head: "M14 74C15 66 20.500 62.400 26.600 60C27.700 57.400 27.900 54.800 27.400 52.400C24.800 53.400 22 53 21 51C20.400 49.600 21 48.600 20.600 47.400C19.500 46.800 19.600 45.800 20.300 45.200C19.400 44.600 19.400 43.600 20 42.700C20.200 41.700 18.800 41.400 17.600 40.700C16.700 40.100 17.200 38.900 18.300 37.300C19.800 35 20.200 33.200 19.900 31.200C19.800 24.600 24.400 20 31 19.400C34 19.200 36 19.600 38 20.400C37.400 15.600 41.400 12 46 12.800C51 13.800 53 19 50.600 23C49.400 25 47.600 26 45.800 26.200C47 30.600 45.600 36 42.600 40.600C41 45 41.400 51 42.600 56.400C47.600 60 53.200 63.600 54.400 74Z",
    hair: "M20.200 28.600C25 27 30.400 28 34 32C36.600 35 39.600 38 42.600 40.600C45.600 36 47 30.600 45.800 26.200C47.600 26 49.400 25 50.600 23C53 19 51 13.800 46 12.800C41.400 12 37.400 15.600 38 20.400C36 19.600 34 19.200 31 19.400C25 20 20.600 23.600 20.200 28.600Z",
    lines: "M38 20.400C41.200 20.800 44.200 22.800 45.800 26.200M25.900 35.200a2.900 3.300 0 1 1-5.800 0a2.900 3.300 0 1 1 5.800 0ZM25.900 34.400L34.600 33.400M27.600 56.400C31.600 59.400 37.600 58.400 41.700 52.800M26.600 60C31.200 63.800 38.200 62.800 42.600 56.400" }
] as const;

function Stamp({ person }: Readonly<{ person: (typeof PEOPLE)[number] }>) {
  return (
    <svg className="pdT-art" viewBox="0 0 64 80" aria-hidden="true">
      <path className="pdT-paper" d={EDGE} /><rect className="pdT-field" x="6" y="6" width="52" height="68" rx="1.5" />
      <g transform={person.turned ? "translate(64) scale(-1 1)" : undefined}>
        <path className="pdT-head" d={person.head} /><path className="pdT-hair" d={person.hair} /><path className="pdT-lines" d={person.lines} />
      </g>
    </svg>
  );
}
/** The postmark: a round mark with a tick, and its waves. Drawn twice, dark ink on the stamp and the page's ink beside it. */
function Postmark({ on }: Readonly<{ on: "stamp" | "letter" }>) {
  return (
    <svg className={`pdT-mark ${on}`} viewBox="0 0 64 80" aria-hidden="true">
      <g transform="rotate(-10 6 58)" fill="none" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="4" cy="58" r="17" /><path strokeWidth="2.4" d="M-3.4 58.6l5 5 9.6-10.4" />
        <path d="M23 50q5-4 10 0t10 0 10 0 10 0M24 58q5-4 10 0t10 0 10 0 10 0M23 66q5-4 10 0t10 0 10 0 10 0" />
      </g>
    </svg>
  );
}

/** A sentence with its address as a link, and no word broken at its own hyphen ("v-a", "Trimiteți-o"). */
function Words({ text }: Readonly<{ text: string }>) {
  const parts = text.split(/([\w.-]+@[\w-]+(?:\.[\w-]+)+|[^\s-]+(?:-[^\s-]+)+)/u);
  return <>{parts.map((part, at) => (at % 2 === 0 ? part
    : part.includes("@") ? <a key={at} className="link" dir="ltr" href={`mailto:${part}`}>{part}</a>
      : <span key={at} className="pdT-whole">{part}</span>))}</>;
}
/** What is said now, over a hidden copy of what is said next or was said before, so the dialog keeps its height. */
function Held({ now, other }: Readonly<{ now: ReactNode; other: ReactNode }>) {
  return <div className="pdT-held">{other === null ? null : <div className="pdT-ghost" aria-hidden="true">{other}</div>}<div className="pdT-now">{now}</div></div>;
}

export function V4ReportToTeam({ catalog, locale, where, claim, left, aDay, checked, phase, failed, ended, words, onSend }: Readonly<{
  catalog: MessageCatalog; locale: string; where: string; claim: string;
  /** The stamps still held: while one is on its way it is among them; after it, it no longer is. */
  left: number;
  /** How many a person has a day: one stamp each. The database's own number (migration 0304). */
  aDay: number;
  /** The automatic check read a report of this person's here and found nothing. False: it did not run, and the text does not say it did. */
  checked: boolean;
  phase: ReportToTeamPhase; failed: boolean; ended: SignInEnded | null;
  words: RefObject<HTMLDivElement | null>; onSend: (key: HTMLButtonElement) => void;
}>) {
  const say = (key: string, vars?: Readonly<Record<string, string | number>>) => t(catalog, `v4.public.flag.stopped.${key}`, vars);
  const stamps = Array.from({ length: aDay }, (_, at) => PEOPLE[at % PEOPLE.length]!);
  const key = useRef<HTMLButtonElement>(null);
  const sent = phase === "SENT";
  const going = sent || phase === "SENDING";
  // The stamp that goes is the last of the row.
  const held = sent ? left + 1 : left;
  const after = held - 1;
  const none = held === 0;
  // The Key went (none is left after all): the words above say where to turn.
  useEffect(() => { if (none && document.activeElement === document.body) words.current?.focus(); }, [none, words]);
  useEffect(() => { if (failed) key.current?.focus(); }, [failed]);
  const count = (n: number) => (
    <p><b>{n === 0 ? say("noneLeft") : tPlural(catalog, "v4.public.flag.stopped.left", n, locale)}</b>
      <span>{n === 0 ? tPlural(catalog, "v4.public.flag.stopped.tomorrow", aDay, locale) : say("each")}</span></p>
  );
  const stopped = <><p className="pdT-h"><Words text={say("title")} /></p><p className="t2"><Words text={say(checked ? "checked" : "notChecked")} /></p></>;
  const thanks = <><p className="pdT-h"><Words text={say("thanks")} /><br /><Words text={say("willRead")} /></p><p className="t2"><Words text={say("withTeam")} /></p></>;
  return (
    <div className={`pdT is-${going ? (sent ? "sent" : "sending") : "ready"}`} data-report-to-team={phase} data-report-to-team-left={left}>
      <div ref={words} className="pdT-words" role="status" tabIndex={-1} data-report-to-team-says=""><Held now={sent ? thanks : stopped} other={none ? null : sent ? stopped : thanks} /></div>
      <div className="pdT-scene">
        <div className="pdT-letter">
          <p className="pdT-where sm"><I.flag /><span dir="auto">{where}</span></p><p className="pdT-claim" dir="auto">{claim}</p>
          <span className="pdT-place" aria-hidden="true">{none ? null : <Postmark on="letter" />}</span>
        </div>
        <div className="pdT-hold">
          <div className="pdT-mounts" aria-hidden="true">
            {stamps.map((person, at) => (
              <span key={at} className="pdT-mount" style={{ "--pdT-at": at } as React.CSSProperties}>
                {at >= held ? null : (
                  <span className={`pdT-stamp${going && at === after ? " pdT-go" : ""}`}><span className="pdT-rise"><span className="pdT-turn">
                    <Stamp person={person} />{at === after ? <Postmark on="stamp" /> : null}
                  </span></span></span>
                )}
              </span>
            ))}
          </div>
          <div className="pdT-count sm" data-report-to-team-count=""><Held now={count(going ? after : held)} other={none ? null : count(going ? held : after)} /></div>
        </div>
      </div>
      {failed ? <div className="note bad" role="alert" data-public-flag-failed=""><I.warn /><div><p className="t2">{t(catalog, "v4.public.flag.failed")}</p></div></div> : null}
      {none ? <div className="pdT-none"><Tile icon="mail" kind="ask" /><p><Words text={say("noneText")} /></p></div> : (
        <>
          <SignInEndedLine ended={sent ? null : ended} catalog={catalog} />
          {/* Not `disabled` while it is away: that would drop focus from it, and the person would lose their place. */}
          <button ref={key} type="button" className="pdT-key" data-report-to-team-send="" aria-disabled={phase === "READY" ? undefined : true} aria-busy={phase === "SENDING" || phase === "SIGNING_IN" ? "true" : undefined}
            onClick={(event) => { if (phase === "READY") onSend(event.currentTarget); }}>
            {sent ? <><I.tick /><span>{say("sent")}</span></> : phase === "SENDING" ? <><Spinner /><span>{say("sending")}</span></>
              : ended !== null ? <SignInAndSend catalog={catalog} busy={phase === "SIGNING_IN"} /> : <><I.send /><span><Words text={say("send")} /></span></>}
          </button>
        </>
      )}
      <details className="pdT-law sm"><summary>{say("routes")}<I.chev /></summary><p><Words text={say("routesText")} /></p></details>
    </div>
  );
}
