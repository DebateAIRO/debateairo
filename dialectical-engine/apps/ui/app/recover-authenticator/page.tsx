import { cookies, headers } from "next/headers";
import { MfaRecoveryFlow } from "@/components/MfaRecoveryFlow";
import { LinkArrivalScript } from "@/components/auth/linkArrival";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { publicTurnstileConfig } from "@/lib/turnstile";
import { NONCE_REQUEST_HEADER } from "../../content-security-policy.mjs";
export default async function RecoverAuthenticatorPage() {
  const requested = (await cookies()).get(LOCALE_COOKIE)?.value; const locale = isLocale(requested) ? requested : "en";
  // The bot check's two sentences come from the password-reset texts, which the reset page shares the same way.
  const [catalog, resetCatalog] = await Promise.all([loadNamespace(locale, "mfa-recovery"), loadNamespace(locale, "password-reset")]);
  // Public config only: the bot check on the request step, read per request with this page's script nonce.
  const turnstile = publicTurnstileConfig(process.env.TURNSTILE_SITE_KEY, (await headers()).get(NONCE_REQUEST_HEADER) ?? undefined, process.env.NODE_ENV === "production");
  return <><LinkArrivalScript nonce={turnstile.nonce} held="__Host-debateai-mfa-recovery-csrf" /><MfaRecoveryFlow locale={locale} catalog={catalog} resetCatalog={resetCatalog} turnstile={turnstile} /></>;
}
