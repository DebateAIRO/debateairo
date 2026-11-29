"use client";
import { Fragment, useState, type JSX } from 'react';
import { I } from '@/components/ui/kit';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
/** A freshly generated set of recovery codes, owned by the mounted caller only. Saving is optional; no type-back or
 * storage. Since 2026-10-09 a used code is never refilled, so there is no single "replacement" code to show any more.
 *
 * Drawn as the design draws it (build/app/screens): on Security (`variant="settings"`, 40-settings `fresh`) the note,
 * the codes in two columns and Copy / Download rise once; on the sign-in pages (`variant="auth"`, 30-auth ProtectCodes)
 * the codes sit in a small panel with their groups spaced. Copy and Download answer the hand: the icon steps, and after
 * a press it becomes a tick (`aria-pressed`). */
export function EphemeralCodes({ codes, catalog, variant = 'auth' }: {
    codes: readonly string[];
    catalog: MessageCatalog;
    variant?: 'auth' | 'settings';
}) {
    const content = codes.join('\n');
    const [copied, setCopied] = useState(false);
    const [saved, setSaved] = useState(false);
    function download() {
        const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'recovery-codes.txt';
        link.click();
        URL.revokeObjectURL(url);
        setSaved(true);
    }
    function copy() {
        void Promise.resolve().then(() => navigator.clipboard.writeText(content)).then(() => setCopied(true), () => { /* Nothing was copied: the button stays as it was. */ });
    }
    const settings = variant === 'settings';
    const pre = settings ? 'st' : 'au';
    const act = (icon: JSX.Element, text: string, pressed: boolean, onClick: () => void, className: string) => <button type="button" className={`${className} ${pre}-act`} data-press="1" aria-pressed={pressed} onClick={onClick}>
        <span className={`${pre}-swap`} aria-hidden="true"><span>{icon}</span><span><I.tick /></span></span>{text}
    </button>;
    return <div className={settings ? 'stack g12 rise authCodes' : 'stack g12 authCodes'}>
        <div className="note tell"><I.info /><div><p className="t2">{t(catalog, "auth.codes.newNotice")}</p></div></div>
        <ol className={settings ? 'st-codes authRecoveryCode' : 'panel tight au-codes authRecoveryCode'} aria-label={t(catalog, "auth.codes.listLabel")}>
            {codes.map((code, index) => <li key={`${index}:${code}`}>{settings ? code : code.split('-').map((group, at) => <Fragment key={at}>{at > 0 ? <i>-</i> : null}<span>{group}</span></Fragment>)}</li>)}
        </ol>
        <div className={settings ? 'row g12' : 'row g8'}>
            {act(<I.copy />, t(catalog, "auth.codes.copy"), copied, copy, settings ? 'btn' : 'btn out')}
            {act(<I.download />, t(catalog, "auth.codes.download"), saved, download, 'btn out dn')}
        </div>
    </div>;
}
