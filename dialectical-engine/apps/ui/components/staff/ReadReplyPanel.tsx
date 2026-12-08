"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ContractHttpError, REPLY_READ_REASONS, type AiProblemRow, type ReplyReadReason, type ReplyReadResponse } from "@debateai/contract";
import type { AiProblemsClient } from "../../lib/aiProblemsApi.js";
import { t, type MessageCatalog } from "../../lib/i18n/translate.js";
import { Btn, Failed, Hd, Select } from "./StaffParts";

const K = "staff.aiProblems.read";
const REASON_FIELD = "ai-problems-read-reason";

/**
 * Whether a row may be read: a problem send with a stored reply. A backup that answered is a healthy reply, never offered; a report
 * on a public debate runs on someone else's run (the author's or another digger's), so its calls are never offered either. The
 * server is the judge of both; this only keeps the button off rows it would refuse.
 */
export function readableRow(row: AiProblemRow): boolean {
  return row.reply_ref !== null && row.kind !== "BACKUP_ASKED" && !/^(?:REPAIR:STRUCTURE:)?PUBLIC_REPORT:/u.test(row.site ?? "");
}

/** The plain words for why a reply was not read; nothing was opened in any of them. */
function refusalWords(catalog: MessageCatalog, failure: unknown): string {
  const code = failure instanceof ContractHttpError ? failure.serverCode : null;
  switch (code) {
    case "REPLY_READ_NOT_ALLOWED": return t(catalog, `${K}.notAllowed`);
    case "REPLY_READ_NOT_OFFERED": return t(catalog, `${K}.notOffered`);
    case "REPLY_READ_DEBATE_GONE": return t(catalog, `${K}.debateGone`);
    case "REPLY_READ_NOT_A_PROBLEM": return t(catalog, `${K}.notAProblem`);
    case "REPLY_READ_NOT_THEIRS": return t(catalog, `${K}.notTheirs`);
    case "REPLY_READ_ACCOUNT_CLOSED": return t(catalog, `${K}.accountClosed`);
    case "STAFF_ALERT_UNAVAILABLE": return t(catalog, `${K}.locked`);
    case "STAFF_INPUT_INVALID": return t(catalog, `${K}.reasonInvalid`);
    default: return t(catalog, `${K}.failed`);
  }
}

/**
 * "Read this reply" (migration 0235): the Owner opens one problem reply, only with that person's own "Help us fix problems" on.
 * First the Owner's reason, chosen from a fixed list and kept with the record of the reading (never words of the Owner's own); then
 * the reply and the check's own words on why it refused it. What was read lives in this panel's state only: closing the panel drops
 * it, and nothing else on the page keeps it.
 */
export function ReadReplyPanel({ row, client, catalog, onClose }: {
  row: AiProblemRow; client: Pick<AiProblemsClient, "readReply">; catalog: MessageCatalog; onClose: () => void;
}) {
  const [reason, setReason] = useState<ReplyReadReason | "">("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [read, setRead] = useState<ReplyReadResponse | null>(null);
  const shown = useRef<HTMLHeadingElement>(null);
  useEffect(() => { document.getElementById(REASON_FIELD)?.focus(); }, [row.reply_ref]);
  useEffect(() => { if (read !== null) shown.current?.focus(); }, [read]);
  if (row.reply_ref === null) return null;
  const replyRef = row.reply_ref;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (reason === "") { setRefused(t(catalog, `${K}.reasonInvalid`)); return; }
    setBusy(true);
    setRefused(null);
    try {
      setRead(await client.readReply(replyRef, reason));
    } catch (failure) {
      setRefused(refusalWords(catalog, failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel stack g12" aria-labelledby="ai-problems-read-title" data-ai-problems-read={replyRef}>
      <Hd icon="eye"><h3 className="sf-h" id="ai-problems-read-title">{t(catalog, `${K}.title`)}</h3></Hd>
      <p className="sm t2">{t(catalog, `${K}.hint`)}</p>
      <p className="sm t2 sf-id">{t(catalog, "staff.aiProblems.latest.reply", { id: replyRef })}</p>
      {read === null
        ? <form className="sf-contents" onSubmit={(event) => { void submit(event); }}><fieldset className="sf-fs sf-inline">
          <Select id={REASON_FIELD} name="reason" value={reason} label={t(catalog, `${K}.reason`)}
            onChange={(event) => setReason((REPLY_READ_REASONS as readonly string[]).includes(event.target.value) ? event.target.value as ReplyReadReason : "")}>
            <option value="">{t(catalog, `${K}.reasonChoose`)}</option>
            {REPLY_READ_REASONS.map((code) => <option key={code} value={code}>{t(catalog, `${K}.reasons.${code}`)}</option>)}
          </Select>
          <Btn type="submit" cls="out" disabled={busy}>{t(catalog, `${K}.open`)}</Btn>
        </fieldset></form>
        : <div className="stack g8" data-ai-problems-read-shown>
          <h4 className="b" tabIndex={-1} ref={shown}>{t(catalog, `${K}.reply`)}</h4>
          <pre className="sf-cmdT" data-ai-problems-read-reply>{read.reply}</pre>
          <h4 className="b">{t(catalog, `${K}.detail`)}</h4>
          {read.refusal_detail === null ? <p className="sm t2">{t(catalog, `${K}.noDetail`)}</p>
            : <pre className="sf-cmdT" data-ai-problems-read-detail>{read.refusal_detail}</pre>}
        </div>}
      <div role="status" data-ai-problems-read-said>{refused === null ? null : <Failed>{refused}</Failed>}</div>
      <div className="row"><Btn cls="out" onClick={onClose}>{t(catalog, `${K}.close`)}</Btn></div>
    </section>
  );
}
