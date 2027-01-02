"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ContractHttpError, type ContractClient } from "@debateai/contract";
import { PrivacyPolicyModal } from "@/components/consent/PrivacyPolicyModal";
import { TermsOfServiceModal } from "@/components/consent/TermsOfServiceModal";
import { useLegalDocumentSummary } from "@/components/consent/useLegalDocument";
import { GateWaiting } from "@/components/GateWaiting";
import { endSession } from "@/lib/endSession";
import { focusIsLost } from "@/lib/focusGuard";
import { CardGo, I, Tile } from "@/components/ui/kit";
import { contractClient } from "@/lib/contractClient";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

type GateClient = Pick<ContractClient, "getLegalStatus" | "acceptLegal" | "logout">;
type Kind = "TERMS" | "PRIVACY";
type GateState = "checking" | "clear" | "required";
type GateError = "failed" | "stale" | "signOutFailed";

/**
 * Paid plans L4 (spec 2026-09-29 §2.3.2). After sign-in, a person whose last acceptance of the Terms
 * or Privacy Policy is below the manifest's re-acceptance floor, or who has no record of it (in hosted
 * mode; in local mode only when the manifest's floor is set), must read the current version to its
 * end and accept it before the page shows. The server decides which documents are owed (the status
 * read); this screen only shows what it answers. The server is the gate
 * that matters — billing routes refuse LEGAL_REACCEPTANCE_REQUIRED — so a failed STATUS read lets the
 * page through rather than lock a person out of their own debates.
 *
 * TWO WAYS OUT. Declining new terms never costs a person their account rights: the screen offers
 * sign-out and a link to /settings, which AuthGate never covers (legalGate={false}), so account
 * deletion, consent withdrawal and sign-out stay reachable without accepting anything.
 *
 * A STALE PAIR (final review M-3), handled as sign-up handles it (SignUpFlow): the documents' editions
 * ship with the page, so the page is what reloads, and the screen offers that reload. Until it happens
 * the read marks are withdrawn, so "Accept and continue" cannot send the stale pair again. The same
 * happens before anything is sent when a document's text, fetched as it is opened, turns out to be
 * another edition than the page names: what is accepted is always the edition whose text was shown.
 */
export function LegalAcceptGate({
  catalog,
  children,
  client = contractClient,
  onSignedOut = () => window.location.assign("/login"),
  reloadPage = () => window.location.reload(),
  checkingView,
  serverClear = false,
  sessionPending = false
}: Readonly<{
  catalog?: MessageCatalog | undefined;
  children: ReactNode;
  /** V4 screen review (map-f6): what shows while the status is read (AuthGate passes its own); left out: "Checking session…". */
  checkingView?: ReactNode | undefined;
  client?: GateClient;
  /** Where a signed-out person goes; a prop so render tests never navigate jsdom. */
  onSignedOut?: () => void;
  /** Reloads the page after LEGAL_DOCUMENT_STALE, as sign-up does; a prop so render tests stay in jsdom. */
  reloadPage?: () => void;
  /**
   * True when the page's server read the legal status with the session cookie and nothing was to be accepted: the page
   * shows at once and the status is not read again here. False: the status is read here, as before.
   */
  serverClear?: boolean;
  /**
   * True while AuthGate is still checking the session: the waiting view shows and the status is not read yet (nobody is
   * known to be signed in). AuthGate draws this gate from its first render, so the waiting view is one element from the
   * session check to the end of the status read.
   */
  sessionPending?: boolean;
}>) {
  const { locale, catalog: chrome } = useChromeI18n();
  const terms = useLegalDocumentSummary("terms");
  const privacy = useLegalDocumentSummary("privacy");
  const textsChanged = terms.stale || privacy.stale;
  const [state, setState] = useState<GateState>(serverClear ? "clear" : "checking");
  const [required, setRequired] = useState<readonly Kind[]>([]);
  const [read, setRead] = useState<ReadonlySet<Kind>>(new Set());
  const [open, setOpen] = useState<Kind | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<GateError | null>(null);
  // Keyboard audit 2026-11-12: a stale pair withdraws the read marks, so Accept stays off under focus; the way on is
  // Reload, which appears above the list: focus goes there.
  const reload = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (error === "stale" && (focusIsLost() || document.activeElement?.matches(":disabled"))) reload.current?.focus();
  }, [error]);
  // Keyboard audit 2026-11-12: the screen can come up over a page the person was using (the ask page hides under it,
  // V4AskGate). Focus is then on nothing, or on the hidden page behind it, and nothing says where it is: it goes to the
  // heading, which names the screen (the next Tab is its first control). On a fresh page load nothing was in use, so
  // nothing moves, and focus on something real that the screen does not cover stays there.
  const title = useRef<HTMLHeadingElement>(null);
  const inUse = useRef(false);
  useLayoutEffect(() => {
    // Read before the browser takes focus away from a page that hid as this screen came.
    const held = document.activeElement;
    inUse.current = held !== null && held !== document.body;
    const used = (): void => { inUse.current = true; };
    document.addEventListener("focusin", used);
    return () => document.removeEventListener("focusin", used);
  }, []);
  useEffect(() => {
    if (state !== "required" || !inUse.current) return;
    const held = document.activeElement;
    if (focusIsLost() || (held !== null && held.closest("[hidden], [inert], [aria-hidden='true']") !== null)) title.current?.focus();
  }, [state]);

  useEffect(() => {
    if (!textsChanged) return;
    setRead(new Set());
    setError("stale");
  }, [textsChanged]);

  useEffect(() => {
    if (serverClear || sessionPending) return;
    let active = true;
    // Promise.resolve().then(...) turns a synchronous throw (a composition without the method)
    // into the same "read failed" path as a network error.
    void Promise.resolve().then(() => client.getLegalStatus(locale)).then((status) => {
      if (!active) return;
      const kinds = status.must_accept.map((document) => document.kind);
      setRequired(kinds);
      setState(kinds.length === 0 ? "clear" : "required");
      // Ruling Q-10: a failed read lets the page through (fail open); the billing routes' own
      // LEGAL_REACCEPTANCE_REQUIRED refusal is the guard that cannot be skipped.
    }, () => { if (active) setState("clear"); });
    return () => { active = false; };
  }, [client, locale, serverClear, sessionPending]);

  // The waiting view, the session's and the status read's alike: the page's own, or the site's one line. It is not the
  // gate, so it is not marked `data-no-quota` (the top bar took its quota ring out for the moment of every such wait, and
  // its links jumped); only the accept screen below is.
  if (sessionPending || state === "checking") return checkingView !== undefined ? <>{checkingView}</> : <GateWaiting catalog={catalog} />;
  if (state === "clear") return <>{children}</>;

  const allRead = required.every((kind) => read.has(kind));
  const acknowledge = (kind: Kind) => () => {
    setRead(new Set([...read, kind]));
    setOpen(null);
  };

  async function acceptAll(): Promise<void> {
    const documents = required.map((kind) => {
      const summary = (kind === "TERMS" ? terms : privacy).summary;
      return summary === null ? null : { kind, version: summary.version, sha256: summary.sha256 };
    });
    if (textsChanged || documents.some((document) => document === null)) {
      setRead(new Set());
      setError("stale");
      return;
    }
    setBusy(true);
    setError(null);
    let saved = false;
    try {
      await client.acceptLegal({
        documents: documents.filter((document) => document !== null),
        locale
      });
      saved = true;
      const after = await client.getLegalStatus(locale);
      if (after.must_accept.length === 0) setState("clear");
      else setRequired(after.must_accept.map((document) => document.kind));
    } catch (failure) {
      // Once acceptLegal has resolved the acceptance IS recorded, so a failed re-read is only a failed
      // status read: ruling Q-10 lets the page through, never "could not be saved".
      if (saved) setState("clear");
      else if (failure instanceof ContractHttpError && failure.serverCode === "LEGAL_DOCUMENT_STALE") {
        // The pair on this page is no longer current: withdraw the read marks until the page reloads.
        setRead(new Set());
        setError("stale");
      } else setError("failed");
    } finally {
      setBusy(false);
    }
  }

  async function signOut(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await endSession(client, { redirectTo: null });
      // DL3-F3, the same clear SessionControls runs: the support transcript never outlives the session.
      onSignedOut();
    } catch {
      setError("signOutFailed");
    } finally {
      setBusy(false);
    }
  }

  // The design's AcceptDocuments (25-gates): each document is a thing a person opens, so it is a living card; one that was
  // read to its end carries the ink tile and "Done", and the next one to read leads (its threads and lights at rest).
  const docs: ReadonlyArray<Readonly<{ kind: Kind; label: string; icon: "doc" | "shield" }>> = [
    ...(required.includes("TERMS") ? [{ kind: "TERMS" as const, label: t(catalog, "newDebate.legalGate.readTerms"), icon: "doc" as const }] : []),
    ...(required.includes("PRIVACY") ? [{ kind: "PRIVACY" as const, label: t(catalog, "newDebate.legalGate.readPrivacy"), icon: "shield" as const }] : [])
  ];
  const next = docs.find((doc) => !read.has(doc.kind))?.kind ?? null;
  const acceptOff = !allRead || busy;
  return (
    <div className="main slim" data-no-quota="" data-screen="legal-gate">
      <div role="region" aria-labelledby="legal-gate-title">
        <div className="pageHead">
          <h1 className="h-page" id="legal-gate-title" ref={title} tabIndex={-1}>{t(catalog, "newDebate.legalGate.title")}</h1>
          <p className="lead">{t(catalog, "newDebate.legalGate.body")}</p>
        </div>
        <div className="stack g32">
          {error === null ? null : (
            <div className="stack g12">
              <div className="note bad" role="alert">
                <I.warn />
                <div><p>{error === "stale" ? t(catalog, "newDebate.legalGate.stale")
                  : error === "signOutFailed" ? t(catalog, "newDebate.legalGate.signOutFailed")
                    : t(catalog, "newDebate.legalGate.failed")}</p></div>
              </div>
              {error === "stale" ? (
                <button className="btn out sm" type="button" ref={reload} onClick={reloadPage}>
                  {t(catalog, "newDebate.legalGate.reload")}
                </button>
              ) : null}
            </div>
          )}
          <ul className="gt-docs">
            {docs.map((doc) => {
              const done = read.has(doc.kind);
              const leads = doc.kind === next;
              return (
                <li key={doc.kind} className={leads ? "card tight gt-doc lit lead" : "card tight gt-doc"} data-doc={doc.kind}>
                  <Tile icon={done ? "tick" : doc.icon} kind={done ? "done" : "ask"} />
                  {/* The whole card opens the document: its one button is stretched over it (.cardLink); "Done" follows it. */}
                  <button type="button" className="cardLink grow" onClick={() => setOpen(doc.kind)}><span className="b">{doc.label}</span></button>
                  {done ? <span className="tag">{t(catalog, "newDebate.legalGate.done")}</span> : null}
                  <CardGo />
                </li>
              );
            })}
          </ul>
          <button className={acceptOff ? "btn off" : "btn"} type="button" disabled={acceptOff} onClick={() => void acceptAll()}>
            {busy ? t(catalog, "newDebate.legalGate.accepting") : t(catalog, "newDebate.legalGate.accept")}
          </button>
          <p className="gt-exits">
            <Link className="link" href="/settings">{t(catalog, "newDebate.legalGate.manageAccount")}</Link>
            <button type="button" className="link" disabled={busy} onClick={() => void signOut()}>
              {t(chrome, "chrome.logout")}
            </button>
          </p>
        </div>
      </div>
      {open === "TERMS" ? (
        <TermsOfServiceModal open mode="consent" onClose={() => setOpen(null)} onAcknowledge={acknowledge("TERMS")} />
      ) : null}
      {open === "PRIVACY" ? (
        <PrivacyPolicyModal open mode="consent" onClose={() => setOpen(null)} onAcknowledge={acknowledge("PRIVACY")} />
      ) : null}
    </div>
  );
}
