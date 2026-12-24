"use client";
import type { ReactNode, RefObject } from 'react';
import { I } from '@/components/ui/kit';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { AuthAlert, Choice } from './AuthParts';
import { EmailCodeForm } from './EmailCodeForm';
import { InlineFieldMessage } from './InlineFieldMessage';
import type { PasskeyStep, PasswordStep, SecondStep, SignInRun } from './signInSteps';

/*
 * What the steps of signing in look like, without the screen around them: no title, no frame, and no alert for a refusal
 * (run.refusal, which each screen words and places itself). The sign-in page puts them inside AuthShell. Each part takes
 * the step it draws from signInSteps.ts.
 */

/**
 * "Log in with a passkey". `lead` draws it as the way we recommend, with the line about a passkey kept on a phone: after
 * email and password the browser offers only this account's passkeys, and one on a phone is reached through its phone option.
 */
export function PasskeyChoice({ run, step, catalog, lead = false }: { run: SignInRun; step: PasskeyStep; catalog: MessageCatalog; lead?: boolean }) {
    return <div className="au-pick">{lead
        ? <Choice icon="key" main text={t(catalog, "auth.passkey.signIn")} say={t(catalog, "auth.passkey.phoneHint")} sayId="login-passkey-phone" describedBy="login-passkey-phone" disabled={run.busy} onClick={() => void step.press()}/>
        : <Choice icon="key" text={t(catalog, "auth.passkey.signIn")} disabled={run.busy} onClick={() => void step.press()}/>}</div>;
}

/**
 * Email and password, the bot check when the page has one, and Continue. `address` stands in place of the email box on a
 * screen that already knows the address: it holds a field named `email`, which is what the step sends.
 */
export function PasswordForm({ run, step, catalog, address }: { run: SignInRun; step: PasswordStep; catalog: MessageCatalog; address?: ReactNode }) {
    const { busy, feedback } = run;
    const { email, password, emailError, passwordError } = step;
    return <form className="stack g16 authForm" noValidate method="post" action="/login" onSubmit={step.submit} aria-busy={busy}>
 {address ?? <div className={emailError ? "field bad authField" : "field authField"}><label className="label" htmlFor="login-email">{t(catalog, "auth.email")}</label><input className="input" id="login-email" name="email" type="email" autoComplete="username webauthn" autoFocus placeholder={t(catalog, "auth.emailPlaceholder")} value={email} onChange={e => step.typeEmail(e.target.value)} required aria-invalid={!!emailError} aria-describedby={emailError ? 'login-email-error' : undefined} disabled={busy}/><InlineFieldMessage id="login-email-error" message={emailError}/></div>}
 <div className={passwordError ? "field bad authField" : "field authField"}><label className="label" htmlFor="login-password">{t(catalog, "auth.password")}</label><input className="input" id="login-password" name="password" type="password" autoComplete="current-password" value={password} onChange={e => step.typePassword(e.target.value)} required aria-invalid={!!passwordError} aria-describedby={passwordError ? 'login-password-error' : undefined} disabled={busy}/><InlineFieldMessage id="login-password-error" message={passwordError}/></div>
 {step.botCheckWidget}
 <button ref={feedback.button} type="submit" className="btn wide authPrimary" disabled={busy}>{busy ? t(catalog, "auth.login.checking") : t(catalog, "auth.continue")}</button>
 {step.announcement}
 </form>;
}

/** The tick that keeps this browser for 30 days, with why not to on a shared computer; above the code it applies to. */
export function KeepDeviceChoice({ run, step, catalog, id }: { run: SignInRun; step: SecondStep; catalog: MessageCatalog; id: string }) {
    const { rememberDevice, setRememberDevice } = step;
    return <div className="stack g4">
 <label className={rememberDevice ? "chk on" : "chk"}>
 <input className="sr" type="checkbox" id={id} name="remember_device" checked={rememberDevice} disabled={run.busy} aria-describedby={`${id}-hint`} onChange={e => setRememberDevice(e.target.checked)}/>
 <span className="chkBox" aria-hidden="true"><I.tick/></span>
 <span>{t(catalog, "auth.login.rememberDevice")}</span>
 </label>
 <p className="sm t2" id={`${id}-hint`}>{t(catalog, "auth.login.rememberDeviceHint")}</p>
 </div>;
}

/** The authenticator app's code, or a recovery code, whichever `step.method` says; nothing when the site offers neither. */
export function CodeForm({ run, step, catalog }: { run: SignInRun; step: SecondStep; catalog: MessageCatalog }) {
    const { busy, feedback, codeField } = run;
    const { offered, method, code, codeError } = step;
    if (!offered.includes('totp') && !offered.includes('recovery_code'))
        return null;
    const codeInvalid = !!codeError;
    return <form className="stack g16 authForm authMfaForm" noValidate method="post" action="/login" onSubmit={e => {
            e.preventDefault();
            step.submitTypedCode();
        }} aria-busy={busy}>
 {method === 'totp' ? <KeepDeviceChoice run={run} step={step} catalog={catalog} id="login-remember"/> : null}
 <div className={codeInvalid ? "field bad authField" : "field authField"}>
 <label className="label" htmlFor="login-code">{method === 'totp' ? t(catalog, "auth.login.authenticationCodeLabel") : t(catalog, "auth.login.recoveryCodeLabel")}</label>
 {/* No maxLength for the six digits: a browser would silently cut a pasted 8-digit string to 6. */}
 <input ref={codeField} className={method === 'totp' ? 'input code' : 'input authRecoveryInput'} aria-invalid={codeInvalid} aria-describedby={[method === 'totp' ? 'login-code-help' : '', codeError ? 'login-code-error' : ''].filter(Boolean).join(' ') || undefined} id="login-code" name="code" value={code} autoComplete="one-time-code" inputMode={method === 'totp' ? 'numeric' : 'text'} maxLength={method === 'totp' ? undefined : 128} disabled={busy} autoFocus onChange={e => step.typeCode(e.target.value)}/>
 <p className="help" id="login-code-help" hidden={method !== 'totp'}>{t(catalog, "auth.login.authenticatorInstruction")}</p>
 <InlineFieldMessage id="login-code-error" message={codeError}/>
 </div>
 <button ref={feedback.button} className="btn wide" type="submit" disabled={busy}>{t(catalog, "auth.continue")}</button>
 {step.codeAnnouncement}
 </form>;
}

/** The links that change the code asked for, when the account has both; `children` is the screen's own way back. */
export function OtherCodes({ run, step, catalog, children }: { run: SignInRun; step: SecondStep; catalog: MessageCatalog; children?: ReactNode }) {
    const { offered, method } = step;
    return <div className="row between authMfaAlternatives">
 {offered.includes('recovery_code') && method !== 'recovery_code' ? <button type="button" className="link sm au-txt" disabled={run.completing} onClick={() => step.switchMethod('recovery_code')}>{t(catalog, "auth.login.useRecoveryCode")}</button> : null}
 {offered.includes('totp') && method !== 'totp' ? <button type="button" className="link sm au-txt" disabled={run.completing} onClick={() => step.switchMethod('totp')}>{t(catalog, "auth.login.useAuthenticatorCode")}</button> : null}
 {children}
 </div>;
}

/** "Email me a code": the last of the ways after a password, drawn quieter than the passkey, for a device without one. */
export function EmailCodeChoice({ run, step, catalog }: { run: SignInRun; step: SecondStep; catalog: MessageCatalog }) {
    return step.emailCodeOffered
        ? <div className="au-pick authEmailChoice"><Choice icon="mail" text={t(catalog, "auth.emailCode.choice")} say={t(catalog, "auth.emailCode.choiceHint")} sayId="login-email-code-hint" describedBy="login-email-code-hint" disabled={run.busy} onClick={step.openEmailCode}/></div>
        : null;
}

/** The emailed code's step, on screen while `step.emailOpen`: the tick, the six digits, "Send a new code", and Back to the other ways. */
export function EmailedCode({ run, step, catalog }: { run: SignInRun; step: SecondStep; catalog: MessageCatalog }) {
    if (!step.emailStep)
        return null;
    return <>
 <KeepDeviceChoice run={run} step={step} catalog={catalog} id="login-remember-email"/>
 <EmailCodeForm catalog={catalog} id="login-email" sent={step.emailStep} busy={run.busy} clear={step.clearEmailCode} inputRef={run.codeField} submitLabel={t(catalog, "auth.continue")} submitClass="btn wide authPrimary" feedback={run.feedback} onCode={value => void step.submitEmailCode(value)} onResend={() => void step.sendEmailCode()}/>
 <div className="row between authMfaAlternatives">
 <button type="button" className="link sm au-txt authBackButton" disabled={run.busy} onClick={step.closeEmailCode}>{t(catalog, "auth.emailCode.back")}</button>
 </div>
 </>;
}

/** The sign-in is over (`step.signInEnded`): the code's 10 minutes passed, or the site refused it. Only starting again helps. */
export function SignInEnded({ step, catalog, button }: { step: SecondStep; catalog: MessageCatalog; button?: RefObject<HTMLButtonElement | null> }) {
    return <>
 <AuthAlert>{t(catalog, "auth.emailCode.ended")}</AuthAlert>
 <button type="button" className="btn wide authPrimary" ref={button} onClick={step.startAgain}>{t(catalog, "auth.emailCode.startAgain")}</button>
 </>;
}
