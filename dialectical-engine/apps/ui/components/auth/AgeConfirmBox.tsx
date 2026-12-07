"use client";
import type { JSX, RefObject } from 'react';
import { I } from '@/components/ui/kit';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { InlineFieldMessage } from './InlineFieldMessage';

/**
 * The required "I am 18 or over." box: sign-up, the Google and Apple sign-up step, the step that finishes an
 * account's missing answers, and the one-time age check of an older account all ask the age with it, and no date
 * of birth is asked. It always starts empty and is never ticked for the person. Drawn as the other consent rows:
 * the drawn box and a real <label for>, so a click on the box or on its sentence ticks it. The real checkbox
 * stays, visually hidden, named by its one label; a click on the drawn box clicks it.
 */
export function AgeConfirmBox({ idPrefix, catalog, checked, onChange, disabled, error, inputRef }: Readonly<{
    idPrefix: 'signup' | 'social' | 'onboarding' | 'age-check';
    catalog: MessageCatalog;
    checked: boolean;
    onChange: (checked: boolean) => void;
    disabled: boolean;
    error: string | null;
    inputRef?: RefObject<HTMLInputElement | null>;
}>): JSX.Element {
    const inputId = `${idPrefix}-age-confirmed`;
    const textId = `${inputId}-text`;
    const errorId = `${inputId}-error`;
    return <div className={checked ? 'chk au-con on consentRow' : 'chk au-con consentRow'}>
 <input className="sr consentBox" type="checkbox" name="age-confirmed" id={inputId} ref={inputRef} checked={checked} required disabled={disabled} aria-labelledby={textId} aria-invalid={error !== null} aria-describedby={error === null ? undefined : errorId} onChange={event => onChange(event.currentTarget.checked)}/>
 <span className="chkBox" aria-hidden="true" onClick={() => document.getElementById(inputId)?.click()}><I.tick /></span>
 <div className="stack g4">
 <label className="consentText" id={textId} htmlFor={inputId}>{t(catalog, 'auth.age.confirm')}</label>
 <InlineFieldMessage id={errorId} message={error}/>
 </div>
 </div>;
}
