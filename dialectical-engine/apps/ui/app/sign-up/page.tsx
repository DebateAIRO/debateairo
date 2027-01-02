import { publicTurnstileConfig } from "@/lib/turnstile";
import { NONCE_REQUEST_HEADER } from "../../content-security-policy.mjs";
import { cookies, headers } from "next/headers";
import type { AuthProvidersResponse } from "@debateai/contract";
import { AuthShell } from "@/components/AuthShell";
import { SignUpFlow } from "@/components/SignUpFlow";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { lateIsNull } from "@/lib/lateIsNull";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { createServerContractClient, readTrustedClientIp } from "@/lib/serverApi";

/**
 * Paid plans G3b (sentence G1). The visitor's address is checked server-side through
 * GET /v1/geo/availability. A failed check shows the form: POST /v1/auth/register applies the same
 * gate (before the age box is read) and refuses with the same sentence.
 *
 * Where sign-up is open the answer also names the address's country (10 December 2026): the form's
 * Country starts with it picked, and the person changes it when they live elsewhere. A failed check
 * names none, so the form starts with no country, as before.
 */
async function signupFor(requestHeaders: Headers): Promise<Readonly<{ open: boolean; country: string | null }>> {
  try {
    const availability = await createServerContractClient(
      fetch, undefined, requestHeaders.get("user-agent") ?? undefined, readTrustedClientIp(requestHeaders)
    ).getGeoAvailability();
    return { open: availability.signup, country: availability.country ?? null };
  } catch {
    return { open: true, country: null };
  }
}

/**
 * The other ways in (Google), read here so the form's first page already holds their buttons, or has none (as on the
 * sign-in page). A failed read, or one
 * that takes longer than WAYS_IN_WAIT_MS, answers null, and the browser asks as it did before.
 */
const WAYS_IN_WAIT_MS = 600;

async function waysIn(requestHeaders: Headers): Promise<AuthProvidersResponse["providers"] | null> {
  try {
    const client = createServerContractClient(
      fetch, undefined, requestHeaders.get("user-agent") ?? undefined, readTrustedClientIp(requestHeaders)
    );
    return await lateIsNull(client.authProviders().then(({ providers }) => providers), WAYS_IN_WAIT_MS);
  } catch {
    return null;
  }
}

export default async function SignUpPage() {
  const requestHeaders = await headers();
  // Public config only. Task11 consumes this through the reusable managed widget.
  const turnstile = publicTurnstileConfig(process.env.TURNSTILE_SITE_KEY, requestHeaders.get(NONCE_REQUEST_HEADER) ?? undefined, process.env.NODE_ENV === "production");
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const catalog = await loadNamespace(locale, "auth");
  // Paid plans G3b: sign-up closed for this address says so instead of showing a form.
  // The ways in are asked together with it: the second read adds no wait of its own to the page.
  const [signup, providers] = await Promise.all([signupFor(requestHeaders), waysIn(requestHeaders)]);
  if (!signup.open) {
    return (
      <AuthShell
        eyebrow={t(catalog, "auth.signUp.eyebrow")}
        title={t(catalog, "auth.signUp.eyebrow")}
        say={t(catalog, "auth.signUp.title")}
        icon="user"
        description={t(catalog, "auth.signUp.countryUnavailable")}
        footer={null}
      >
        {/* Sign-in is closed at the same addresses (paid plans G3a), so no link leads on. */}
        {null}
      </AuthShell>
    );
  }
  return <SignUpFlow catalog={catalog} turnstile={turnstile} suggestedCountry={signup.country} providers={providers} />;
}
