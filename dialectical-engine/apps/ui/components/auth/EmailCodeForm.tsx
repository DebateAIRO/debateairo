"use client";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createCodeAttempt } from '@/lib/authCodeAttempt';
import { readSixDigitCode, sixDigitCodeToSend } from '@/lib/sixDigitCode';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { InlineFieldMessage, useFormAnnouncer } from './InlineFieldMessage';
import { useContinueFeedback, type ContinueFeedback } from './continueFeedback';

/** One emailed code as the site answered it: when it ends, and from when another may be asked for (null: no more). */
export type SentEmailCode = Readonly<{ expires_at: string; resend_after: string | null }>;

/**
 * The words that say how long until another code may be asked for, said once when the code arrives and kept beside the
 * disabled button; nothing ticks. The wait is a minute between codes, so it reads in whole minutes.
 */
export function resendWait(catalog: MessageCatalog, resendAfter: string, now = Date.now()): string {
    const minutes = Math.max(1, Math.ceil((Date.parse(resendAfter) - now) / 60_000));
    return minutes === 1 ? t(catalog, 'auth.emailCode.resendWaitMinute') : t(catalog, 'auth.emailCode.resendWait', { minutes: String(minutes) });
}

/**
 * The six-digit field for a code we emailed, its button, and "Send a new code". Shared by the sign-in page's second step
 * and "Confirm it is you": the field reads and checks the digits as the authenticator field does (spaces and dashes are
 * fine, six digits send at once), and each code is sent once until the field is changed. `sent` is the code on screen;
 * a new one (a new `sent`) empties the field. `clear` is bumped by the page after a refused code: the field empties and
 * takes focus again. While `sent.resend_after` is in the future "Send a new code" is switched off, with one line beside
 * it saying how long; when it is null the button is not drawn at all.
 * `feedback` is the page's Continue feedback (it fills the button while the page checks the code); without one the form
 * keeps its own, which only shakes. A refused code shakes the emptied field, and so does a malformed one sent with the button.
 */
export function EmailCodeForm({ catalog, id, sent, busy, clear, inputRef, submitLabel, submitClass = 'btn wide', feedback, onCode, onResend, before, after }: {
    catalog: MessageCatalog;
    /** The prefix of the field's ids. */
    id: string;
    sent: SentEmailCode;
    busy: boolean;
    clear: number;
    inputRef: RefObject<HTMLInputElement | null>;
    submitLabel: string;
    submitClass?: string;
    feedback?: ContinueFeedback;
    onCode: (digits: string) => void;
    onResend: () => void;
    /** Drawn before or after the submit button in its row (a Cancel). */
    before?: ReactNode;
    after?: ReactNode;
}) {
    const attempt = useRef(createCodeAttempt());
    const ownFeedback = useContinueFeedback();
    const shown = feedback ?? ownFeedback;
    const [code, setCode] = useState('');
    const [codeError, setCodeError] = useState<string | null>(null);
    const announcer = useFormAnnouncer();
    const [waiting, setWaiting] = useState(() => sent.resend_after !== null && Date.parse(sent.resend_after) > Date.now());
    // A new code: the field starts empty, and "Send a new code" waits its own time.
    useEffect(() => {
        setCode('');
        setCodeError(null);
        attempt.current.edited();
        const until = sent.resend_after === null ? NaN : Date.parse(sent.resend_after) - Date.now();
        setWaiting(until > 0);
        if (!(until > 0))
            return;
        const timer = setTimeout(() => setWaiting(false), until);
        return () => clearTimeout(timer);
    }, [sent]);
    useEffect(() => {
        if (!clear)
            return;
        setCode('');
        setCodeError(null);
        attempt.current.edited();
        shown.shake([`#${id}-code`]);
    }, [clear]);
    function send(digits: string) {
        // The same six digits are sent once; typing them again after a change sends them again.
        if (!attempt.current.claim('email', digits))
            return;
        onCode(digits);
    }
    const invalid = !!codeError;
    const waitId = `${id}-wait`;
    return <form className="stack g16 authForm authEmailCodeForm" noValidate method="post" onSubmit={e => {
            e.preventDefault();
            const digits = sixDigitCodeToSend(code);
            if (digits === null) {
                setCodeError(t(catalog, 'auth.login.codeFormat'));
                inputRef.current?.focus();
                announcer.announce(t(catalog, 'auth.login.codeFormat'));
                shown.shake();
                return;
            }
            send(digits);
        }} aria-busy={busy}>
 <div className={invalid ? 'field bad authField' : 'field authField'}>
 <label className="label" htmlFor={`${id}-code`}>{t(catalog, 'auth.emailCode.label')}</label>
 <input ref={inputRef} className="input code" id={`${id}-code`} name="email-code" value={code} autoComplete="one-time-code" inputMode="numeric" disabled={busy} aria-invalid={invalid} aria-describedby={[`${id}-help`, codeError ? `${id}-error` : ''].filter(Boolean).join(' ')} onChange={e => {
                // No maxLength: a browser would silently cut a pasted longer string to six digits.
                const typed = readSixDigitCode(e.target.value);
                const shown = typed.valid ? typed.digits : e.target.value;
                if (shown !== code)
                    attempt.current.edited();
                setCode(shown);
                setCodeError(typed.valid ? null : t(catalog, 'auth.login.codeFormat'));
                // Said once when the field turns invalid (a letter typed), not on every further key.
                if (!typed.valid && codeError === null)
                    announcer.announce(t(catalog, 'auth.login.codeFormat'));
                if (typed.complete)
                    send(typed.digits);
            }}/>
 <p className="help" id={`${id}-help`}>{t(catalog, 'auth.emailCode.help')}</p>
 <InlineFieldMessage id={`${id}-error`} message={codeError}/>
 </div>
 {before || after ? <div className={before ? 'row end g8' : 'row g12'}>{before}<button ref={shown.button} className={submitClass} type="submit" disabled={busy}>{submitLabel}</button>{after}</div>
 : <button ref={shown.button} className={submitClass} type="submit" disabled={busy}>{submitLabel}</button>}
 {sent.resend_after !== null ? <div className="stack g4 authEmailCodeResend">
 <button type="button" className="link sm au-txt" disabled={busy || waiting} aria-describedby={waiting ? waitId : undefined} onClick={() => { if (!waiting) onResend(); }}>{t(catalog, 'auth.emailCode.resend')}</button>
 {/* The line keeps its room when its words go (30-auth.css): the way back under it does not move up by itself at the end of the wait. */}
 <p className="sm t2 authEmailCodeWait" id={waitId}>{waiting ? resendWait(catalog, sent.resend_after) : null}</p>
 </div> : null}
 {announcer.region}
 </form>;
}
