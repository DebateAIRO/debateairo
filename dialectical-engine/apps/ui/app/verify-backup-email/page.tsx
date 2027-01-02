import { cookies, headers } from "next/headers";
import { LinkArrivalScript } from "@/components/auth/linkArrival";
import { BackupEmailConfirmation } from "@/components/BackupEmailVerification";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { NONCE_REQUEST_HEADER } from "../../content-security-policy.mjs";
export default async function VerifyBackupEmailPage() { const requested = (await cookies()).get(LOCALE_COOKIE)?.value; const locale = isLocale(requested) ? requested : "en"; const catalog = await loadNamespace(locale, "mfa-recovery"); return <><LinkArrivalScript nonce={(await headers()).get(NONCE_REQUEST_HEADER) ?? undefined} /><BackupEmailConfirmation locale={locale} catalog={catalog} /></>; }
