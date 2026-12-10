import { cookies } from 'next/headers';
import { SecuritySettingsPageClient } from '@/components/SecuritySettings';
import { MfaRecoveryCatalogProvider } from '@/components/MfaRecoveryCatalog';
import { isLocale, LOCALE_COOKIE } from '@/lib/i18n/locales';
import { loadNamespace } from '@/lib/i18n/server';
import { settingsCardLinkShown, settingsNavLabels } from '@/lib/settingsNav';
export default async function SecurityPage() {
    const requested = (await cookies()).get(LOCALE_COOKIE)?.value;
    const locale = isLocale(requested) ? requested : 'en';
    // The list at the side names the account's other pages, and offers "Update your card" only for a plan whose card can change.
    const [catalog, settingsCatalog, publicCatalog, newDebateCatalog, mfaRecoveryCatalog, v4Catalog, labels, card] = await Promise.all([loadNamespace(locale, 'auth'), loadNamespace(locale, 'settings'), loadNamespace(locale, 'public'), loadNamespace(locale, 'newDebate'), loadNamespace(locale, 'mfa-recovery'), loadNamespace(locale, 'v4'), settingsNavLabels(locale), settingsCardLinkShown()]);
    // A Delete resumed after a sign-in provider's check that the server refuses for a dig, or could not check, ends with the debate
    // page's own sentence; only those two lines of the debate page's catalogue go to the browser.
    // (The key is written here, not imported: a value exported by a client component's file does not reach a server page.)
    const digRefused = v4Catalog['v4.deletePrivate.notOffered'];
    const notChecked = v4Catalog['v4.deletePrivate.readFailed'];
    const deleteCatalog = digRefused === undefined || notChecked === undefined ? undefined
        : { 'v4.deletePrivate.notOffered': digRefused, 'v4.deletePrivate.readFailed': notChecked };
    // The backup-email card reads the mfa-recovery catalogue (owner, 2026-10-09: all 35 locales).
    return <MfaRecoveryCatalogProvider catalog={mfaRecoveryCatalog}><SecuritySettingsPageClient catalog={settingsCatalog} authCatalog={catalog} publicCatalog={publicCatalog} deleteCatalog={deleteCatalog} newDebateCatalog={newDebateCatalog} locale={locale} nav={{ labels, card }}/></MfaRecoveryCatalogProvider>;
}
