"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ContractHttpError, type PublicDebate } from "@debateai/contract";
import { createStaffApiClient, type StaffApiClient } from "../lib/staffApi.js";
import { holdsNoStaffSession } from "../lib/contractClient.js";
import { formatDate, t, type MessageCatalog } from "../lib/i18n/translate.js";
import type { LocaleCode } from "../lib/i18n/locales.js";
import staffEnglish from "../messages/en/staff.json";
import publicEnglish from "../messages/en/public.json";
import composeEnglish from "../messages/en/compose.json";
import composeRomanian from "../messages/ro/compose.json";
import { PublicDebateOverview } from "./PublicDebateOverview.js";
import { storyLabelWords } from "../lib/v3/storyWords.js";
import { focusIsLost } from "../lib/focusGuard.js";
import { CardGo, cx, Says } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { Area, Btn, Done, Hd, Plain, Tag, tm } from "./staff/StaffParts";

type Queue = Awaited<ReturnType<StaffApiClient["publicationReviews"]>>;
type Snapshot = Awaited<ReturnType<StaffApiClient["publicationReview"]>>;

function reviewError(failure: unknown): string {
  if (!(failure instanceof ContractHttpError)) return "staff.failed";
  if (failure.status === 404) return "staff.reviews.error.notFound";
  if (failure.status === 403 && failure.serverCode === "PUBLICATION_REVIEW_OWN_DEBATE") return "staff.reviews.error.ownDebate";
  if (failure.status === 403 && failure.serverCode === "PUBLICATION_REVIEW_SAME_REVIEWER") return "staff.reviews.error.sameReviewer";
  if (failure.status === 409 && failure.serverCode === "PUBLICATION_REVIEW_DECIDED") return "staff.reviews.error.decided";
  if (failure.status === 503 && failure.serverCode === "STAFF_ALERT_UNAVAILABLE") return "staff.reviews.error.locked";
  if (failure.status === 401) return "staff.reviews.notElevated";
  if (failure.status === 403) return "staff.reviews.error.noPermission";
  if (failure.status === 503) return "staff.unavailable";
  return "staff.failed";
}

export function PublicationReviewsPanel({ client, catalog = staffEnglish, publicCatalog = publicEnglish, locale = "en" }: {
  client?: StaffApiClient;
  catalog?: MessageCatalog;
  publicCatalog?: MessageCatalog;
  locale?: LocaleCode;
}) {
  const api = useMemo(() => client ?? createStaffApiClient(), [client]);
  const router = useRouter();
  const generation = useRef(0);
  const [queue, setQueue] = useState<Queue | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [notElevated, setNotElevated] = useState(false);
  const [busy, setBusy] = useState(false);
  // Another request is being opened: the open review's buttons are off, but are drawn spent only when it takes a while.
  const [opening, setOpening] = useState(false);
  // The queue rises into place once, when it first arrives; coming back to it from a review finds it where it was.
  const firstArrival = useRef(true);
  const [reasonVisible, setReasonVisible] = useState(false);
  const [reason, setReason] = useState("");
  const [requestError, setRequestError] = useState(false);
  const [detail, setDetail] = useState<{ kind: "verdict" } | { kind: "argument"; nodeId: string } | null>(null);
  // Apart from what it holds: a closing fold keeps its title and its words while it folds.
  const [detailOpen, setDetailOpen] = useState(false);
  // Keyboard audit 2026-11-12: every step here swaps a whole screen (queue, review, queue) or opens something away from
  // the pressed control (the reason box; Details and Read below the whole overview). `focusNext` names where focus goes
  // once the render that shows it is done: the new screen's heading, the reason box, the detail's heading, its opener.
  const focusNext = useRef<(() => HTMLElement | null) | null>(null);
  const screenHeading = useRef<HTMLHeadingElement>(null);
  const detailHeadingOf = useRef<() => HTMLElement | null>(() => null);
  const reasonBox = useRef<HTMLTextAreaElement>(null);
  const detailOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const pick = focusNext.current;
    if (pick === null || busy) return;
    focusNext.current = null;
    pick()?.focus();
  });
  /** A screen swap moves focus only when the swap took it away (the pressed control went with the old screen). */
  const toScreenHeading = () => focusIsLost() ? screenHeading.current : null;
  const openDetail = (next: { kind: "verdict" } | { kind: "argument"; nodeId: string }) => {
    const focused = document.activeElement;
    detailOpener.current = focused instanceof HTMLElement ? focused : null;
    focusNext.current = () => detailHeadingOf.current();
    setDetail(next);
    setDetailOpen(true);
  };

  useEffect(() => {
    const epoch = ++generation.current;
    // Before the team sign-in this browser holds no team cookie: the read could only be refused (401), which makes the
    // browser forget the site password, so the page says what that refusal would have made it say.
    if (holdsNoStaffSession()) { setNotElevated(true); return () => { generation.current++; }; }
    void api.publicationReviews().then(value => {
      if (generation.current === epoch) setQueue(value);
    }, failure => {
      if (generation.current !== epoch) return;
      const key = reviewError(failure);
      if (key === "staff.reviews.notElevated") setNotElevated(true);
      else setStatus(key);
    });
    return () => { generation.current++; };
  }, [api]);

  async function open(ref: string) {
    if (busy) return;
    const epoch = generation.current;
    firstArrival.current = false;
    setBusy(true);
    setOpening(true);
    setStatus(null);
    setRequestError(false);
    setDetailOpen(false);
    setReasonVisible(false);
    setReason("");
    // The queue stays beside the open review: the review being read stays until the next one has come.
    let opened = false;
    try {
      const value = await api.publicationReview(ref);
      if (generation.current === epoch) { setSnapshot(value); setDetail(null); opened = true; }
    } catch (failure) {
      if (generation.current === epoch) {
        setSnapshot(null);
        const key = reviewError(failure);
        if (key === "staff.reviews.notElevated") setNotElevated(true);
        setStatus(key);
        setRequestError(true);
      }
    } finally {
      // The review opens beside the queue, so the pressed card stays: focus goes to the review's question all the same.
      if (generation.current === epoch) { focusNext.current = opened ? () => screenHeading.current : toScreenHeading; setBusy(false); setOpening(false); }
    }
  }

  function leave() {
    setSnapshot(null);
    setReasonVisible(false);
    setReason("");
    setStatus(null);
    setRequestError(false);
    setDetail(null);
    setDetailOpen(false);
    focusNext.current = toScreenHeading;
    router.replace("/admin/reviews");
  }

  async function decide(outcome: "APPROVE" | "REFUSE") {
    if (snapshot === null || busy) return;
    const trimmed = reason.trim();
    if (outcome === "REFUSE" && (trimmed.length < 1 || trimmed.length > 500)) return;
    const epoch = generation.current;
    const ref = snapshot.review_ref;
    const operation_id = crypto.randomUUID();
    setBusy(true);
    setStatus(null);
    try {
      const intent = outcome === "APPROVE"
        ? { action: "PUBLICATION_REVIEW_APPROVE" as const, review_ref: ref, operation_id }
        : { action: "PUBLICATION_REVIEW_REFUSE" as const, review_ref: ref, reason: trimmed, operation_id };
      const proof = await api.proveAction(intent);
      if (generation.current !== epoch) return;
      if (outcome === "APPROVE") {
        await api.approvePublicationReview(ref, { proof_handle: proof.proof_handle, operation_id });
      } else {
        await api.refusePublicationReview(ref, { proof_handle: proof.proof_handle, operation_id, reason: trimmed });
      }
      if (generation.current !== epoch) return;
      setSnapshot(null);
      setDetail(null);
      setDetailOpen(false);
      setReasonVisible(false);
      setReason("");
      setRequestError(false);
      setQueue(current => current === null ? current : { ...current, items: current.items.filter(item => item.review_ref !== ref) });
      setStatus(outcome === "APPROVE" ? "staff.reviews.approved" : "staff.reviews.refused");
      router.replace("/admin/reviews");
    } catch (failure) {
      if (generation.current !== epoch) return;
      setSnapshot(null);
      setDetail(null);
      setDetailOpen(false);
      setReasonVisible(false);
      setReason("");
      setRequestError(true);
      const key = reviewError(failure);
      if (key === "staff.reviews.notElevated") setNotElevated(true);
      setStatus(key);
    } finally {
      if (generation.current === epoch) { focusNext.current = toScreenHeading; setBusy(false); }
    }
  }

  const categoryTags = (values: readonly string[]) => values.map(category => <Tag key={category}>{t(catalog, `staff.reviews.category.${category}`)}</Tag>);
  const entries = queue?.items.slice().sort((a, b) => a.asked_at.localeCompare(b.asked_at)) ?? [];
  const selectedNode = detail?.kind === "argument"
    ? snapshot?.answer.nodes?.find(node => node.node_id === detail.nodeId) : null;
  const detailWrap = useRef<HTMLDivElement>(null);
  detailHeadingOf.current = () => detailWrap.current?.querySelector<HTMLElement>(".foldH") ?? null;
  const pageHead = <div className="pageHead"><h1 className="h-page" ref={snapshot === null ? screenHeading : undefined} tabIndex={-1}>{t(catalog, "staff.reviews.heading")}</h1></div>;

  /* One request in the queue: when it was asked, whether it is a second request, what the check flagged. No question, no
     owner. The whole card is the way in (the request opens beside the queue); the one that is open keeps its ink edge.
     With nothing open, the oldest request leads. */
  const queueTray = queue === null ? null : <section className="tray" aria-label={tm(catalog, "misc.staff.queue")}>
    <ul className="rv-list">{entries.map((item, index) => {
      const on = snapshot?.review_ref === item.review_ref;
      return <li key={item.review_ref} className={cx("card tight side", on && "on", snapshot === null && index === 0 && "lit lead")}>
        {/* The card's one button reads "Open" and when it was asked, so a screen reader hears what a press does. */}
        <div className="grow"><p className="b"><button type="button" className="cardLink" aria-current={on ? "true" : undefined} aria-labelledby={on ? undefined : `rv-open-${item.review_ref} rv-asked-${item.review_ref}`} disabled={busy} onClick={() => { void open(item.review_ref); }} data-review-open={item.review_ref}>
          <time id={`rv-asked-${item.review_ref}`} dateTime={item.asked_at}>{t(catalog, "staff.reviews.askedAt", { date: formatDate(locale, item.asked_at, { dateStyle: "medium", timeStyle: "short" }) })}</time></button></p>
          <div className="sf-tags">{item.ask_ordinal === 2 ? <Tag kind="ask">{t(catalog, "staff.reviews.secondRequest")}</Tag> : null}{categoryTags(item.categories)}</div></div>
        {on ? null : <span className="row g8 nowrap"><span className="cardMore sm b" id={`rv-open-${item.review_ref}`}>{t(catalog, "staff.reviews.open")}</span><CardGo /></span>}
      </li>;
    })}</ul>
    {queue.has_more ? <p className="rv-more" role="status"><Tag kind="ask">{t(catalog, "staff.reviews.moreWaiting")}</Tag></p> : null}
  </section>;

  if (notElevated) return <div className="main" aria-busy={busy}>
    {pageHead}
    <div className="rv-one"><Says icon="lock" kind="tell" title={t(catalog, "staff.reviews.notElevated")} h="h-sec" tag="p" acts={<a className="btn" href="/admin/team">{t(catalog, "staff.title")}</a>} /></div>
  </div>;

  const reasonLength = reason.trim().length;
  /* The open review is what the screen is about and it asks the reviewer: the crest and the two lights on its panel, the
     orange tile beside its question. Approve and Refuse stay still and ink. */
  const review = snapshot === null ? null : <section className="tray" aria-labelledby="rv-q" data-rereading={opening ? "true" : undefined}><div className="panel lit crest stack g24">
    <Hd icon="globe" kind="ask" lead><div className="stack g12"><h2 className="q" id="rv-q" ref={screenHeading} tabIndex={-1}>{snapshot.question}</h2><div className="sf-tags">{categoryTags(snapshot.categories)}</div></div></Hd>
    <PublicDebateOverview debate={snapshot as unknown as PublicDebate} catalog={publicCatalog} storyCatalog={publicCatalog} storyLocale={locale} composeCatalog={locale === "ro" ? composeRomanian : composeEnglish} viewingNote="NONE" onDetails={() => openDetail({ kind: "verdict" })} onRead={(nodeId) => openDetail({ kind: "argument", nodeId })} />
    {/* "Details" (or one side's "Read") opens under the overview as a fold; its own heading closes it, and focus goes back to the door that opened it. */}
    <div ref={detailWrap}><Fold head={t(publicCatalog, detail?.kind === "argument" ? "public.overview.read" : "public.overview.details")} open={detailOpen}
      onToggle={(next) => { if (next) openDetail(detail ?? { kind: "verdict" }); else { focusNext.current = () => detailOpener.current; setDetailOpen(false); } }}>
      {detail !== null ? <section aria-label={t(publicCatalog, detail.kind === "verdict" ? "public.overview.details" : "public.overview.read")} data-review-detail={detail.kind} className="stack g12">
        {detail.kind === "verdict" ? <>
          {/* EU AI Act Art. 50(2): the AIs' words are marked; the site's labels and the person's question are not. */}
          {snapshot.answer.summary_segments.map((segment, index) => <p key={index} data-ai-generated="true">{segment.text}</p>)}
          <p>{snapshot.answer.verdict === null ? t(publicCatalog, "public.overview.verdictUnavailable")
            : <>{`${t(publicCatalog, "public.honesty.verdict")}: `}<span data-ai-generated="true">{storyLabelWords(snapshot.answer.verdict, publicCatalog)}</span></>}</p>
          {snapshot.answer.reversal_point ? <p data-ai-generated="true">{snapshot.answer.reversal_point}</p> : null}
        </> : selectedNode !== null && selectedNode !== undefined ? <>
          <p data-ai-generated={selectedNode.claim.trim() === snapshot.question.trim() ? undefined : "true"}>{selectedNode.claim}</p>
          {selectedNode.review?.reasons.map((reason, index) => <p key={index} data-ai-generated="true">{reason}</p>)}
        </> : null}
      </section> : null}
    </Fold></div>
    {!reasonVisible ? <div className="row g8 rv-acts">
      <Plain disabled={busy} onClick={() => { void decide("APPROVE"); }}>{t(catalog, "staff.reviews.approve")}</Plain>
      <Plain cls="out" disabled={busy} onClick={() => { focusNext.current = () => reasonBox.current; setReasonVisible(true); }}>{t(catalog, "staff.reviews.refuse")}</Plain>
      <Btn cls="quiet" disabled={busy} onClick={leave}>{t(catalog, "staff.reviews.back")}</Btn>
    </div> : <div className="stack g12">
      <Area ref={reasonBox} id="publication-review-reason" label={t(catalog, "staff.reviews.reasonLabel")} rows={4} maxLength={500} value={reason} onChange={event => setReason(event.currentTarget.value)} />
      <p className="sm t2 num rv-count">{t(catalog, "staff.reviews.reasonCount", { count: reason.length })}</p>
      <div className="row g8 rv-acts">
        <Plain disabled={busy || reasonLength < 1 || reasonLength > 500} onClick={() => { void decide("REFUSE"); }}>{t(catalog, "staff.reviews.refuse")}</Plain>
        <Btn cls="quiet" disabled={busy} onClick={leave}>{t(catalog, "staff.reviews.back")}</Btn>
      </div>
    </div>}
  </div></section>;

  /* One page for the queue alone and for the queue beside the open review: the same width and the same queue, so opening a
     request, deciding it or going back changes only what stands beside the queue. */
  const queueShown = queue !== null && (snapshot !== null || !requestError && entries.length > 0);
  return <div className="main" aria-busy={busy || queue === null}>
    {pageHead}
    {snapshot !== null ? null : requestError ? <div className="rv-one"><Says icon="warn" kind="bad" h="h-sec" tag="p" title={status !== null ? <span role="status">{t(catalog, status)}</span> : null}
      acts={<Btn cls="quiet" onClick={leave}>{t(catalog, "staff.reviews.back")}</Btn>} /></div>
      : queue === null ? status !== null ? <div className="rv-one"><Says icon="warn" kind="bad" h="h-sec" tag="p" title={<span role="status">{t(catalog, status)}</span>}
        acts={<a className="btn out" href="/admin/team">{t(catalog, "staff.teamLink")}</a>} /></div> : null
      : status !== null || entries.length === 0 ? <div className="rv-one stack g16">
        {status !== null ? <div role="status"><Done title={t(catalog, status)} /></div> : null}
        {entries.length === 0 ? <Says icon="tick" kind="done" title={t(catalog, "staff.reviews.empty")} h="h-sec" tag="p" cls="sf-one" /> : null}
      </div> : null}
    {queueShown ? <div className={cx("rv-split", firstArrival.current && "rise")}>
      {queueTray}
      {review}
    </div> : null}
  </div>;
}
