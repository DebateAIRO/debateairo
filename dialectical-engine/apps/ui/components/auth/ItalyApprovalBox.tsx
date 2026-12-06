"use client";
import type { JSX, RefObject } from 'react';
import { ITALY_APPROVAL_CLAUSES } from '@debateai/kernel';
import { I } from '@/components/ui/kit';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import type { LegalSection } from '@/lib/legalDocument';
import { InlineFieldMessage } from './InlineFieldMessage';

/** The Terms headings the box needs: the page's summary of the Terms carries them, so no text is fetched for the box. */
export type TermsHeadings = Readonly<{ sections: readonly Pick<LegalSection, 'no' | 'title'>[] }>;

/** No headings yet: a language whose Terms the page was not served is still being fetched. */
export const NO_SECTIONS: TermsHeadings = Object.freeze({ sections: Object.freeze([]) });

/** The clauses the box approves, in order, each titled by its own Terms heading in the document the form shows. */
export function italyClauseItems(document: TermsHeadings): ReadonlyArray<Readonly<{ number: number; title: string }>> {
    return ITALY_APPROVAL_CLAUSES.map(number => ({
        number,
        title: document.sections.find(section => section.no === String(number).padStart(2, '0'))?.title ?? ''
    }));
}

/* Stands in for the number while the clause template is interpolated, so the template can be cut at the number:
   the number gets its own bold column, and whatever the template puts after it (in English a space, then the
   title) goes into the title column. That space opens a line, where CSS drops it, and it still separates the
   number from the title in the box's accessible name. */
const NUMBER_MARK = '\u0000';

function clauseCells(catalog: MessageCatalog, number: number, title: string): Readonly<{ number: string; title: string }> {
    const [before = '', ...after] = t(catalog, 'auth.signUp.italyApprovalClause', { number: NUMBER_MARK, title }).split(NUMBER_MARK);
    return { number: `${before}${number}`, title: after.join(String(number)) };
}

/**
 * The Italy approval box (mission italy-clause-approval S01; V's DONE.md 2026-10-24): the third row of the sign-up
 * consent group, under Terms. Unlike the Privacy and Terms rows, its text is a real <label for>, it holds no
 * document button and opens nothing, so a click on the box or on its label ticks it. The clause list is spans,
 * because a <label> holds phrasing content only; a visually hidden separator between clauses lets a screen reader
 * pause between them. Drawn as the design's row (30-auth.js italy): the drawn box, the sentence, and the five clauses
 * in two columns, number and title. The real checkbox stays, visually hidden, named by its one label; a click on the drawn box clicks it.
 */
export function ItalyApprovalBox({ idPrefix, catalog, terms, checked, onChange, disabled, error, inputRef }: Readonly<{
    idPrefix: 'signup' | 'social';
    catalog: MessageCatalog;
    terms: TermsHeadings;
    checked: boolean;
    onChange: (checked: boolean) => void;
    disabled: boolean;
    error: string | null;
    inputRef?: RefObject<HTMLInputElement | null>;
}>): JSX.Element {
    const inputId = `${idPrefix}-italy-approval`;
    const textId = `${inputId}-text`;
    const errorId = `${inputId}-error`;
    const separator = t(catalog, 'auth.signUp.italyApprovalClauseSeparator');
    const items = italyClauseItems(terms);
    return <div className={checked ? 'chk au-con on consentRow' : 'chk au-con consentRow'}>
 <input className="sr consentBox" type="checkbox" name="italy-approval" id={inputId} ref={inputRef} checked={checked} disabled={disabled} aria-labelledby={textId} aria-invalid={error !== null} aria-describedby={error === null ? undefined : errorId} onChange={event => onChange(event.currentTarget.checked)}/>
 <span className="chkBox" aria-hidden="true" onClick={() => document.getElementById(inputId)?.click()}><I.tick /></span>
 <div className="stack g8">
 <label className="stack g8 consentText" id={textId} htmlFor={inputId}><span>{t(catalog, 'auth.signUp.italyApproval')} </span><span className="au-clauses consentClauseList">{items.map((item, index) => {
            const cells = clauseCells(catalog, item.number, item.title);
            return <span className="consentClause" data-clause={item.number} key={item.number}><span className="b num consentClauseNumber">{cells.number}</span><span className="consentClauseTitle">{cells.title}{index < items.length - 1 ? <span className="srOnly">{separator}</span> : null}</span></span>;
        })}</span></label>
 <InlineFieldMessage id={errorId} message={error}/>
 </div>
 </div>;
}
