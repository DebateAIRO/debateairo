"use client";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ContractHttpError, type HelpChatListed, type HelpChatReadResponse, type HelpChatsPage } from "@debateai/contract";
import { createHelpChatsClient, type HelpChatsClient } from "../../lib/helpChatsApi.js";
import { holdsNoStaffSession } from "../../lib/contractClient.js";
import { countRead } from "./staffReads.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import { getLocale, type LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import { Btn, Failed, Field, Hd, None, Tray } from "./StaffParts";

const K = "staff.helpChats";
const OPEN_BUTTON = "help-chats-read-open-now";
/** What a reference may be when it is looked for: its first 1 to 8 characters, 0-9 and A-F, either case. */
const REFERENCE = /^[0-9A-Fa-f]{1,8}$/u;

/** A language by its own name when the site knows it, else by its code. */
function languageName(code: string): string {
  const known = getLocale(code);
  return known.code === code ? known.nativeName : code;
}

/** The plain words for why a conversation was not shown; nothing was opened in any of them. */
function refusalWords(catalog: MessageCatalog, failure: unknown): string {
  const code = failure instanceof ContractHttpError ? failure.serverCode : null;
  switch (code) {
    case "HELP_CHAT_READ_NOT_FOUND": return t(catalog, `${K}.read.notFound`);
    case "HELP_CHAT_READ_GONE": return t(catalog, `${K}.read.gone`);
    case "HELP_CHAT_READ_EXPIRED": return t(catalog, `${K}.read.expired`);
    case "STAFF_ALERT_UNAVAILABLE": return t(catalog, `${K}.read.locked`);
    default: return t(catalog, `${K}.read.failed`);
  }
}

/**
 * One conversation opened. First a line on what opening does, and the one button that opens it (each opening is written in the
 * team's audit trail before anything is opened); then each turn in order: who wrote it, when, for the help chat's turn how it
 * answered (in plain words), the text, and the help articles, buttons and link it showed. What was read lives in this panel's state
 * only: closing the panel drops it, and nothing else on the page keeps it.
 */
export function HelpChatReadPanel({ row, client, catalog, locale, onClose }: {
  row: HelpChatListed; client: Pick<HelpChatsClient, "read">; catalog: MessageCatalog; locale: string; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [read, setRead] = useState<HelpChatReadResponse | null>(null);
  const shown = useRef<HTMLHeadingElement>(null);
  useEffect(() => { document.getElementById(OPEN_BUTTON)?.focus(); }, [row.id]);
  useEffect(() => { if (read !== null) shown.current?.focus(); }, [read]);

  async function open() {
    if (busy) return;
    setBusy(true);
    setRefused(null);
    try {
      setRead(await client.read(row.id));
    } catch (failure) {
      setRefused(refusalWords(catalog, failure));
    } finally {
      setBusy(false);
    }
  }
  const time = (at: string) => t(catalog, `${K}.read.at`, { time: formatDate(locale, at, { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" }) });

  return (
    <section className="panel stack g12" aria-labelledby="help-chats-read-title" data-help-chats-read={row.id}>
      <Hd icon="eye"><h3 className="sf-h" id="help-chats-read-title">{t(catalog, `${K}.read.title`)}</h3></Hd>
      <p className="sm t2 sf-id">{t(catalog, `${K}.read.reference`, { reference: row.reference })}</p>
      {read === null
        ? <>
          <p className="sm t2">{t(catalog, `${K}.read.hint`)}</p>
          <div className="row"><Btn id={OPEN_BUTTON} cls="out" disabled={busy} onClick={() => { void open(); }}>{t(catalog, `${K}.read.open`)}</Btn></div>
        </>
        : <div className="stack g12" data-help-chats-read-shown>
          <h4 className="b" tabIndex={-1} ref={shown}>{t(catalog, `${K}.read.turns`)}</h4>
          <ol className="rows" data-help-chats-turns>
            {read.turns.map((turn) => <li key={turn.seq} className="stack g4" data-help-chats-turn={turn.role}>
              <p className="b">{turn.role === "person" ? t(catalog, `${K}.read.person`) : t(catalog, `${K}.read.helper`)}</p>
              <p className="sm t2" data-help-chats-turn-at>{time(turn.at)}</p>
              {turn.role === "helper" ? <p className="sm t2" data-help-chats-kind={turn.outcome}>{t(catalog, `${K}.kind.${turn.outcome}`)}</p> : null}
              <p className="sf-chatT" lang={read.language} dir="auto" data-help-chats-text>{turn.text}</p>
              {turn.sources.length === 0 ? null : <p className="sm t2 sf-id" data-help-chats-sources>{t(catalog, `${K}.read.sources`, { ids: turn.sources.join(", ") })}</p>}
              {turn.actions.length === 0 ? null : <p className="sm t2 sf-id" data-help-chats-actions>{t(catalog, `${K}.read.actions`, { ids: turn.actions.join(", ") })}</p>}
              {turn.link === null ? null : <p className="sm t2 sf-id" data-help-chats-link>{t(catalog, `${K}.read.link`, { link: turn.link })}</p>}
            </li>)}
          </ol>
        </div>}
      <div role="status" data-help-chats-read-said>{refused === null ? null : <Failed>{refused}</Failed>}</div>
      <div className="row"><Btn cls="out" onClick={onClose}>{t(catalog, `${K}.read.close`)}</Btn></div>
    </section>
  );
}

/**
 * "Help chats" (migration 0252): the help chat's saved conversations, newest last message first, 50 at a time with "Show older":
 * when each started, its last message, its language, whether the person was signed in, how many messages it holds and its
 * reference, never a word of it. A box finds conversations by the reference the person was shown. Open, in the row's first cell,
 * opens the reading panel under the list; one more press there opens the conversation. The server is the only judge of who may see
 * it (the Owner, and the members the Owner allowed to read help chats): a refused read renders nothing at all. A later read the
 * server could not finish keeps the last answer and says so.
 */
export function HelpChatsPanel({ client, catalog = staffEnglish, locale = "en" }: { client?: HelpChatsClient; catalog?: MessageCatalog; locale?: LocaleCode }) {
  const api = useMemo(() => client ?? createHelpChatsClient(), [client]);
  const [page, setPage] = useState<HelpChatsPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The reference being looked for (upper case), null while every conversation is listed; and what the box holds. */
  const [reference, setReference] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [badReference, setBadReference] = useState(false);
  const [reading, setReading] = useState<HelpChatListed | null>(null);
  const reads = useRef(0);
  const referenceNow = useRef<string | null>(null);

  async function load(wanted: string | null, before: string | null = null) {
    const current = ++reads.current;
    setBusy(true);
    try {
      const value = await api.list({ before, reference: wanted });
      if (current !== reads.current) return;
      setPage((now) => before === null || now === null ? value
        : { conversations: [...now.conversations, ...value.conversations.filter((row) => !now.conversations.some((seen) => seen.id === row.id))],
          next_before: value.next_before });
      setFailed(false);
      if (before === null) setReading(null);
    } catch (failure) {
      if (current !== reads.current) return;
      // A read the server could not finish, or that never reached it, keeps what is already shown and says so. A refusal is the
      // server saying this is not the Owner or a reader: the tab goes, as it does when the first read is refused.
      const serverFault = failure instanceof ContractHttpError && (failure.status === 0 || failure.status >= 500);
      if (!serverFault) { setPage(null); setReading(null); }
      setFailed(serverFault);
    } finally {
      if (current === reads.current) setBusy(false);
    }
  }
  useEffect(() => {
    const authorityChanged = (event: Event) => {
      const capabilities = (event as CustomEvent<{ capabilities: string[] }>).detail.capabilities;
      if (capabilities.length === 0) { reads.current++; setPage(null); setFailed(false); setReading(null); } else countRead(event, load(referenceNow.current));
    };
    window.addEventListener("debateai:staff-authority-changed", authorityChanged);
    // Before the team sign-in this browser holds no team cookie, and the read could only be refused.
    if (!holdsNoStaffSession()) void load(referenceNow.current);
    return () => { reads.current++; window.removeEventListener("debateai:staff-authority-changed", authorityChanged); api.cancel(); };
  }, [api]);
  if (page === null) return null;

  function find(event: FormEvent) {
    event.preventDefault();
    const typed = draft.trim();
    if (typed !== "" && !REFERENCE.test(typed)) { setBadReference(true); return; }
    setBadReference(false);
    const wanted = typed === "" ? null : typed.toUpperCase();
    referenceNow.current = wanted;
    setReference(wanted);
    void load(wanted);
  }
  function showAll() {
    setDraft("");
    setBadReference(false);
    referenceNow.current = null;
    setReference(null);
    void load(null);
  }
  const time = (at: string) => formatDate(locale, at, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
  const columns = ["started", "last", "language", "signedIn", "turns", "reference"] as const;

  return <Tray id="help-chats" icon="chat" kind="tell" title={t(catalog, `${K}.title`)} hint={t(catalog, `${K}.hint`)} busy={busy} attrs={{ "data-help-chats": "" }}>
    <div className="panel stack g16">
      <form className="row g8" onSubmit={find} data-help-chats-find>
        <Field label={t(catalog, `${K}.find`)} id="help-chats-reference" help={t(catalog, `${K}.findHelp`)} helpId="help-chats-reference-help"
          value={draft} maxLength={8} autoComplete="off" spellCheck={false} aria-invalid={badReference}
          aria-describedby="help-chats-reference-help" onChange={(event) => { setDraft(event.target.value); setBadReference(false); }}/>
        <Btn type="submit" cls="out sm" disabled={busy}>{t(catalog, `${K}.findButton`)}</Btn>
        {reference === null ? null : <Btn cls="out sm" disabled={busy} data-help-chats-all="" onClick={showAll}>{t(catalog, `${K}.showAll`)}</Btn>}
      </form>
      <div role="status" data-help-chats-said>
        {badReference ? <Failed>{t(catalog, `${K}.badReference`)}</Failed> : failed ? <Failed>{t(catalog, `${K}.failed`)}</Failed> : null}
      </div>
      {/* A reference is the id's first eight characters, so two conversations can share one: say so before either is opened. */}
      {reference !== null && reference.length === 8 && page.conversations.filter((row) => row.reference === reference).length > 1
        ? <p className="b sm" data-help-chats-shared>{t(catalog, `${K}.sharedReference`)}</p> : null}
      {page.conversations.length === 0
        ? <None data-help-chats-empty="">{reference === null ? t(catalog, `${K}.empty`) : t(catalog, `${K}.emptyReference`, { reference })}</None>
        : <div className="tblWrap sf-audit"><table className="tbl" data-help-chats-rows>
          <thead><tr>{columns.map((column) => <th scope="col" key={column}>{t(catalog, `${K}.col.${column}`)}</th>)}</tr></thead>
          <tbody>{page.conversations.map((row) => <tr key={row.id} data-help-chat={row.id}>
            <td><div className="stack g4">{time(row.started_at)}
              <Btn cls="out sm" data-help-chats-open={row.id} aria-describedby={`help-chat-${row.id}`} onClick={() => setReading(row)}>{t(catalog, `${K}.open`)}</Btn></div></td>
            <td>{time(row.last_message_at)}</td>
            <td>{languageName(row.language)}</td>
            <td>{row.signed_in ? t(catalog, `${K}.signedIn`) : t(catalog, `${K}.notSignedIn`)}</td>
            <td className="num">{row.turns}</td>
            <td className="sf-id" id={`help-chat-${row.id}`}>{row.reference}</td>
          </tr>)}</tbody>
        </table></div>}
      {page.next_before === null ? null
        : <div className="row"><Btn cls="out sm" disabled={busy} data-help-chats-more="" onClick={() => { void load(reference, page.next_before); }}>{t(catalog, `${K}.more`)}</Btn></div>}
      {reading === null ? null
        : <HelpChatReadPanel key={reading.id} row={reading} client={api} catalog={catalog} locale={locale} onClose={() => setReading(null)}/>}
    </div>
  </Tray>;
}
