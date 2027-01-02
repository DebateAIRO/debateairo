import { loadNamespace } from '@/lib/i18n/server';
import { cookies, headers } from 'next/headers';
import { SocialCompleteFlow } from '@/components/auth/SocialCompleteFlow';
import { LinkArrivalScript } from '@/components/auth/linkArrival';
import { publicTurnstileConfig } from '@/lib/turnstile';
import { isLocale, catalogLocale, LOCALE_COOKIE } from '@/lib/i18n/locales';
import { NONCE_REQUEST_HEADER } from '../../../content-security-policy.mjs';
import { createServerContractClient, readTrustedClientIp } from '@/lib/serverApi';
/* The country of the visitor's address, where sign-up is open there: the new-account form's Country starts with it
   picked (as on /sign-up). A failed check names none. */
async function addressCountry(h: Headers): Promise<string | null> {
    try {
        return (await createServerContractClient(fetch, undefined, h.get('user-agent') ?? undefined, readTrustedClientIp(h)).getGeoAvailability()).country ?? null;
    }
    catch {
        return null;
    }
}
export default async function SocialCompletePage() {
    const h = await headers();
    const requested = (await cookies()).get(LOCALE_COOKIE)?.value;
    const uiLocale = isLocale(requested) ? requested : 'en';
    const locale = catalogLocale(uiLocale);
    const turnstile = publicTurnstileConfig(process.env.TURNSTILE_SITE_KEY, h.get(NONCE_REQUEST_HEADER) ?? undefined, process.env.NODE_ENV === 'production');
    const catalog = await loadNamespace(uiLocale, 'auth');
    // Every step of this page comes from the address, a missing link included, so the shell waits alone for all of them.
    return <><LinkArrivalScript nonce={turnstile.nonce} always/><SocialCompleteFlow catalog={catalog} turnstile={turnstile} uiLocale={uiLocale} locale={locale} suggestedCountry={await addressCountry(h)}/></>;
}
