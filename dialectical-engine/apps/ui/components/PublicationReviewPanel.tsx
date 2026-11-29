"use client";

import { useState, type FormEvent, type JSX, type ReactNode } from "react";
import { ContractHttpError, type ContractClient, type PublicationReviewState } from "@debateai/contract";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { useSelectedAuthCatalog } from "@/components/AuthShell";
import { SecurityConfirmation, type SecurityConfirmationClient } from "@/components/auth/SecurityConfirmation";
import type { ConfirmedSecurityAction } from "@/lib/securityConfirmation";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { Facts, I, Note, Spot, Tile, cx } from "@/components/ui/kit";

type ReviewClient = Pick<ContractClient, "requestPublicationReview"> & SecurityConfirmationClient;

/* ---------- the Visibility card's words, split where the design (build/app/screens/15-classic.js) shows parts ----------
   The design shows no long dashes: a catalogue line "Private — only your account…" is drawn as a bold "Private:" and the
   rest, "{category} — Terms §7: {rule}" as a finding's title and its line, and a sentence pair as two lines. Every word
   still comes from the catalogue; only the dash between the parts is left out. */
const DASH = /\s[—–]\s/u;

/** "Private — only your account…" as its two parts, or null when the line has no dash to split at. */
export function splitAtDash(text: string): readonly [string, string] | null {
  const at = text.search(DASH);
  if (at < 0) return null;
  const rest = text.slice(at).replace(DASH, "");
  return [text.slice(0, at), rest];
}

/** A finding's category and its rule line ("Terms §7: …"), from the catalogue's "{category} — Terms §7: {rule}". */
export function ruleParts(catalog: MessageCatalog, category: string): Readonly<{ category: string; rule: string; line: string }> {
  const name = t(catalog, `public.publicationReview.category.${category}`);
  const rule = t(catalog, `public.publicationReview.rule.${category}`);
  const line = t(catalog, "public.publicationReview.ruleLine", { category: name, rule });
  const marked = t(catalog, "public.publicationReview.ruleLine", { category: "\u0001", rule });
  const parts = splitAtDash(marked);
  return { category: name, rule: parts !== null && parts[0] === "\u0001" ? parts[1] : line, line };
}

const SENTENCE = /[^.!?。！？।]+(?:[.!?。！？।]+|$)\s*/gu;

/** A text's sentences, each with the space that followed it, so joining them gives the text back. */
function sentences(text: string): string[] {
  return text.match(SENTENCE) ?? [text];
}

/** The first sentence, the space after it, and the rest ("" when there is one sentence). */
export function splitFirstSentence(text: string): readonly [string, string, string] {
  const parts = sentences(text);
  if (parts.length < 2) return [text, "", ""];
  const first = parts[0]!;
  const head = first.trimEnd();
  return [head, first.slice(head.length), parts.slice(1).join("")];
}

/** The publish warning as the design's three facts: who can read it, that it is for good, what erasing the account does. */
export function warningParts(text: string): readonly [string, string, string] | null {
  const parts = sentences(text);
  if (parts.length < 3) return null;
  return [parts[0]!.trim(), parts.slice(1, -1).join("").trim(), parts.at(-1)!.trim()];
}

/** The routes paragraph with its e-mail address as a link (the design's "write to office@dezbatere.ro"). */
function withMailLink(text: string): ReactNode {
  const match = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/u.exec(text);
  if (match === null) return text;
  return <>{text.slice(0, match.index)}<a className="link" href={`mailto:${match[0]}`}>{match[0]}</a>{text.slice(match.index + match[0].length)}</>;
}

/** The sentence a person agrees to, on the orange tint, with its drawn tick over a real checkbox (k.chk inside .say). */
export function AgreeBox({ checked, children, input }: { checked: boolean; children: ReactNode; input: JSX.Element }): JSX.Element {
  return (
    <div className="say">
      <label className={cx("chk", checked && "on")}>
        {input}
        <span className="chkBox" aria-hidden="true"><I.tick /></span>
        <span>{children}</span>
      </label>
    </div>
  );
}

/** The two-step check under its head (design ClassicDelete: a grey key tile and "Two-step verification"). */
export function TwoStep({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <div className="stack g16 cl-step">
      <div className="row g12 nowrap"><Tile icon="key" size="sm" /><h3 className="b">{title}</h3></div>
      {children}
    </div>
  );
}

/** The ring of a request that is with our team, and what it says (design ClassicVisChecking). */
function Waiting({ text, status }: { text: string; status: boolean }): JSX.Element {
  const [first, gap, rest] = splitFirstSentence(text);
  return (
    <>
      <hr className="hr" />
      <div className="cl-wait">
        <Spot icon="clock" kind="tell" run />
        <div className="stack g4" role={status ? "status" : undefined}>
          <p className="h-sec">{first}</p>{gap}{rest === "" ? null : <p className="t2">{rest}</p>}
        </div>
      </div>
    </>
  );
}

function groundLines(state: PublicationReviewState, catalog: MessageCatalog): JSX.Element {
  const single = state.categories.length === 1;
  return (
    <ul>
      {state.categories.map((category) => {
        const parts = ruleParts(catalog, category);
        // One finding: its rule alone, beside "What the check found". Several: each rule under its own finding.
        return <li key={category}>{single ? parts.rule : <><span className="t2">{parts.category}</span><span>{parts.rule}</span></>}</li>;
      })}
    </ul>
  );
}

/** A refusal by a person (design ClassicVisRefused): every sentence stays, in its order. What it means is three facts,
 *  the record of the decision is ruled off, and how to challenge it stays plain text. */
export function PublicationReviewStatement({ state, catalog }: { state: PublicationReviewState; catalog: MessageCatalog }) {
  return <div className="publicationReviewStatement stack g16" role="status">
    <div className="stack g12">
      <h3 className="b">{t(catalog, "public.publicationReview.statement.heading")}</h3>
      <Facts items={[
        { icon: "lock", text: t(catalog, "public.publicationReview.statement.what") },
        { icon: "search", text: t(catalog, "public.publicationReview.statement.facts") },
        { icon: "user", text: t(catalog, "public.publicationReview.statement.automated") }
      ]} />
    </div>
    <dl className="kv cl-rec">
      <dt>{t(catalog, "public.publicationReview.statement.categoriesIntro")}</dt>
      <dd><ul>{state.categories.map((category) => <li key={category}>{t(catalog, `public.publicationReview.category.${category}`)}</li>)}</ul></dd>
      <dt>{t(catalog, "public.publicationReview.statement.groundIntro")}</dt>
      <dd>{groundLines(state, catalog)}</dd>
      <dt>{t(catalog, "public.publicationReview.statement.reasonIntro")}</dt>
      <dd><blockquote>{state.refusal?.reason ?? ""}</blockquote></dd>
    </dl>
    <p className="t2 read">{withMailLink(t(catalog, state.asks_used < 2 ? "public.publicationReview.statement.challengeFirst" : "public.publicationReview.statement.challengeFinal"))}</p>
  </div>;
}

export function PublicationReviewPanel({ runId, state, client, catalog, onAsked }: {
  runId: string;
  state: PublicationReviewState;
  client: ReviewClient;
  catalog: MessageCatalog;
  onAsked: () => void;
}) {
  const { locale } = useChromeI18n();
  const authCatalog = useSelectedAuthCatalog(locale);
  const [open, setOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // The ask went through: the answer is the request with our team, drawn with its turning ring.
  const [asked, setAsked] = useState(false);
  const [answerOnly, setAnswerOnly] = useState(false);

  function close() { setOpen(false); setConfirming(false); setAcknowledged(false); }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (acknowledged && !busy) setConfirming(true);
  }
  async function confirmed(result: ConfirmedSecurityAction) {
    if (!acknowledged || busy) return;
    setBusy(true); setMessage(null); setAsked(false);
    try {
      await client.requestPublicationReview(runId, result.step_up_grant.token);
      close();
      onAsked();
      setAsked(true);
      setMessage(t(catalog, "public.publicationReview.asked"));
    } catch (failure) {
      close();
      const finalAnswer = failure instanceof ContractHttpError &&
        (failure.serverCode === "PUBLICATION_REVIEW_PENDING" || failure.serverCode === "PUBLICATION_REVIEW_NOT_ALLOWED");
      setAnswerOnly(finalAnswer);
      const key = failure instanceof ContractHttpError && failure.serverCode === "PUBLICATION_REVIEW_PENDING"
        ? "public.publicationReview.pendingError"
        : failure instanceof ContractHttpError && failure.serverCode === "PUBLICATION_REVIEW_NOT_ALLOWED"
          ? "public.publicationReview.notAllowed"
          : failure instanceof ContractHttpError && failure.status === 404
            ? "public.publication.changeUnauthorized"
            : "public.publication.statusUnavailable";
      setMessage(t(catalog, key));
    } finally { setBusy(false); }
  }

  // The panel is one element whatever it holds, so focus parked on it when a control inside goes away stays here.
  return <div className="publicationReviewPanel stack g16">
    {!answerOnly ? <>
    {state.state === "NONE" ? <div className="stack g8">
      <p className="b">{t(catalog, "public.publication.approvalRequired")}</p>
      <p className="t2">{t(catalog, "public.publicationReview.flaggedLine")}</p>
      <Facts items={state.categories.map((category) => {
        const parts = ruleParts(catalog, category);
        return { key: category, icon: "shield" as const, title: parts.category, text: parts.rule };
      })} />
    </div> : null}
    {state.state === "UNDER_REVIEW" && message === null ? <Waiting text={t(catalog, "public.publicationReview.underReview")} status={false} /> : null}
    {state.state === "REFUSED" ? <PublicationReviewStatement state={state} catalog={catalog} /> : null}
    {message !== null && asked ? <Waiting text={message} status /> : null}
    {message !== null && !asked ? <Note kind="bad" role="status">{message}</Note> : null}
    {state.may_ask && state.state !== "UNDER_REVIEW" && !open ? <button type="button" className="btn" onClick={() => { setOpen(true); setAcknowledged(false); setMessage(null); setAsked(false); }}>{t(catalog, "public.publicationReview.askButton")}</button> : null}
    {open ? <form className="stack g16" noValidate onSubmit={submit}>
      <Facts items={[{ icon: "users", text: t(catalog, "public.publicationReview.askWarning") }]} />
      <AgreeBox checked={acknowledged} input={<input className="sr" type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />}>
        {t(catalog, "public.publicationReview.askAcknowledge")}
      </AgreeBox>
      {/* While the security check is open its own buttons act; these stay in place, out of sight, for when it closes. */}
      <div className={cx("row g8", confirming && "gone")}><button className="btn" disabled={!acknowledged || busy}>{t(catalog, "public.publicationReview.askSubmit")}</button><button type="button" className="btn out" onClick={close}>{t(catalog, "public.publication.cancel")}</button></div>
    </form> : null}
    {confirming ? <TwoStep title={t(authCatalog, "auth.security.title")}><SecurityConfirmation catalog={authCatalog} client={client} authorization={{ action: "PUBLISH", target_run_id: runId }} disabled={!acknowledged || busy} onConfirmed={confirmed} onCancel={() => setConfirming(false)} onError={() => { close(); setMessage(t(catalog, "public.publication.statusUnavailable")); }} /></TwoStep> : null}
    </> : null}
    {answerOnly && message ? <Note kind={message === t(catalog, "public.publicationReview.pendingError") ? "tell" : "bad"} role="status">{message}</Note> : null}
  </div>;
}
