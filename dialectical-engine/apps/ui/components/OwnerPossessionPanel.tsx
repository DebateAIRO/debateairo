"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { StaffApiClient } from "../lib/staffApi.js";
import { formatDate, t, type MessageCatalog } from "../lib/i18n/translate.js";
import type { LocaleCode } from "../lib/i18n/locales.js";
import { Btn, Done, Failed, Field, Hd } from "./staff/StaffParts";
export type OwnerPossessionReceipt = Awaited<ReturnType<StaffApiClient["possess"]>>;
/** Receipts and status the parent keeps, so collapsing the disclosure that holds this panel never loses a receipt the owner still has to pass on. */
export interface OwnerPossessionRecord {
    readonly receipts: readonly OwnerPossessionReceipt[];
    readonly status: string | null;
}
export function OwnerPossessionPanel({ client, catalog, locale = "en", disabled, onAuthorityEnded, onBusyChange, record, onRecordChange }: {
    client: StaffApiClient;
    catalog: MessageCatalog;
    locale?: LocaleCode;
    disabled: boolean;
    onAuthorityEnded: () => void;
    onBusyChange: (busy: boolean) => void;
    record?: OwnerPossessionRecord;
    onRecordChange?: (update: (current: OwnerPossessionRecord) => OwnerPossessionRecord) => void;
}) {
    const [busy, setBusy] = useState(false);
    const [own, setOwn] = useState<OwnerPossessionRecord>({ receipts: [], status: null });
    const { receipts, status } = record ?? own;
    const update = onRecordChange ?? setOwn;
    const setStatus = (next: string | null) => update((current) => ({ ...current, status: next }));
    const setReceipts = (next: (completed: readonly OwnerPossessionReceipt[]) => readonly OwnerPossessionReceipt[]) =>
        update((current) => ({ ...current, receipts: next(current.receipts) }));
    useEffect(() => {
        const ended = () => update(() => ({ receipts: [], status: null }));
        window.addEventListener("debateai:staff-session-ended", ended);
        return () => window.removeEventListener("debateai:staff-session-ended", ended);
    }, []);
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (disabled || busy)
            return;
        const form = event.currentTarget, data = new FormData(form);
        const command_id = String(data.get("command_id") ?? "").trim();
        const command_nonce = String(data.get("command_nonce") ?? "").trim();
        const firstCredentialId = String(data.get("credential_one") ?? "").trim();
        const secondCredentialId = String(data.get("credential_two") ?? "").trim();
        const credentialIds = secondCredentialId === "" ? [firstCredentialId] : [firstCredentialId, secondCredentialId];
        const password = String(data.get("password") ?? ""), totp_code = String(data.get("totp_code") ?? "");
        form.reset();
        setBusy(true);
        onBusyChange(true);
        update(() => ({ receipts: [], status: null }));
        try {
            if (firstCredentialId === "" || new Set(credentialIds).size !== credentialIds.length)
                throw new Error("STAFF_INPUT_INVALID");
            const prerequisite = await client.prerequisite({ purpose: "OWNER_POSSESSION", command_id, command_nonce, password, totp_code });
            onAuthorityEnded();
            for (const credential_id of credentialIds) {
                const receipt = await client.possess({ command_id, command_nonce, credential_id, prerequisite_handle: prerequisite.prerequisite_handle });
                setReceipts((completed) => [...completed, receipt]);
            }
            setStatus("staff.possessed");
        }
        catch {
            setStatus("staff.failed");
        }
        finally {
            setBusy(false);
            onBusyChange(false);
        }
    }
    /* "Receipt: {id} · Expires: {expires}" is one catalogue line; the design shows its two parts on two lines, the expiry
       as a date and time read in the page's language, as every other staff date is. */
    const receiptLine = (receipt: OwnerPossessionReceipt, number: number) => {
        const [first = "", second = ""] = t(catalog, "staff.possessionReceipt", { id: SLOT, expires: SLOT }).split(/\s+·\s+/u);
        const [before = "", after = ""] = first.split(SLOT);
        const [ahead = "", behind = ""] = second.split(SLOT);
        /* The exact instant stays on the <time> element, for the operator who needs it to the second. */
        const expires = <time dateTime={receipt.expires_at}>{formatDate(locale, receipt.expires_at, { dateStyle: "medium", timeStyle: "short" })}</time>;
        return <><p><span className="mut num" aria-hidden="true">{number}</span>{before}<span className="sf-id">{receipt.receipt_id}</span>{after}</p>{second !== "" ? <p className="sm t2 num">{ahead}{expires}{behind}</p> : null}</>;
    };
    return <>
    <form data-owner-possession onSubmit={submit}>
      <fieldset className="sf-fs sf-form" disabled={disabled || busy}>
        <Hd icon="shield"><div className="stack g4"><h3 className="sf-h">{t(catalog, "staff.possession")}</h3><p className="sm t2">{t(catalog, "staff.possessionHint")}</p></div></Hd>
        {([["command_id", "staff.command"], ["command_nonce", "staff.nonce"], ["credential_one", "staff.keyOne"], ["credential_two", "staff.keyTwo"], ["password", "staff.password"], ["totp_code", "staff.code"]] as const).map(([name, key]) =>
          <Field key={name} id={`owner-${name}`} name={name} label={t(catalog, key)} type={name === "password" || name === "command_nonce" ? "password" : "text"}
            autoComplete={name === "password" ? "current-password" : name === "totp_code" ? "one-time-code" : "off"} maxLength={name === "command_nonce" ? 43 : 1024} required={name !== "credential_two"} aria-invalid="false"
            {...(name === "totp_code" ? { className: "code", inputMode: "numeric" as const, style: { maxWidth: 220 } } : {})}/>)}
        <Btn type="submit" cls="out">{t(catalog, "staff.possess")}</Btn>
      </fieldset>
    </form>
    {status !== null || receipts.length > 0 ? <div className="stack g12" role="status">
      {status === "staff.possessed" ? <Done title={t(catalog, status)} text={receipts.length > 0 ? t(catalog, "staff.receiptsHint") : undefined}/> : null}
      {status !== null && status !== "staff.possessed" ? <Failed>{t(catalog, status)}</Failed> : null}
      {receipts.length > 0 ? <div className="stack g12" data-owner-receipts>
        {status !== "staff.possessed" ? <p className="sm t2">{t(catalog, "staff.receiptsHint")}</p> : null}
        <ol className="rows sf-receipts">{receipts.map((receipt, index) => <li className="sf-line" key={receipt.receipt_id}>{receiptLine(receipt, index + 1)}</li>)}</ol>
      </div> : null}
    </div> : null}
  </>;
}
const SLOT = "\u2063\u2063";
