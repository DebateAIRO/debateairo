"use client";
import Link from "next/link";
import { createContext, useContext, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ContractHttpError, PublicFlagRequestSchema, type PublicFlagAnswer, type PublicFlagToTeam, type PublicFlagToTeamAnswer, type PublicFlagToTeamRequest } from "@debateai/contract";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import { contractClient, validateSession } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { SignInAndSend, SignInEndedLine, useSignInToSend } from "@/components/auth/SignInToSend";
import { throughSignIn } from "@/lib/signInAgain";
import { signInEnded } from "@/lib/signInEnd";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { I, Spot, Tile } from "@/components/ui/kit";
import { usePublicSessionTurn, usePublicSignedIn } from "@/components/v4/V4PublicSession";
import { V4ReportToTeam, stampLanded, type ReportToTeamPhase } from "@/components/v4/V4ReportToTeam";
import { usePrivateCopyLane } from "@/lib/v4/privateCopy";
import { pageText, typedPartOf, writtenOver, writtenOverOf, type WrittenOver } from "@/lib/v4/typedPart";
import { useWordsInBox } from "@/lib/v4/wordsInBoxes";

/**
 * Decision 35: "Report a problem" on a public page (r2-14). Signed in: what is wrong and where, then one line back, never who else reported or why a
 * refusal was one. Signed out: sign-in, and the address, so people without an account can still reach us (Terms section 10). English under the V4
 * convention. public-f5: the form closes at once with a thank-you, and the check's answer replaces it later in the same quiet line by the link, so nobody
 * watches the check; a box left too short says so under it; focus goes into the form when it opens and back to the link when it closes. The session is the
 * page's one read (public-f13).
 * public-f4 (owner review, 3 Nov): the link sits in the page's top bar and at the foot of each question, where the form already knows which question is
 * meant (`where`). The redesign (18-public-help.js, 28 Nov): the form is the design's dialog over the page, its own good-faith sentence on the orange
 * tint. Round two (30 Nov, PublicDebateReportSent; the design now wins over public-f5): once sent, the dialog stays open and says so inside it, the
 * design's "Thank you." over its line: first that it is sent and the answer will show here, then the check's answer in its place. Focus moves onto
 * that statement (a status, so the answer is read out when it comes). Closed before the answer came, the answer lands in the quiet line by the link
 * instead, as before; a send that failed goes back to the form, the words kept, with the failure said in it.
 * ACCESS-12 (the wave-2 checks, 4 Nov): the form is a real dialog, through the site's one dialog helper (components/dialogSurface.ts: the shared modal
 * semantics): named "Report a problem", focus goes into it and Tab and Shift+Tab stay inside it, the page behind is hidden from screen readers and covered,
 * so a tap or click beside it closes it (on a phone the sheet's page cannot be reached), and Escape, Cancel or that tap give focus back to the link.
 * THE DSA NOTICES (6 Nov, D5): a report is a notice (Art 16), so the form asks for the reporter's good-faith statement (Art 16(2)(d)) as a required box,
 * and the line a refusal ends on is true whatever stopped it: no person has read it, and here are the routes. The server says which of three it was, never why.
 * STRAIGHT TO THE TEAM (the owner's pick of 30 Dec 2026; V4ReportToTeam.tsx, migration 0304): a stopped report keeps its words, and its dialog offers to
 * send it to a person with one press, three times a day. What is left of the three is read once the report is stopped; when that read fails the line
 * above stands as it was. Closed before the press, the quiet line by the link says that nobody has read it and leads back to the dialog.
 */

/**
 * What the page does once a report sent from it hid the debate: nothing of the debate stays on screen, so the dialog goes with it, and the
 * page says the report's answer itself (V4ReportHidIt). Null: the page has no such way, and the dialog says the answer.
 */
export const PublicReportHidItContext = createContext<(() => void) | null>(null);

/** The answer to the report that hid the debate, said by the page the dialog went from. */
export function V4ReportHidIt({ catalog }: Readonly<{ catalog: MessageCatalog }>) {
  return <p className="t2" role="status" data-public-report-hid-it="">{t(catalog, "v4.public.flag.HIDDEN")}</p>;
}

/**
 * The open form's dialog: the site's shared modal helpers (useHideOutside and useModalSurface, as useDialogSurface combines
 * them), and the cover around it that closes it (it holds the page behind). Focus goes into the form's first box when the
 * form is there (public-f5), else onto the dialog itself, which says its name. The redesign: the dialog is around the debate,
 * not in it, so it carries the crest and the two lights (the engine itself), and an orange mark while it asks.
 */
function FlagDialog({ id, label, closeLabel, asks, onClose, toggle, initialFocus, children }: Readonly<{
  id: string; label: string; closeLabel: string; asks: boolean; onClose: () => void; toggle: RefObject<HTMLButtonElement | null>;
  initialFocus: RefObject<HTMLElement | null> | null; children: ReactNode;
}>) {
  const dialog = useRef<HTMLDivElement | null>(null);
  const titleId = `${id}-title`;
  useHideOutside(dialog);
  useModalSurface(true, { containerRef: dialog, initialFocusRef: initialFocus ?? dialog, onClose, returnFocusRef: toggle });
  return (
    // A press on the cover keeps focus where it is until the click closes the form (the page's <main> would take it); a press inside the dialog
    // is the dialog's own.
    <div className="scrim pd-scrim" data-public-flag-scrim=""
      onMouseDown={(event) => { if (event.target === event.currentTarget) event.preventDefault(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialog} className="dlg stack pd-flag crest lit" id={id} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        <div className="pd-flagH">
          {asks ? <Tile icon="warn" kind="ask" /> : null}
          <h2 className="h-sec" id={titleId}>{label}</h2>
          <button type="button" className="ibtn bare" aria-label={closeLabel} onClick={onClose}><I.x /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
export function V4PublicFlag(props: FlagProps) {
  // Somebody else on the page: a form of their own, closed.
  return <Flag key={usePublicSessionTurn()} {...props} />;
}
type FlagProps = Readonly<{
  publicRef: string; catalog: MessageCatalog;
  /** At the foot of a question: that question, already written in "Where is the problem?" (the person can still change it). */
  where?: string;
  /** "top": in the page's head, beside "Copy link"; "foot": at the foot of a question. */
  placement?: "top" | "foot";
  send?: (publicRef: string, body: Readonly<{ where: string; claim: string; good_faith: true }>) => Promise<PublicFlagAnswer>;
  /** What is left of the day's three, and the press that sends a stopped report straight to the team. */
  readToTeam?: (publicRef: string) => Promise<PublicFlagToTeam>;
  sendToTeam?: (publicRef: string, body: PublicFlagToTeamRequest) => Promise<PublicFlagToTeamAnswer>;
  /** For the counts and their plural forms. */
  locale: string;
  readSession?: () => Promise<unknown>;
}>;
/** A report the automatic check stopped, its words kept for the press that sends it to a person. `readReport`: the check did read it (null: it did not run).
 * `requestId` is that press's: one tried again is the same. */
type Stopped = Readonly<{ where: WrittenOver; claim: string; left: number; aDay: number; readReport: string | null; requestId: string; phase: ReportToTeamPhase; failed: boolean }>;
const inTheAir = (stopped: Stopped | null): boolean => stopped?.phase === "SENDING" || stopped?.phase === "SIGNING_IN";

function Flag({ publicRef, catalog, where: whereShown, placement = "top", send = (ref, body) => contractClient.flagPublicDebate(ref, body),
  readToTeam = (ref) => contractClient.readFlagToTeam(ref), sendToTeam = (ref, body) => contractClient.sendFlagToTeam(ref, body), locale,
  readSession = validateSession }: FlagProps) {
  const ids = useId();
  const signedIn = usePublicSignedIn(readSession);
  const hidIt = useContext(PublicReportHidItContext);
  // A private copy is the person's own: nothing of it goes to the team from a report, so its view offers none.
  const inPrivateCopy = usePrivateCopyLane() !== null;
  const [open, setOpen] = useState(false);
  /** Null until the person changes it: it then says the question as the page has it now. */
  const [changed, setChanged] = useState<WrittenOver | null>(null);
  const filledIn = (whereShown ?? "").slice(0, 300);
  const where = changed?.text ?? filledIn;
  const [claim, setClaim] = useState("");
  // The question the page wrote in "where" is not the person's.
  const ownWhere = changed === null ? "" : typedPartOf(changed);
  const [stopped, setStopped] = useState<Stopped | null>(null);
  const stoppedWhere = stopped === null || stopped.phase === "SENT" ? "" : typedPartOf(stopped.where);
  useWordsInBox([...(ownWhere === "" ? [] : [{ of: "REPORT_WHERE" as const, text: where, ...(ownWhere === where.trim() ? {} : { own: ownWhere }) }]),
    { of: "REPORT_CLAIM", text: claim },
    ...(stopped === null || stoppedWhere === "" ? [] : [{ of: "REPORT_WHERE" as const, text: stopped.where.text, ...(stoppedWhere === stopped.where.text.trim() ? {} : { own: stoppedWhere }) }]),
    ...(stopped === null || stopped.phase === "SENT" ? [] : [{ of: "REPORT_CLAIM" as const, text: stopped.claim }])]);
  const [goodFaith, setGoodFaith] = useState(false);
  const [tooShort, setTooShort] = useState<Readonly<{ where: boolean; claim: boolean; goodFaith: boolean }>>({ where: false, claim: false, goodFaith: false });
  const [sending, setSending] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  /** What the open dialog says once the report is sent: WAIT until the check answers, then the answer (null: the form). STOPPED: `stopped`, with its way to the team. */
  const [sent, setSent] = useState<"WAIT" | "STOPPED" | PublicFlagAnswer["state"] | null>(null);
  /** The last send failed while the dialog was open: the form says so, with the words kept. */
  const [failed, setFailed] = useState(false);
  const over = useSignInToSend(open && signedIn === true);
  const openRef = useRef(false);
  openRef.current = open;
  const sentBox = useRef<HTMLDivElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const whereField = useRef<HTMLInputElement>(null);
  const claimField = useRef<HTMLTextAreaElement>(null);
  const goodFaithField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open && signedIn === true) whereField.current?.focus();
  }, [open, signedIn]);
  // A page left for a sign-in with Google comes back with the words as typed, and a report that was being sent goes again. The form in the
  // page's head takes them all: one at the foot of a question is there only while that question is open.
  const [sendsAgain, setSendsAgain] = useState<"FORM" | "TEAM" | null>(null);
  const written = changed !== null || claim.trim() !== "";
  // A report being written goes before a stopped one that is closed; the closed one goes too when nothing is being written.
  const carry = () => (stopped !== null && stopped.phase !== "SENT" && (sent === "STOPPED" || !(sending || (open && written)))
    ? { for: inTheAir(stopped) ? "REQUEST" as const : null, data: { stopped, shut: sent !== "STOPPED" }, to: `report:${publicRef}` }
    : sending || (open && written)
    ? { for: sending ? "REQUEST" as const : null, data: { where: changed ?? pageText(filledIn), claim, goodFaith }, to: `report:${publicRef}` } : null);
  useSignInTrip(placement === "top" ? `report:${publicRef}` : `report:${publicRef}:${ids}`, {
    carry,
    ready: placement === "top" && signedIn === true && !inPrivateCopy,
    putBack: (data, goes) => {
      const kept = data as Readonly<{ where: WrittenOver; claim: string; goodFaith: boolean; stopped?: Stopped; shut?: boolean }>;
      if (kept.stopped !== undefined) {
        const where = writtenOverOf(kept.stopped.where);
        if (where === null) throw new Error("REPORT_NOT_READ");
        setStopped({ ...kept.stopped, where, phase: "READY", failed: false });
        if (kept.shut === true) return;
        setSent("STOPPED");
        setOpen(true);
        setSendsAgain(goes ? "TEAM" : null);
        return;
      }
      setChanged(writtenOverOf(kept.where));
      setClaim(kept.claim);
      setGoodFaith(kept.goodFaith);
      setOpen(true);
      setSendsAgain(goes ? "FORM" : null);
    }
  });
  useEffect(() => {
    if (sendsAgain === null) return;
    setSendsAgain(null);
    if (sendsAgain === "TEAM") void toTeam(null);
    else sendButton.current?.form?.requestSubmit();
  }, [sendsAgain]);
  function close() {
    setOpen(false);
    setTooShort({ where: false, claim: false, goodFaith: false });
    setFailed(false);
    // An answer already said in the dialog is done with: the next press opens a fresh form. A check still running keeps
    // its statement, so reopening shows it, and its answer lands in the quiet line if the dialog is shut when it comes.
    setSent((now) => (now === "WAIT" || (now === "STOPPED" && inTheAir(stopped)) ? now : null));
    if (stopped?.phase === "SENT") setStopped(null);
    toggle.current?.focus();
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    close();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const body = PublicFlagRequestSchema.safeParse({ where, claim, good_faith: goodFaith });
    if (!body.success) {
      // Spaces only, too little to act on, or the box not ticked: a short line under that field, and focus on the first. Nothing is sent.
      const short = {
        where: !PublicFlagRequestSchema.shape.where.safeParse(where).success,
        claim: !PublicFlagRequestSchema.shape.claim.safeParse(claim).success,
        goodFaith: !goodFaith
      };
      setTooShort(short);
      (short.where ? whereField.current : short.claim ? claimField.current : goodFaithField.current)?.focus();
      return;
    }
    const first = over.first();
    setFailed(false);
    setLine(null);
    // Nothing is sent before the sign-in this press makes, so the form stays until the report goes.
    if (first === undefined) setSent("WAIT");
    setSending(true);
    try {
      const answer = await throughSignIn(() => {
        setSent("WAIT");
        return send(publicRef, body.data);
      }, first === undefined ? {} : { first, returnFocus: sendButton });
      // Before the words are cleared: the page keeps them, to copy, when it takes the dialog away.
      if (answer.state === "HIDDEN") hidIt?.();
      // Stopped: what the person may still send to a person today, read while the dialog waits. Not known: the line that is true of every stop.
      const team = answer.state !== "NOT_FOUND" ? null : await readToTeam(publicRef).catch(() => null);
      // A report stopped before this one was kept until now: had this one failed, its words would still be here.
      setStopped(team === null ? null : { where: changed ?? pageText(filledIn), claim, left: team.left, aDay: team.a_day, readReport: team.read_report, requestId: crypto.randomUUID(), phase: "READY", failed: false });
      setChanged(null);
      setClaim("");
      setGoodFaith(false);
      if (team !== null) {
        setSent(openRef.current ? "STOPPED" : null);
      } else if (openRef.current) {
        setSent(answer.state);
      } else {
        setSent(null);
        setLine(t(catalog, `v4.public.flag.${answer.state}`));
      }
    } catch {
      // The words stay in the form, so trying again needs no retyping.
      setSent(null);
      // Not signed in: the line above the button says it, and the button is the way on.
      if (openRef.current) setFailed(signInEnded() === null);
      else setLine(t(catalog, "v4.public.flag.failed"));
    } finally {
      setSending(false);
    }
  }
  /** The press on the Key: the same words, to a person. A second press, or one while the first is away, is none. */
  const away = useRef(false);
  async function toTeam(key: HTMLButtonElement | null) {
    if (stopped === null || stopped.phase !== "READY" || stopped.left === 0 || away.current) return;
    away.current = true;
    const { requestId, claim: words } = stopped;
    const put = (next: Partial<Stopped>) => setStopped((now) => (now === null || now.requestId !== requestId ? now : { ...now, ...next }));
    const first = over.first();
    put({ phase: first === undefined ? "SENDING" : "SIGNING_IN", failed: false });
    try {
      const answer = await throughSignIn(async () => {
        put({ phase: "SENDING" });
        const [answered] = await Promise.all([sendToTeam(publicRef, { where: stopped.where.text, claim: words, good_faith: true, request_id: requestId, read_report: stopped.readReport }), stampLanded()]);
        return answered;
      }, { ...(first === undefined ? {} : { first }), ...(key === null ? {} : { returnFocus: { current: key } }) });
      if (answer.state === "NONE_LEFT") {
        put({ phase: "READY", left: 0 });
        if (!openRef.current) setSent(null);
      } else if (openRef.current) put({ phase: "SENT", left: answer.left });
      else {
        setStopped((now) => (now?.requestId === requestId ? null : now));
        setSent(null);
        setLine(t(catalog, "v4.public.flag.WITH_A_PERSON"));
      }
    } catch (error) {
      if (error instanceof ContractHttpError && error.status === 404) {
        // The debate left the public pages meanwhile, and no press can reach it: the line that is true of every stop, with its addresses.
        setStopped((now) => (now?.requestId === requestId ? null : now));
        setSent(openRef.current ? "NOT_FOUND" : null);
        if (!openRef.current) setLine(t(catalog, "v4.public.flag.NOT_FOUND"));
        return;
      }
      // The words and the stamp stay. Not signed in: the line above the button says it, and the button is the way on.
      put({ phase: "READY", failed: signInEnded() === null });
      if (!openRef.current) setSent(null);
    } finally {
      away.current = false;
    }
  }
  /** The way back to a stopped report. What is left is read again: it may be another day, or another tab may have used some. */
  function backToStopped() {
    const requestId = stopped?.requestId;
    setSent("STOPPED");
    setOpen(true);
    void readToTeam(publicRef).then(({ left }) => { setStopped((now) => (now === null || now.requestId !== requestId || now.phase !== "READY" ? now : { ...now, left })); }, () => undefined);
  }
  // The form gives way to the statement: focus goes onto it, inside the dialog, so it is read; a failed send gives the
  // form back, and focus goes to Send for another try.
  useEffect(() => {
    if (sent !== null) sentBox.current?.focus();
  }, [sent]);
  useEffect(() => {
    if (failed) sendButton.current?.focus();
  }, [failed]);
  const signIn = `/login?next=${encodeURIComponent(`/public/debate/${encodeURIComponent(publicRef)}`)}`;
  const whereHint = `${ids}-where-more`;
  const claimHint = `${ids}-claim-more`;
  const goodFaithHint = `${ids}-good-faith-more`;
  const more = (id: string, key: string) => (
    <p id={id} className="err" data-public-flag-more><I.warn /><span>{t(catalog, key)}</span></p>
  );
  // The owner's pick (29 Dec 2026, design D "Key"): in both places it is the same rose Key button with a flag, 44px high; it stands on a darker
  // edge, travels down onto it when pressed and stays down while its form is open. Its quiet line follows it.
  const Place = placement === "top" ? "span" : "div";
  // Stopped, and its dialog closed before the press: nobody has read it, and here is the way back.
  const waitsClosed = !open && stopped?.phase === "READY";
  if (inPrivateCopy) return null;
  return (
    <Place className={placement === "top" ? "pd-flagAt" : "sm pd-flagAt pd-flagFoot"} data-public-flag data-placement={placement} onKeyDown={onKeyDown}>
      <button ref={toggle} className="btn sm pd-rep" type="button" data-public-report aria-expanded={open}
        aria-controls={`${ids}-panel`} onClick={() => (open ? close() : setOpen(true))}>
        <I.flag />{t(catalog, "v4.public.report")}
      </button>
      <span className="sm t2 pd-flagLine" role="status" data-public-flag-line>{line ?? (!waitsClosed ? "" : <>
        {t(catalog, "v4.public.flag.stopped.title")}{" "}
        <button type="button" className="link pdT-see" data-report-to-team-open="" onClick={backToStopped}>{t(catalog, "v4.public.flag.stopped.see")}</button>
      </>)}</span>
      {!open ? null : (
        <FlagDialog id={`${ids}-panel`} label={t(catalog, "v4.public.report")} closeLabel={t(catalog, "v4.dig.close")} asks={signedIn === true && sent === null}
          onClose={close} toggle={toggle} initialFocus={signedIn === true ? (sent === null ? whereField : sentBox) : null}>
          {sent === "STOPPED" && stopped !== null ? (
            <V4ReportToTeam catalog={catalog} locale={locale} where={stopped.where.text} claim={stopped.claim} left={stopped.left} aDay={stopped.aDay} checked={stopped.readReport !== null}
              phase={stopped.phase} failed={stopped.failed} ended={over.ended} words={sentBox} onSend={(key) => { void toTeam(key); }} />
          ) : sent !== null ? (
            // The design's sent statement (PublicDebateReportSent): the done mark (its ring turns while the check runs),
            // "Thank you." and its line. A refusal has no thank-you: its one sentence is the whole of what it says (D5).
            <div ref={sentBox} className="pd-sent" role="status" tabIndex={-1} data-public-flag-sent={sent}>
              {sent === "NOT_FOUND" ? <Spot icon="info" kind="tell" /> : <Spot icon="tick" kind="done" run={sent === "WAIT"} />}
              <div>
                {sent === "NOT_FOUND" ? null : <p className="h-sec">{t(catalog, "v4.public.flag.sentTitle")}</p>}
                <p className="t2">{t(catalog, sent === "WAIT" ? "v4.public.flag.sentWait" : sent === "NOT_FOUND" ? "v4.public.flag.NOT_FOUND"
                  : sent === "HIDDEN" ? "v4.public.flag.HIDDEN.text" : "v4.public.flag.WITH_A_PERSON.text")}</p>
              </div>
            </div>
          ) : signedIn === false ? (
            <div className="stack g16" data-public-flag-signed-out>
              <p className="t2">{t(catalog, "v4.public.flag.signedOut")}</p>
              <div className="row g8"><Link className="btn" href={signIn}>{t(catalog, "v4.public.flag.signIn")}</Link></div>
            </div>
          ) : signedIn === null ? (
            <p className="t2" data-public-flag-waiting>{t(catalog, "v4.public.oneMoment")}</p>
          ) : (
            <form className="stack" noValidate onSubmit={(event) => { void submit(event); }} data-public-flag-form>
              <div className={`field${tooShort.where ? " bad" : ""}`}>
                <label className="label" htmlFor={`${ids}-where`}>{t(catalog, "v4.public.flag.where")}</label>
                <input
                  ref={whereField} id={`${ids}-where`} className="input" name="where" dir="auto" required maxLength={300} autoComplete="off" value={where}
                  aria-invalid={tooShort.where || undefined} aria-describedby={tooShort.where ? whereHint : undefined}
                  onChange={(event) => setChanged(writtenOver(changed ?? pageText(filledIn), event.target.value))}
                />
                {tooShort.where ? more(whereHint, "v4.public.flag.whereMore") : null}
              </div>
              <div className={`field${tooShort.claim ? " bad" : ""}`}>
                <label className="label" htmlFor={`${ids}-claim`}>{t(catalog, "v4.public.flag.claim")}</label>
                <textarea
                  ref={claimField} id={`${ids}-claim`} className="textarea" name="claim" dir="auto" required maxLength={2000} rows={4} value={claim}
                  aria-invalid={tooShort.claim || undefined} aria-describedby={tooShort.claim ? claimHint : undefined}
                  onChange={(event) => setClaim(event.target.value)}
                />
                {tooShort.claim ? more(claimHint, "v4.public.flag.claimMore") : null}
              </div>
              {/* The one sentence being vouched for sits on the orange tint; the box is a real checkbox, drawn as the design's. */}
              <div className="say">
                <label className={`chk${goodFaith ? " on" : ""}`} htmlFor={`${ids}-good-faith`}>
                  <input
                    ref={goodFaithField} id={`${ids}-good-faith`} className="sr" type="checkbox" name="goodFaith" required checked={goodFaith}
                    aria-invalid={tooShort.goodFaith || undefined} aria-describedby={tooShort.goodFaith ? goodFaithHint : undefined}
                    onChange={(event) => setGoodFaith(event.target.checked)}
                  />
                  <span className="chkBox" aria-hidden="true"><I.tick /></span>
                  <span>{t(catalog, "v4.public.flag.goodFaith")}</span>
                </label>
              </div>
              {tooShort.goodFaith ? more(goodFaithHint, "v4.public.flag.goodFaithMore") : null}
              {failed ? <div className="note bad" role="alert" data-public-flag-failed=""><I.warn /><div><p className="t2">{t(catalog, "v4.public.flag.failed")}</p></div></div> : null}
              <SignInEndedLine ended={over.ended} catalog={catalog} />
              <div className="row g8">
                <button ref={sendButton} className="btn" type="submit" disabled={sending}>
                  {over.ended === null ? t(catalog, "v4.public.flag.send") : <SignInAndSend catalog={catalog} busy={sending} />}</button>
                <button className="btn out" type="button" onClick={close}>{t(catalog, "v4.public.flag.cancel")}</button>
              </div>
            </form>
          )}
        </FlagDialog>
      )}
    </Place>
  );
}
