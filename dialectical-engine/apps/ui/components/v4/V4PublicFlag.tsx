"use client";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { PublicFlagRequestSchema, type PublicFlagAnswer } from "@debateai/contract";
import { useModalSurface } from "@/components/consent/modalSemantics";
import { useHideOutside } from "@/components/dialogSurface";
import { contractClient, validateSession } from "@/lib/api";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { I, Tile } from "@/components/ui/kit";
import { usePublicSignedIn } from "@/components/v4/V4PublicSession";

/**
 * Decision 35: "Report a problem" on a public page (r2-14). Signed in: what is wrong and where, then one line back, never who else reported or why a
 * refusal was one. Signed out: sign-in, and the address, so people without an account can still reach us (Terms section 10). English under the V4
 * convention. public-f5: the form closes at once with a thank-you, and the check's answer replaces it later in the same quiet line by the link, so nobody
 * watches the check; a box left too short says so under it; focus goes into the form when it opens and back to the link when it closes. The session is the
 * page's one read (public-f13).
 * public-f4 (owner review, 3 Nov): the link sits in the page's top bar and at the foot of each question, where the form already knows which question is
 * meant (`where`). The redesign (18-public-help.js, 28 Nov): the form is the design's dialog over the page, its own good-faith sentence on the orange
 * tint; the thank-you and the check's answer stay in the quiet line by the link (public-f5).
 * ACCESS-12 (the wave-2 checks, 4 Nov): the form is a real dialog, through the site's one dialog helper (components/dialogSurface.ts: the shared modal
 * semantics): named "Report a problem", focus goes into it and Tab and Shift+Tab stay inside it, the page behind is hidden from screen readers and covered,
 * so a tap or click beside it closes it (on a phone the sheet's page cannot be reached), and Escape, Cancel or that tap give focus back to the link.
 * THE DSA NOTICES (6 Nov, D5): a report is a notice (Art 16), so the form asks for the reporter's good-faith statement (Art 16(2)(d)) as a required box,
 * and the line a refusal ends on is true whatever stopped it: no person has read it, and here are the routes. The server says which of three it was, never why.
 */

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
export function V4PublicFlag({ publicRef, catalog, where: whereShown, placement = "top", send = (ref, body) => contractClient.flagPublicDebate(ref, body),
  readSession = validateSession }: Readonly<{
  publicRef: string; catalog: MessageCatalog;
  /** At the foot of a question: that question, already written in "Where is the problem?" (the person can still change it). */
  where?: string;
  /** "top": in the page's head, beside "Copy link"; "foot": at the foot of a question. */
  placement?: "top" | "foot";
  send?: (publicRef: string, body: Readonly<{ where: string; claim: string; good_faith: true }>) => Promise<PublicFlagAnswer>;
  readSession?: () => Promise<unknown>;
}>) {
  const ids = useId();
  const signedIn = usePublicSignedIn(readSession);
  const [open, setOpen] = useState(false);
  const [where, setWhere] = useState(() => (whereShown ?? "").slice(0, 300));
  const [claim, setClaim] = useState("");
  const [goodFaith, setGoodFaith] = useState(false);
  const [tooShort, setTooShort] = useState<Readonly<{ where: boolean; claim: boolean; goodFaith: boolean }>>({ where: false, claim: false, goodFaith: false });
  const [sending, setSending] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const whereField = useRef<HTMLInputElement>(null);
  const claimField = useRef<HTMLTextAreaElement>(null);
  const goodFaithField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open && signedIn === true) whereField.current?.focus();
  }, [open, signedIn]);
  function close() {
    setOpen(false);
    setTooShort({ where: false, claim: false, goodFaith: false });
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
    setLine(t(catalog, "v4.public.flag.thanks"));
    close();
    setSending(true);
    try {
      const answer = await send(publicRef, body.data);
      setLine(t(catalog, `v4.public.flag.${answer.state}`));
      setWhere((whereShown ?? "").slice(0, 300));
      setClaim("");
      setGoodFaith(false);
    } catch {
      // The words stay in the form, so trying again needs no retyping.
      setLine(t(catalog, "v4.public.flag.failed"));
    } finally {
      setSending(false);
    }
  }
  const signIn = `/login?next=${encodeURIComponent(`/public/debate/${encodeURIComponent(publicRef)}`)}`;
  const whereHint = `${ids}-where-more`;
  const claimHint = `${ids}-claim-more`;
  const goodFaithHint = `${ids}-good-faith-more`;
  const more = (id: string, key: string) => (
    <p id={id} className="err" data-public-flag-more><I.warn /><span>{t(catalog, key)}</span></p>
  );
  // In the page's head the link is the quiet button beside "Copy link"; at the foot of a question it is one underlined line. Its quiet line follows it.
  const Place = placement === "top" ? "span" : "div";
  return (
    <Place className={placement === "top" ? "pd-flagAt" : "sm pd-flagAt pd-flagFoot"} data-public-flag data-placement={placement} onKeyDown={onKeyDown}>
      <button ref={toggle} className={placement === "top" ? "btn quiet sm" : "pd-plain link"} type="button" data-public-report aria-expanded={open}
        aria-controls={`${ids}-panel`} onClick={() => (open ? close() : setOpen(true))}>
        {t(catalog, "v4.public.report")}
      </button>
      <span className="sm t2 pd-flagLine" role="status" data-public-flag-line>{line ?? ""}</span>
      {!open ? null : (
        <FlagDialog id={`${ids}-panel`} label={t(catalog, "v4.public.report")} closeLabel={t(catalog, "v4.dig.close")} asks={signedIn === true}
          onClose={close} toggle={toggle} initialFocus={signedIn === true ? whereField : null}>
          {signedIn === false ? (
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
                  onChange={(event) => setWhere(event.target.value)}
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
              <div className="row g8">
                <button className="btn" type="submit" disabled={sending}>{t(catalog, "v4.public.flag.send")}</button>
                <button className="btn out" type="button" onClick={close}>{t(catalog, "v4.public.flag.cancel")}</button>
              </div>
            </form>
          )}
        </FlagDialog>
      )}
    </Place>
  );
}
