import { cookies } from 'next/headers';
import { SecuritySettingsPageClient } from '@/components/SecuritySettings';
import { MfaRecoveryCatalogProvider } from '@/components/MfaRecoveryCatalog';
import { isLocale, LOCALE_COOKIE } from '@/lib/i18n/locales';
import { loadNamespace } from '@/lib/i18n/server';
import { readSecurityFirstScreen } from '@/lib/accountFirstScreen';
import { settingsCardLinkShown, settingsNavLabels } from '@/lib/settingsNav';
import { deleteEndingsOf } from '@/lib/v4/deleteEndings';
export default async function SecurityPage() {
    const requested = (await cookies()).get(LOCALE_COOKIE)?.value;
    const locale = isLocale(requested) ? requested : 'en';
    // The list at the side names the account's other pages, and offers "Update your card" only for a plan whose card can change.
    // With the session cookie the server also answers the sign-in gate's checks and reads what the page's sections show (the
    // sign-in methods, the recovery address, the phone), so the page is the first thing drawn and its rows do not arrive late.
    const [catalog, settingsCatalog, publicCatalog, newDebateCatalog, mfaRecoveryCatalog, v4Catalog, labels, card, first] = await Promise.all([loadNamespace(locale, 'auth'), loadNamespace(locale, 'settings'), loadNamespace(locale, 'public'), loadNamespace(locale, 'newDebate'), loadNamespace(locale, 'mfa-recovery'), loadNamespace(locale, 'v4'), settingsNavLabels(locale), settingsCardLinkShown(), readSecurityFirstScreen()]);
    // A Delete resumed after a sign-in provider's check ends with the debate page's own sentences; only those lines of the debate page's
    // catalogue go to the browser.
    const deleteEndings = deleteEndingsOf(v4Catalog);
    // The backup-email card reads the mfa-recovery catalogue (owner, 2026-10-09: all 35 locales).
    return <MfaRecoveryCatalogProvider catalog={mfaRecoveryCatalog}><SecuritySettingsPageClient catalog={settingsCatalog} authCatalog={catalog} publicCatalog={publicCatalog} deleteEndings={deleteEndings} newDebateCatalog={newDebateCatalog} locale={locale} nav={{ labels, card }} first={first}/></MfaRecoveryCatalogProvider>;
}
