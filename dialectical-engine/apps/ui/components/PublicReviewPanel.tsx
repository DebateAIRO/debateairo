"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ContractHttpError, ModerationGroundSchema, ModerationSourceSchema, type ModerationGround, type ModerationSource, type PublicFlagQueue, type PublicReviewList, type PublicReviewPage } from "@debateai/contract";
import { createPublicReviewClient, NO_GROUND, publicationRefOf, type PublicReviewClient, type PublicReviewGround, type PublicReviewStepInput } from "../lib/publicReviewApi.js";
import { t, type MessageCatalog } from "../lib/i18n/translate.js";
import { holdsNoStaffSession } from "../lib/contractClient.js";
import { focusIsLost } from "../lib/focusGuard.js";
import staffEnglish from "../messages/en/staff.json";
import { CardGo, I } from "@/components/ui/kit";
import { Area, AskBox, Btn, Chk, Failed, Field, Hd, LogRow, None, Outcome, Plain, Rad, Select, Tag, Tray, tm } from "./staff/StaffParts";

/**
 * Decision 33, on the private team page, for the two accounts of the team limit: nobody else's page shows it (the list answers them only). Hide a public debate at once, read it piece by piece, take a dig out, replace one
 * text, hide a report, put it back. Each step asks for a passkey, says first what it will do, and goes in the log.
 * THE GROUND (migration 0157; DSA Art 17(3)): the confirm box also asks what the statement of reasons needs. A removal, a hidden report, a correction and
 * "Decide: keep it hidden" wait for a rule, where the facts came from (the Report button names its report) and the facts; a hide asks too, and never waits;
 * a re-publish and a put-back ask nothing. The facts are what the person concerned reads on their statement: never the reporter's name.
 */
type Piece = PublicReviewPage["snapshot"][number];
type GroundNeed = "NONE" | "OPTIONAL" | "REQUIRED";
type Pending = Readonly<{ line: string; need: GroundNeed; run: (client: PublicReviewClient, page: PublicReviewPage | null, ref: string, ground: PublicReviewGround) => Promise<unknown>; report?: string }>;
const FAILURE_CODES: ReadonlySet<string> = new Set(["PUBLIC_REVIEW_STALE", "PUBLIC_REVIEW_NOT_HIDDEN", "PUBLIC_REVIEW_ALREADY_HIDDEN", "PUBLIC_REVIEW_NOT_PUBLIC", "PUBLIC_REVIEW_PIECE_UNKNOWN", "STAFF_ALERT_UNAVAILABLE", "STAFF_INPUT_INVALID",
  "PUBLIC_REVIEW_GROUND_INVALID"]);
const STEP_NEEDS: Readonly<Record<PublicReviewStepInput["step"], GroundNeed>> = Object.freeze({ REPUBLISH: "NONE", PUT_BACK: "NONE", REMOVE_DIG: "REQUIRED", CORRECT: "REQUIRED", HIDE_REPORT: "REQUIRED", DECIDE: "REQUIRED" });
/** 0172 (M7; DSA Art 17(3)(d)): an ILLEGAL ground names the law it relies on, 3-200 characters; no other ground takes one. */
const lawNeeded = (grounds: readonly ModerationGround[]): boolean => grounds.includes("ILLEGAL");
const groundWhole = (ground: PublicReviewGround): boolean => ground.grounds.length > 0 && ground.source !== null && (ground.source === "REPORT_BUTTON") === (ground.flagId !== null) && ground.facts !== null
  && (!lawNeeded(ground.grounds) || (ground.law !== null && ground.law.length >= 3 && ground.law.length <= 200));
/** What a step sends: a hide drops a half-chosen report and never sends facts or a law; a law goes only with ILLEGAL. */
const sentGround = (need: GroundNeed, ground: PublicReviewGround): PublicReviewGround => need === "NONE" ? NO_GROUND
  : { grounds: ModerationGroundSchema.options.filter((code) => ground.grounds.includes(code)), source: ground.source, flagId: ground.source === "REPORT_BUTTON" ? ground.flagId : null,
    facts: need === "REQUIRED" ? ground.facts : null, law: need === "REQUIRED" && lawNeeded(ground.grounds) ? ground.law : null };
const failureLine = (catalog: MessageCatalog, failure: unknown): string => {
  if (failure instanceof ContractHttpError && failure.serverCode !== null && FAILURE_CODES.has(failure.serverCode)) return t(catalog, `staff.publicReview.failure.${failure.serverCode}`);
  return t(catalog, failure instanceof Error && failure.name === "NotAllowedError" ? "staff.publicReview.failure.passkeyCancelled" : "staff.publicReview.failure.other");
};
/** Keys whose words are a person's name, never AI text: the asker's pseudonym, a contributor's, a report's writer. */
const NAME_KEYS: ReadonlySet<string> = new Set(["author_pseudonym", "contributor", "writer"]);
/** Keys under a web source that hold the page's own words (its title, site, address, the quote taken from it), not the AIs'. */
const PAGE_KEYS: ReadonlySet<string> = new Set(["quote", "title", "site", "url", "link", "page_title", "domain"]);
/** A code the page stores (PERSON_OWN_VIEW, SERVED, a badge): no sentence anyone wrote. */
const CODE = /^[A-Z][A-Z0-9_]*$/u;

/**
 * EU AI Act Art. 50(2): whether one piece of a reviewed debate (one string of the page, an update or a report, by its pointer)
 * is AI-written. The owner's rule: never the person's question (wherever it is repeated, as the root claim is), never
 * the person's own words (a path or a view they wrote, their own words in a dig), never a name or a stored code, and never a
 * web page's own words. Everything else on the page is the AIs'. `siblings`: the other pieces of the same piece (a path's
 * `author`, a view's `title`). A correction typed by staff is never AI text, so only the original is asked about.
 */
export function reviewPieceIsAi(piece: Readonly<{ pointer: string; original: string }>, siblings: readonly Readonly<{ pointer: string; original: string }>[], question: string): boolean {
  const steps = piece.pointer.split("/").slice(1);
  const key = steps.at(-1) ?? "";
  const parent = piece.pointer.slice(0, piece.pointer.length - key.length - 1);
  const sibling = (name: string) => siblings.find((other) => other.pointer === `${parent}/${name}`);
  if (piece.pointer === "/question" || piece.original.trim() === question.trim()) return false;
  if (NAME_KEYS.has(key) || steps.includes("own_words") || CODE.test(piece.original.trim())) return false;
  if (steps.includes("sources") && PAGE_KEYS.has(key)) return false;
  // A path the person wrote (author PERSON_…) is theirs whole; a view with no title is the person's own (the contract: own views carry none).
  if (steps[0] === "branches" && steps[1] === "paths" && steps.length === 4 && (key === "title" || key === "question")
    && (sibling("author")?.original ?? "").startsWith("PERSON_")) return false;
  if (steps.includes("viewpoints") && key === "question" && sibling("title") === undefined) return false;
  return true;
}

/** Stands in for the earlier line while "Before it: …" is read from the catalogue (only the line is AI text). */
const TEXT_SLOT = "⁣⁣";

const SIX_MONTHS_MS = 183 * 24 * 60 * 60_000;
const when = (at: string) => new Date(at).toISOString().slice(0, 16).replace("T", " ");

export function PublicReviewPanel({ client, catalog = staffEnglish }: Readonly<{ client?: PublicReviewClient; catalog?: MessageCatalog }>) {
  const api = useMemo(() => client ?? createPublicReviewClient(), [client]);
  const [list, setList] = useState<PublicReviewList | null>(null);
  const [queue, setQueue] = useState<PublicFlagQueue["reports"]>([]);
  const [ref, setRef] = useState<string | null>(null);
  const [page, setPage] = useState<PublicReviewPage | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<Readonly<{ text: string; good: boolean }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [find, setFind] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [ground, setGround] = useState<Readonly<{ grounds: readonly ModerationGround[]; source: ModerationSource | null; flagId: string | null; facts: string; law: string }>>({ grounds: [], source: null, flagId: null, facts: "", law: "" });
  const reads = useRef(0);
  const load = useCallback(async (publicationRef: string | null) => {
    const read = ++reads.current;
    try {
      const nextList = await api.list();
      if (read !== reads.current) return;
      setList(nextList);
      setQueue((await api.readReports()).reports);
      setPage(publicationRef === null ? null : await api.read(publicationRef));
    } catch (failure) {
      // Not one of the two: the section stays away, and says nothing.
      if (failure instanceof ContractHttpError && (failure.status === 403 || failure.status === 401)) { setList(null); return; }
      setMessage({ text: failureLine(catalog, failure), good: false });
    }
  }, [api, catalog]);
  // Before the team sign-in this browser holds no team cookie: the reads could only be refused (401), which makes the
  // browser forget the site password, and the section would stay away as it does after that refusal.
  useEffect(() => { if (!holdsNoStaffSession()) void load(null); return () => { reads.current++; api.cancel(); }; }, [api, load]);
  // Keyboard audit 2026-11-12: a step's confirm box opens away from the step that asked (at the top of the debate, or at
  // the end of the queue), so focus goes to the box's line; Cancel gives it back to the step; a finished step lands on
  // its notice. `focusNext` names the target, picked once the render that shows it is done.
  const opener = useRef<HTMLElement | null>(null);
  const boxLine = useRef<HTMLDivElement>(null);
  const noticeLine = useRef<HTMLDivElement>(null);
  const focusNext = useRef<(() => HTMLElement | null) | null>(null);
  useEffect(() => {
    const pick = focusNext.current;
    if (pick === null) return;
    focusNext.current = null;
    const target = pick();
    if (target !== null && target.isConnected && !target.matches(":disabled")) target.focus();
  });
  if (list === null) return null;

  async function go(change: Pending) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const typed = ground.facts.trim();
      const law = ground.law.trim();
      await change.run(api, page, ref ?? "", sentGround(change.need, { ...ground, facts: typed === "" ? null : typed, law: law === "" ? null : law }));
      setPending(null);
      setEditing(null);
      setMessage({ text: t(catalog, "staff.publicReview.done"), good: true });
    } catch (failure) {
      setPending(null);
      setMessage({ text: failureLine(catalog, failure), good: false });
    } finally {
      focusNext.current = () => focusIsLost() ? noticeLine.current : null;
      await load(ref);
      setBusy(false);
    }
  }
  /** A new confirm box starts with an empty ground. */
  const ask = (next: Pending) => {
    const focused = document.activeElement;
    opener.current = focused instanceof HTMLElement ? focused : null;
    focusNext.current = () => boxLine.current;
    setGround({ grounds: [], source: null, flagId: null, facts: "", law: "" }); setPending(next);
  };
  const stepOf = (line: string, input: PublicReviewStepInput): Pending => ({ line, need: STEP_NEEDS[input.step],
    run: (client2, current, at, chosen) => client2.step(at, current?.revision ?? 0, STEP_NEEDS[input.step] === "NONE" ? input : { ...input, ground: chosen }) });
  function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = publicationRefOf(String(new FormData(event.currentTarget).get("link") ?? ""));
    if (found === null) { setMessage({ text: t(catalog, "staff.publicReview.pasteLink"), good: false }); return; }
    setRef(found);
    setPending(null);
    setMessage(null);
    void load(found);
  }
  const stepOff = busy || pending !== null;
  const pieceRow = (kind: "SNAPSHOT" | "UPDATE" | "REPORT", id: string, piece: Piece, siblings: readonly Piece[]) => {
    const key = `${kind}:${id}:${piece.pointer}`;
    if (find !== "" && !`${piece.original} ${piece.corrected ?? ""}`.toLowerCase().includes(find.toLowerCase())) return null;
    // Art. 50(2): the original marked when the AIs wrote it; a correction is the staff's own words, never marked.
    const ai = reviewPieceIsAi(piece, siblings, page?.question ?? "") ? "true" : undefined;
    const edit = page?.hidden === true && editing === key;
    return <li className="pr-piece" key={key} data-review-piece={piece.pointer}>
      <div className="stack g4">
        <span className="sm mut sf-id">{piece.pointer}</span>
        {piece.corrected === null ? <p data-ai-generated={ai}>{piece.original}</p> : <><p data-review-original data-ai-generated={ai}><del>{piece.original}</del></p><p data-review-corrected>{piece.corrected}</p></>}
        {edit ? <form className="stack g12 pr-edit" onSubmit={(event) => {
          event.preventDefault();
          const text = String(new FormData(event.currentTarget).get("text") ?? "").trim();
          if (text === "") return;
          ask(stepOf(t(catalog, "staff.publicReview.confirm.correct"), { step: "CORRECT", pieceKind: kind, pieceId: id, pointer: piece.pointer, text }));
        }}>
          <Area id={`review-${key}`} name="text" defaultValue={piece.corrected ?? piece.original} rows={3} label={t(catalog, "staff.publicReview.newText")}/>
          <div className="row g8"><Plain type="submit" cls="sm">{t(catalog, "staff.publicReview.replace")}</Plain><Btn cls="out sm" onClick={() => setEditing(null)}>{t(catalog, "staff.publicReview.cancel")}</Btn></div>
        </form> : null}
      </div>
      {page?.hidden === true && !edit ? <Plain cls="out sm" disabled={busy} onClick={() => setEditing(key)}>{t(catalog, "staff.publicReview.replaceThis")}</Plain> : null}
    </li>;
  };
  const [beforeOpen = "", beforeClose = ""] = t(catalog, "staff.publicReview.before", { text: TEXT_SLOT }).split(TEXT_SLOT);
  const beforeParts = [beforeOpen, beforeClose] as const;
  /** "Where: {text}" and "What is wrong: {text}": the label is the catalogue's words before the reporter's. */
  const labelled = (key: string, text: string) => {
    const [label = "", after = ""] = t(catalog, key, { text: TEXT_SLOT }).split(TEXT_SLOT);
    return <p>{label.trim() === "" ? null : <><span className="t2">{label.trimEnd()}</span>{" "}</>}{text}{after}</p>;
  };
  const reportsHere = queue.filter((report) => report.publication_ref === (page?.publication_ref ?? ref));
  /* "Why: the statement of reasons". A hide never waits for it and asks for less; every other step needs it whole. */
  const groundFields = pending === null || pending.need === "NONE" ? null : <fieldset className="pr-why" data-review-ground={pending.need}>
    <legend className="sf-h">{t(catalog, "staff.publicReview.ground.legend")}</legend>
    <p className="sm t2">{t(catalog, pending.need === "OPTIONAL" ? "staff.publicReview.ground.optional" : "staff.publicReview.ground.needed")}</p>
    <div className="pr-rules">{ModerationGroundSchema.options.map((code) => <Chk key={code} id={`review-ground-${code}`} checked={ground.grounds.includes(code)}
      onChange={(event) => setGround({ ...ground, grounds: event.target.checked ? [...ground.grounds, code] : ground.grounds.filter((one) => one !== code) })} label={t(catalog, `staff.publicReview.ground.${code}`)}/>)}</div>
    <p className="label" id="review-source-legend">{t(catalog, "staff.publicReview.source.legend")}</p>
    <div className="pr-rules" role="radiogroup" aria-labelledby="review-source-legend">{ModerationSourceSchema.options.map((code) => <Rad key={code} id={`review-source-${code}`} name="review-source" checked={ground.source === code}
      onChange={() => setGround({ ...ground, source: code, flagId: code === "REPORT_BUTTON" ? ground.flagId : null })} label={t(catalog, `staff.publicReview.source.${code}`)}/>)}</div>
    {ground.source === "REPORT_BUTTON" ? <Select id="review-source-report" value={ground.flagId ?? ""} onChange={(event) => setGround({ ...ground, flagId: event.target.value === "" ? null : event.target.value })} label={t(catalog, "staff.publicReview.source.whichReport")}>
        <option value="">{t(catalog, "staff.publicReview.source.chooseReport")}</option>
        {reportsHere.map((report) => <option key={report.flag_id} value={report.flag_id}>{when(report.created_at)}</option>)}
      </Select> : null}
    {pending.need === "REQUIRED" ? <Area id="review-facts" rows={3} maxLength={4000} value={ground.facts} onChange={(event) => setGround({ ...ground, facts: event.target.value })} label={t(catalog, "staff.publicReview.facts")}/> : null}
    {pending.need === "REQUIRED" && lawNeeded(ground.grounds) ? <Field id="review-law" type="text" dir="auto" maxLength={200} value={ground.law} onChange={(event) => setGround({ ...ground, law: event.target.value })} label={t(catalog, "staff.publicReview.law")}/> : null}
  </fieldset>;
  const ready = pending === null || pending.need !== "REQUIRED" || groundWhole({ ...ground, facts: ground.facts.trim() === "" ? null : ground.facts, law: ground.law.trim() === "" ? null : ground.law.trim() });
  /* The confirm box: one sentence that says what the step does, the reasons where the step needs them, the passkey line. */
  const confirm = pending === null ? null : <AskBox attrs={{ "data-review-confirm": "" }} line={pending.line} lineRef={boxLine} inner={groundFields}
    keyLine={t(catalog, "staff.publicReview.passkeyConfirms")} confirm={t(catalog, "staff.publicReview.confirm")} cancel={t(catalog, "staff.publicReview.cancel")}
    confirmDisabled={busy || !ready} cancelDisabled={busy} onConfirm={() => { void go(pending); }} onCancel={() => { focusNext.current = () => opener.current; setPending(null); }}/>;
  const notice = message === null ? null : <Outcome ref={noticeLine} focusable good={message.good} text={message.text}/>;
  const reportBox = pending?.report !== undefined;

  /* A report is a thing one of the two opens: the row is alive and its one button, "Open in the review tool", is stretched
     over it. Closing a report is a decision, so it sits under the row and stays still. */
  const reportsTray = <Tray id="reports" icon="chat" kind={queue.length > 0 ? "ask" : ""} count={queue.filter((report) => report.dismissed_at === null).length} title={t(catalog, "staff.publicReports.title")} hint={t(catalog, "staff.publicReports.hint")} attrs={{ "data-report-queue": "" }}>
    {queue.length === 0 ? <None>{t(catalog, "staff.publicReports.empty")}</None> : <div className="panel"><ul className="rows sf-live">
      {queue.map((report) => <li className="pr-rep" key={report.flag_id} data-report={report.state}>
        <div className="rowLink sf-rowS">
          <div className="grow stack g4">
            <div className="pr-top"><p className="b">{t(catalog, `staff.publicReports.state.${report.state}`)}</p><time className="sm mut num nowrap" dateTime={report.created_at}>{when(report.created_at)}</time></div>
            <p>{report.reporter === null ? t(catalog, "staff.publicReports.byGone") : t(catalog, "staff.publicReports.by", { name: report.reporter })}</p>
            <div className="stack g4 pr-words">{report.claim === null ? <p className="t2">{t(catalog, "staff.publicReports.wordsGone")}</p> : <>
              {labelled("staff.publicReports.where", report.where ?? "")}{labelled("staff.publicReports.claim", report.claim)}</>}</div>
            <p className="sm t2">{t(catalog, report.verdict === null ? "staff.publicReports.verdict.none" : `staff.publicReports.verdict.${report.verdict}`)}{report.reason === null ? "" : ` ${t(catalog, `staff.publicReports.reason.${report.reason}`)}`}{report.debate_hidden ? ` ${t(catalog, "staff.publicReports.debateHidden")}` : ""}</p>
            <p className="pr-go b"><button type="button" className="cardLink" onClick={() => { setRef(report.publication_ref); void load(report.publication_ref); }}>{t(catalog, "staff.publicReports.open")}</button><CardGo/></p>
          </div>
        </div>
        <div className="row g8 pr-acts">
          {/* 0157 (D4): the close says what the person found, and the reporter is told. 0172 (M6): a step that named the report closed it already. */}
          {report.dismissed_at === null ? <>
            <Plain cls="out sm" disabled={busy} onClick={() => ask({ line: t(catalog, "staff.publicReports.confirmNoBreach"), need: "NONE", report: report.flag_id, run: (client2) => client2.closeReport(report.flag_id, "NO_BREACH") })}>{t(catalog, "staff.publicReports.closeNoBreach")}</Plain>
            <Plain cls="out sm" disabled={busy} onClick={() => ask({ line: t(catalog, "staff.publicReports.confirmActed"), need: "NONE", report: report.flag_id, run: (client2) => client2.closeReport(report.flag_id, "ACTED") })}>{t(catalog, "staff.publicReports.closeActed")}</Plain>
          </> : <span className="sm t2">{t(catalog, report.closed_by_step ? "staff.publicReports.closedByStep" : report.outcome === null ? "staff.publicReports.dismissed" : `staff.publicReports.closed.${report.outcome}`)}</span>}
        </div>
        {pending?.report === report.flag_id ? confirm : null}
      </li>)}
    </ul></div>}
  </Tray>;

  /* The link, and the hidden debates: a hidden debate opens under the list; the row that is open keeps its tint. */
  const debatesTray = <Tray id="debates" icon="eye" kind={list.hidden.length > 0 ? "ask" : ""} count={list.hidden.length} title={t(catalog, "staff.publicReview.title")} hint={t(catalog, "staff.publicReview.hint")}>
    <div className="panel stack g16">
      <form className="sf-inline" onSubmit={open}>
        <Field id="public-review-link" name="link" autoComplete="off" label={t(catalog, "staff.publicReview.link")}/>
        <Btn type="submit" cls="out">{t(catalog, "staff.publicReview.open")}</Btn>
      </form>
      <hr className="hr"/>
      {list.hidden.length === 0 ? <p className="t2">{t(catalog, "staff.publicReview.noneHidden")}</p> : <ul className="rows sf-live" data-review-hidden>
        {list.hidden.map((row) => {
          const on = page?.publication_ref === row.publication_ref;
          return <li key={row.publication_ref}><button type="button" className="rowLink" aria-current={on ? "true" : undefined} onClick={() => { setRef(row.publication_ref); void load(row.publication_ref); }}>
            <span className="grow stack g4"><span className="b sf-id">{row.publication_ref}</span><span className="sm t2">{t(catalog, "staff.publicReview.hiddenSince", { at: when(row.hidden_at) })}</span>
              {Date.now() - Date.parse(row.hidden_at) > SIX_MONTHS_MS ? <span className="err" data-review-long-hidden><I.warn/><span>{t(catalog, "staff.publicReview.longHidden")}</span></span> : null}</span>
            {on ? <Tag kind="tell">{tm(catalog, "misc.staff.openBelow")}</Tag> : <CardGo/>}
          </button></li>;
        })}
      </ul>}
      {page === null ? notice : null}
    </div>
  </Tray>;

  return <div className="sf-contents" data-public-review-panel aria-busy={busy}>
    {reportsTray}
    {debatesTray}
    {page === null ? null : <section className="tray" id="sf-open" aria-labelledby="sf-open-t" data-review-debate={page.hidden ? "HIDDEN" : "PUBLIC"}>
      <div className="panel lit crest stack g16">
        <Hd icon={page.hidden ? "lock" : "eye"} kind={page.hidden ? "" : "tell"} lead><div className="stack g4"><h2 className="q" id="sf-open-t">{page.question}</h2><p>{page.hidden ? t(catalog, "staff.publicReview.isHidden") : t(catalog, "staff.publicReview.isPublic")}</p></div></Hd>
        <div className="row g8">
          {page.hidden ? <Plain disabled={stepOff} onClick={() => ask(stepOf(t(catalog, "staff.publicReview.confirm.republish"), { step: "REPUBLISH" }))}>{t(catalog, "staff.publicReview.putBack")}</Plain> : null}
          {page.hidden ? <Plain cls="out" disabled={stepOff} onClick={() => ask(stepOf(t(catalog, "staff.publicReview.confirm.decide"), { step: "DECIDE" }))}>{t(catalog, "staff.publicReview.decide")}</Plain>
            : <Plain disabled={stepOff} onClick={() => ask({ line: t(catalog, "staff.publicReview.confirm.hide"), need: "OPTIONAL", run: (client2, current, at, chosen) => client2.hide(at, current?.revision ?? 0, chosen) })}>{t(catalog, "staff.publicReview.hideNow")}</Plain>}
        </div>
        {reportBox ? null : confirm}{notice}
      </div>
      <div className="panel stack g16">
        <div className="sf-inline"><Field id="public-review-find" value={find} onChange={(event) => setFind(event.target.value)} autoComplete="off" label={t(catalog, "staff.publicReview.find")}/><span/></div>
        <hr className="hr"/>
        <Hd icon="doc"><h3 className="sf-h">{t(catalog, "staff.publicReview.snapshot", { at: when(page.published_at) })}</h3></Hd>
        {page.snapshot_unreadable ? <Failed>{t(catalog, "staff.publicReview.snapshotUnreadable")}</Failed> : null}
        <ul className="rows" data-review-snapshot>{page.snapshot.map((piece) => pieceRow("SNAPSHOT", page.publication_ref, piece, page.snapshot))}</ul>
      </div>
      <div className="panel stack g16">
        <Hd icon="search"><h3 className="sf-h">{t(catalog, "staff.publicReview.digs")}</h3></Hd>
        {page.digs.length === 0 ? <p className="t2">{t(catalog, "staff.publicReview.noDigs")}</p> : <div className="rows">{page.digs.map((dig) => <article className="pr-dig" key={dig.dig_run_id} data-review-dig={dig.removed ? "REMOVED" : "ALLOWED"}>
          <div className="row between"><h4 className="b">{t(catalog, dig.removed ? "staff.publicReview.digHeadingRemoved" : "staff.publicReview.digHeading", { who: dig.contributor ?? t(catalog, "staff.publicReview.contributor"), at: when(dig.contributed_at) })}</h4>
            {page.hidden && !dig.removed ? <Plain cls="danger sm" disabled={stepOff} onClick={() => ask(stepOf(t(catalog, "staff.publicReview.confirm.removeDig", { who: dig.contributor ?? t(catalog, "staff.publicReview.thePerson") }), { step: "REMOVE_DIG", pieceKind: "DIG", pieceId: dig.dig_run_id }))}>{t(catalog, "staff.publicReview.takeOut")}</Plain> : null}</div>
          {page.updates.filter((row) => row.dig_run_id === dig.dig_run_id).map((row) => <div className="pr-change stack g12" key={row.update_id} data-review-update={row.state}>
            <p><span className="b">{t(catalog, row.kind === "PATH" ? "staff.publicReview.kind.PATH" : "staff.publicReview.kind.MAIN")}</span> <span className="sm t2">{t(catalog, "staff.publicReview.updateLine", { at: when(row.recorded_at), state: t(catalog, `staff.publicReview.state.${row.state}`) })}</span></p>
            {row.before === null ? null : <p className="sm t2">{beforeParts[0]}<span data-ai-generated="true">{row.before}</span>{beforeParts[1]}</p>}
            <ul className="rows">{row.pieces.map((piece) => pieceRow("UPDATE", row.update_id, piece, row.pieces))}</ul>
            {page.hidden && row.state === "AFFECTED" ? <Plain cls="out sm" disabled={stepOff} onClick={() => ask(stepOf(t(catalog, "staff.publicReview.confirm.putBackUpdate"), { step: "PUT_BACK", pieceKind: "UPDATE", pieceId: row.update_id }))}>{t(catalog, "staff.publicReview.putThisBack")}</Plain> : null}
          </div>)}
        </article>)}</div>}
      </div>
      <div className="panel stack g16">
        <Hd icon="book"><h3 className="sf-h">{t(catalog, "staff.publicReview.reports")}</h3></Hd>
        {page.reports.length === 0 ? <p className="t2">{t(catalog, "staff.publicReview.noReports")}</p> : <div className="rows">{page.reports.map((report) => <article className="pr-dig" key={report.report_id} data-review-report={report.state}>
          <div className="row between"><h4 className="b">{report.writer === null ? t(catalog, "staff.publicReview.reportHeading", { version: report.report_version, at: when(report.recorded_at) }) : t(catalog, "staff.publicReview.reportHeadingWriter", { version: report.report_version, writer: report.writer, at: when(report.recorded_at) })}</h4>
            {page.hidden && report.state !== "HIDDEN" ? <Plain cls="danger sm" disabled={stepOff} onClick={() => ask(stepOf(t(catalog, "staff.publicReview.confirm.hideReport"), { step: "HIDE_REPORT", pieceKind: "REPORT", pieceId: report.report_id }))}>{t(catalog, "staff.publicReview.hideReport")}</Plain> : null}</div>
          <div className="pr-change stack g12">
            <p className="sm t2">{t(catalog, `staff.publicReview.state.${report.state}`)}</p>
            <ul className="rows">{report.pieces.map((piece) => pieceRow("REPORT", report.report_id, piece, report.pieces))}</ul>
            {page.hidden && report.state === "AFFECTED" ? <Plain cls="out sm" disabled={stepOff} onClick={() => ask(stepOf(t(catalog, "staff.publicReview.confirm.putBackReport"), { step: "PUT_BACK", pieceKind: "REPORT", pieceId: report.report_id }))}>{t(catalog, "staff.publicReview.putThisBack")}</Plain> : null}
          </div>
        </article>)}</div>}
      </div>
      {page.log.length === 0 ? null : <div className="panel stack g16">
        <Hd icon="clock"><h3 className="sf-h">{t(catalog, "staff.publicReview.log")}</h3></Hd>
        <ul className="rows" data-review-log>{[...page.log].reverse().map((entry) => <LogRow key={entry.revision} whatClass="b" what={t(catalog, `staff.publicReview.action.${entry.action}`)} at={entry.at} when={when(entry.at)}
          who={t(catalog, "staff.publicReview.logBy", { id: entry.actor_staff_id.replaceAll("-", "") })}/>)}</ul>
      </div>}
    </section>}
  </div>;
}
