import type { ReactNode } from "react";
import { cookies, headers } from "next/headers";
import { AuthCatalogProvider } from "@/components/AuthShell";
import { LinkArrivalScript } from "@/components/auth/linkArrival";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { NONCE_REQUEST_HEADER } from "../../content-security-policy.mjs";

/* Serves the reader's `auth` catalogue with the render of the client-only MFA
   enrolment page (and of /verify-email, which re-exports this layout), the way
   the root layout serves chrome and consent: no client chunk, no English first
   paint (FIX-DEBATE-CATALOGS follow-up 4, review F5). */
export default async function EnrollMfaLayout({ children }: { children: ReactNode }) {
  const requestedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const catalog = await loadNamespace(locale, "auth");
  // The step comes from the emailed link in the address, which only the browser sees, a missing link included.
  const nonce = (await headers()).get(NONCE_REQUEST_HEADER) ?? undefined;
  return <AuthCatalogProvider catalog={catalog}><LinkArrivalScript nonce={nonce} always />{children}</AuthCatalogProvider>;
}
