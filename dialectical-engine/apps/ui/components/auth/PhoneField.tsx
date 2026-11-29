import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { InlineFieldMessage } from './InlineFieldMessage';
/**
 * `optional` (sign-up, owner ruling 2026-10-09): may be left empty, and the hint says what the number is for. Drawn as
 * the design's field (30-auth.js phone): the label, the input, the purpose and the format each as their own help line.
 */
export function PhoneField({ value, onChange, catalog, error, disabled = false, id = 'signup-phone', optional = false }: {
    value: string;
    onChange: (raw: string) => void;
    catalog: MessageCatalog;
    error?: string;
    disabled?: boolean;
    id?: string;
    optional?: boolean;
}) {
    return <div className={error ? 'field bad authField' : 'field authField'}><label className="label" htmlFor={id}>{t(catalog, optional ? "auth.phone.optionalLabel" : "auth.phone.label")}</label><input className="input" id={id} name="phone" type="tel" autoComplete="tel" inputMode="tel" value={value} onChange={e => onChange(e.target.value)} required={!optional} disabled={disabled} aria-invalid={!!error} aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}/><div id={`${id}-hint`} className="au-helps">{optional ? <p className="help">{t(catalog, "auth.phone.purpose")} </p> : null}<p className="help">{t(catalog, "auth.phone.hint")}</p></div><InlineFieldMessage id={`${id}-error`} message={error}/></div>;
}
