"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ContractHttpError, ReplyReadRequestSchema, type AiProblemRow, type ReplyReadResponse } from "@debateai/contract";
import type { AiProblemsClient } from "../../lib/aiProblemsApi.js";
import { t, type MessageCatalog } from "../../lib/i18n/translate.js";
import { Btn, Failed, Field, Hd } from "./StaffParts";

const K = "staff.aiProblems.read";
/** The longest reason the contract takes (ReplyReadRequestSchema); the schema decides, this only stops the typing there. */
const REASON_MAX = 200;

/** Whether a row may be read: a problem send with a stored reply. A backup that answered is a healthy reply, never offered. */
export function readableRow(row: AiProblemRow): boolean {
  return row.reply_ref !== null && row.kind !== "BACKUP_ASKED";
}

/** The plain words for why a reply was not read; nothing was opened in any of them. */
function refusalWords(catalog: MessageCatalog, failure: unknown): string {
  const code = failure instanceof ContractHttpError ? failure.serverCode : null;
  switch (code) {
    case "REPLY_READ_NOT_ALLOWED": return t(catalog, `${K}.notAllowed`);
    case "REPLY_READ_NOT_OFFERED": return t(catalog, `${K}.notOffered`);
    case "REPLY_READ_DEBATE_GONE": return t(catalog, `${K}.debateGone`);
    case "REPLY_READ_NOT_A_PROBLEM": return t(catalog, `${K}.notAProblem`);
    case "REPLY_READ_ACCOUNT_CLOSED": return t(catalog, `${K}.accountClosed`);
    case "STAFF_ALERT_UNAVAILABLE": return t(catalog, `${K}.locked`);
    case "STAFF_INPUT_INVALID": return t(catalog, `${K}.reasonInvalid`);
    default: return t(catalog, `${K}.failed`);
  }
}

/**
 * "Read this reply" (migration 0235): the Owner opens one problem reply, only with that person's own "Help us fix problems" on.
 * First the Owner's reason, a few words kept with the record of the reading; then the reply and the check's own words on why it
 * refused it. What was read lives in this panel's state only: closing the panel drops it, and nothing else on the page keeps it.
 */
export function ReadReplyPanel({ row, client, catalog, onClose }: {
  row: AiProblemRow; client: Pick<AiProblemsClient, "readReply">; catalog: MessageCatalog; onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [read, setRead] = useState<ReplyReadResponse | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const shown = useRef<HTMLHeadingElement>(null);
  useEffect(() => { field.current?.focus(); }, [row.reply_ref]);
  useEffect(() => { if (read !== null) shown.current?.focus(); }, [read]);
  if (row.reply_ref === null) return null;
  const replyRef = row.reply_ref;
  const valid = ReplyReadRequestSchema.safeParse({ reason }).success;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!valid) { setRefused(t(catalog, `${K}.reasonInvalid`)); return; }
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
          <Field ref={field} id="ai-problems-read-reason" name="reason" autoComplete="off" maxLength={REASON_MAX} value={reason}
            onChange={(event) => setReason(event.target.value)} label={t(catalog, `${K}.reason`)} help={t(catalog, `${K}.reasonHelp`)}
            helpId="ai-problems-read-reason-help" aria-describedby="ai-problems-read-reason-help"/>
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
