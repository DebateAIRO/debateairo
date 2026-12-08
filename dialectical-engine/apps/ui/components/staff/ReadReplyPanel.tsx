"use client";
import { useEffect, useRef, useState } from "react";
import { ContractHttpError, type AiProblemRow, type AiWorkReadResponse } from "@debateai/contract";
import type { AiProblemsClient } from "../../lib/aiProblemsApi.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import { Btn, Failed, Hd } from "./StaffParts";

const K = "staff.aiProblems.read";
const OPEN_BUTTON = "ai-problems-read-open-now";

/** A row of either list a reply can be read from: a problem call of the AI problems tab, or any call of one debate (0236). */
type ReplyRow = Pick<AiProblemRow, "reply_ref">;

/** Whether a row's reply may be asked for here: it has a stored reply. The server decides whether it may be opened. */
export function readableRow(row: ReplyRow): boolean {
  return row.reply_ref !== null;
}

/** The plain words for why a reply was not read; nothing was opened in any of them. */
function refusalWords(catalog: MessageCatalog, failure: unknown): string {
  const code = failure instanceof ContractHttpError ? failure.serverCode : null;
  switch (code) {
    case "AI_WORK_READ_NOT_OFFERED": return t(catalog, `${K}.notOffered`);
    case "AI_WORK_READ_NOT_FOUND": return t(catalog, `${K}.notFound`);
    case "AI_WORK_READ_ACCOUNT_CLOSED": return t(catalog, `${K}.accountClosed`);
    case "AI_WORK_READ_CHANGED_HANDS": return t(catalog, `${K}.changedHands`);
    case "AI_WORK_READ_DEBATE_GONE": return t(catalog, `${K}.debateGone`);
    case "AI_WORK_READ_TURNED_OFF": return t(catalog, `${K}.turnedOff`);
    case "AI_WORK_READ_EXPIRED": return t(catalog, `${K}.expired`);
    case "STAFF_ALERT_UNAVAILABLE": return t(catalog, `${K}.locked`);
    default: return t(catalog, `${K}.failed`);
  }
}

/**
 * "Read this reply" (migration 0235): the Owner, or a member the Owner allowed to read AI work, opens one stored AI reply. First a
 * line on what opening does, and the one button that opens it (each opening is written in the team's audit trail before the reply
 * is opened); then why it was allowed, the reply, the check's own words on why it refused it, and the facts kept beside it. What was
 * read lives in this panel's state only: closing the panel drops it, and nothing else on the page keeps it.
 */
export function ReadReplyPanel({ row, client, catalog, locale, onClose }: {
  row: ReplyRow; client: Pick<AiProblemsClient, "readReply">; catalog: MessageCatalog; locale: string; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [read, setRead] = useState<AiWorkReadResponse | null>(null);
  const shown = useRef<HTMLHeadingElement>(null);
  useEffect(() => { document.getElementById(OPEN_BUTTON)?.focus(); }, [row.reply_ref]);
  useEffect(() => { if (read !== null) shown.current?.focus(); }, [read]);
  if (row.reply_ref === null) return null;
  const replyRef = row.reply_ref;

  async function open() {
    if (busy) return;
    setBusy(true);
    setRefused(null);
    try {
      setRead(await client.readReply(replyRef));
    } catch (failure) {
      setRefused(refusalWords(catalog, failure));
    } finally {
      setBusy(false);
    }
  }
  const time = (at: string | null) => at === null ? null : formatDate(locale, at, { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" });
  const listed: ReadonlyArray<readonly [string, string | null]> = read === null ? [] : [
    ["site", read.facts.site], ["model", read.facts.model], ["outcome", read.facts.outcome], ["level", read.facts.level],
    ["started", time(read.facts.started_at)], ["finished", time(read.facts.finished_at)], ["parse", read.facts.parse_status],
    ["failureClass", read.facts.failure_class], ["finishReason", read.facts.finish_reason],
    ["limit", read.facts.limit === null ? null : String(read.facts.limit)],
    ["thinking", read.facts.thinking_tokens === null ? null : String(read.facts.thinking_tokens)],
    ["issues", read.facts.issues === null || read.facts.issues.length === 0 ? null : read.facts.issues.join(", ")]
  ];
  const facts = listed.filter((fact): fact is readonly [string, string] => fact[1] !== null);

  return (
    <section className="panel stack g12" aria-labelledby="ai-problems-read-title" data-ai-problems-read={replyRef}>
      <Hd icon="eye"><h3 className="sf-h" id="ai-problems-read-title">{t(catalog, `${K}.title`)}</h3></Hd>
      <p className="sm t2 sf-id">{t(catalog, "staff.aiProblems.latest.reply", { id: replyRef })}</p>
      {read === null
        ? <>
          <p className="sm t2">{t(catalog, `${K}.hint`)}</p>
          <div className="row"><Btn id={OPEN_BUTTON} cls="out" disabled={busy} onClick={() => { void open(); }}>{t(catalog, `${K}.open`)}</Btn></div>
        </>
        : <div className="stack g8" data-ai-problems-read-shown>
          <p className="sm t2" data-ai-problems-read-basis={read.basis}>{t(catalog, `${K}.basis.${read.basis}`)}</p>
          <h4 className="b" tabIndex={-1} ref={shown}>{t(catalog, `${K}.reply`)}</h4>
          <pre className="sf-cmdT" data-ai-problems-read-reply>{read.reply}</pre>
          <h4 className="b">{t(catalog, `${K}.detail`)}</h4>
          {read.refusal_detail === null ? <p className="sm t2">{t(catalog, `${K}.noDetail`)}</p>
            : <pre className="sf-cmdT" data-ai-problems-read-detail>{read.refusal_detail}</pre>}
          <h4 className="b">{t(catalog, `${K}.facts`)}</h4>
          <dl className="sf-figs" data-ai-problems-read-facts>
            {facts.map(([name, value]) => <div key={name} data-ai-problems-read-fact={name}><dt>{t(catalog, `${K}.fact.${name}`)}</dt><dd className="sf-id">{value}</dd></div>)}
          </dl>
        </div>}
      <div role="status" data-ai-problems-read-said>{refused === null ? null : <Failed>{refused}</Failed>}</div>
      <div className="row"><Btn cls="out" onClick={onClose}>{t(catalog, `${K}.close`)}</Btn></div>
    </section>
  );
}
