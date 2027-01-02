import { cookies, headers } from "next/headers";
import { PasswordResetFlow } from "@/components/PasswordResetFlow";
import { LinkArrivalScript } from "@/components/auth/linkArrival";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { publicTurnstileConfig } from "@/lib/turnstile";
import { NONCE_REQUEST_HEADER } from "../../content-security-policy.mjs";

export default async function ResetPasswordPage() {
  const requested = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requested) ? requested : "en";
  // Every language has its own password-reset texts; the sign-in method names come from the mfa-recovery texts.
  const [catalog, mfaCatalog] = await Promise.all([loadNamespace(locale, "password-reset"), loadNamespace(locale, "mfa-recovery")]);
  // Public config only: the bot check on the request step, read per request with this page's script nonce.
  const turnstile = publicTurnstileConfig(process.env.TURNSTILE_SITE_KEY, (await headers()).get(NONCE_REQUEST_HEADER) ?? undefined, process.env.NODE_ENV === "production");
  return <><LinkArrivalScript nonce={turnstile.nonce} held="__Host-debateai-password-reset-csrf" /><PasswordResetFlow locale={locale} catalog={catalog} mfaCatalog={mfaCatalog} turnstile={turnstile} /></>;
}
