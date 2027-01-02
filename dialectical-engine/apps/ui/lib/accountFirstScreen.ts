import { randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import {
  ContractHttpError,
  type AccountEmail,
  type AccountPhoneProfile,
  type AuthMethodsResponse,
  type AuthProvidersResponse,
  type ContractClient,
  type ImproveSetting,
  type MfaRecoveryPendingResponse,
  type ModerationStatement,
  type RecoveryEmailSettings,
  type SocialLinksResponse
} from "@debateai/contract";
import type { ServerSessionChecks } from "@/components/AuthGate";
import { readBillingUsage, type BillingUsage } from "@/lib/billing/usage";
import { createServerContractClient, readSessionCookie, readTrustedClientIp, settled } from "@/lib/serverApi";

/*
 * The first screen of the account pages (/settings, /settings/security, /settings/notices), read on the server with the session cookie,
 * as the debate page reads its own (app/debates/[id]/page.tsx): the sign-in gate's checks, and the facts the parts at
 * the top of the page show. With them the page the server sends is the page itself. Without them it was one "One
 * moment…" line, then the page, then each part filling in when its own read answered and pushing what was under it.
 *
 * Nothing here can fail the page. No session cookie, a session the server does not confirm, or the age check owed: null,
 * and the gate checks in the browser as before. A fact whose read fails or is late is left out (undefined), and its part
 * reads it in the browser as before.
 */

/**
 * How long the page waits for the facts (ms). The gate's checks are waited for in full, as on the debate page; a fact
 * that takes longer than this is left to the browser, so a slow read never holds the whole page back for long.
 */
const FACTS_WAIT_MS = 600;

type Subscription = Awaited<ReturnType<ContractClient["getBillingSubscription"]>>["subscription"];
type Invoices = Awaited<ReturnType<ContractClient["getBillingInvoices"]>>["invoices"];

/**
 * The Subscription card's first read: no billing here (the read answered 404), or the plan and its invoices. `invoices`
 * is null when only their read failed; the card then asks for them itself.
 */
export type BillingSeed =
  | Readonly<{ billing: false }>
  | Readonly<{ billing: true; subscription: Subscription; invoices: Invoices | null }>;

export type SettingsFirstScreen = Readonly<{
  checks: ServerSessionChecks;
  /** Names this visit's reads (lib/firstScreenSeed.ts). */
  stamp: string;
  billing: BillingSeed | undefined;
  /** null: read, and there is no usage to show (billing off). */
  usage: BillingUsage | null | undefined;
  improve: ImproveSetting | undefined;
  email: AccountEmail | undefined;
}>;

export type SecurityFirstScreen = Readonly<{
  checks: ServerSessionChecks;
  stamp: string;
  methods: AuthMethodsResponse | undefined;
  providers: AuthProvidersResponse | undefined;
  links: SocialLinksResponse | undefined;
  recovery: RecoveryEmailSettings | undefined;
  pendingRecovery: MfaRecoveryPendingResponse | undefined;
  phone: AccountPhoneProfile | undefined;
}>;

export type NoticesFirstScreen = Readonly<{
  checks: ServerSessionChecks;
  stamp: string;
  statements: readonly ModerationStatement[] | undefined;
}>;

/** The API as this visitor, or null when the request carries no session (or the API's address is not set). */
async function visitorClient(): Promise<ContractClient | null> {
  const token = readSessionCookie(await cookies());
  if (token === null) return null;
  const headerStore = await headers();
  try {
    return createServerContractClient(fetch, token, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore));
  } catch {
    return null;
  }
}

/**
 * The sign-in gate's checks for a page that does not put the accept screen in front (`legalGate={false}`): the session
 * and the one-time age check, side by side. The legal status is not read, because these pages never wait on it; so
 * `legalClear` is false, which only means "not read here". Null when the server cannot confirm both.
 */
async function readAccountChecks(client: Pick<ContractClient, "readSession" | "readAgeConfirmation">): Promise<ServerSessionChecks | null> {
  const [session, age] = await Promise.all([settled(() => client.readSession()), settled(() => client.readAgeConfirmation())]);
  if (!session.ok || !age.ok || age.value.status === "required") return null;
  return Object.freeze({ legalClear: false });
}

/** Each fact's read, answered within FACTS_WAIT_MS or left out. `done` stops the clock once every read has settled. */
function factReads(): Readonly<{ fact: <T>(read: () => Promise<T>) => Promise<T | undefined>; done: () => void }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), FACTS_WAIT_MS); });
  return {
    fact: (read) => Promise.race([Promise.resolve().then(read).then((value) => value, () => undefined), late]),
    done: () => clearTimeout(timer)
  };
}

/**
 * The plan, then its invoices, one after the other as the card reads them: with billing off the first answer is a 404
 * and the invoices are never asked for. Any other failed plan read leaves the fact out, so the card reads it itself and
 * says "try again" as before.
 */
async function readBilling(client: Pick<ContractClient, "getBillingSubscription" | "getBillingInvoices">): Promise<BillingSeed | undefined> {
  let current: Awaited<ReturnType<ContractClient["getBillingSubscription"]>>;
  try {
    current = await client.getBillingSubscription();
  } catch (failure) {
    return failure instanceof ContractHttpError && failure.status === 404 ? { billing: false } : undefined;
  }
  const listed = await settled(() => client.getBillingInvoices());
  return { billing: true, subscription: current.subscription, invoices: listed.ok ? listed.value.invoices : null };
}

/** /settings: the gate's checks, and what Subscription, its usage, "Help us improve" and Email show. */
export async function readSettingsFirstScreen(): Promise<SettingsFirstScreen | null> {
  const client = await visitorClient();
  if (client === null) return null;
  const { fact, done } = factReads();
  try {
    const [checks, billing, usage, improve, email] = await Promise.all([
      readAccountChecks(client),
      fact(() => readBilling(client)),
      fact(() => readBillingUsage(client)),
      fact(() => client.readImproveSetting()),
      fact(() => client.readAccountEmail())
    ]);
    // The facts go only with a confirmed session: otherwise the gate decides in the browser, and the parts read there.
    return checks === null ? null : { checks, stamp: randomUUID(), billing, usage, improve, email };
  } finally {
    done();
  }
}

/** /settings/security: the gate's checks, and what the sign-in methods, the recovery address, the phone and the other ways to log in show. */
export async function readSecurityFirstScreen(): Promise<SecurityFirstScreen | null> {
  const client = await visitorClient();
  if (client === null) return null;
  const { fact, done } = factReads();
  try {
    const [checks, methods, providers, links, recovery, pendingRecovery, phone] = await Promise.all([
      readAccountChecks(client),
      fact(() => client.authMethods()),
      fact(() => client.authProviders()),
      fact(() => client.linkedSocialProviders()),
      fact(() => client.recoveryEmail()),
      fact(() => client.pendingMfaRecovery()),
      fact(() => client.phoneProfile())
    ]);
    return checks === null ? null : { checks, stamp: randomUUID(), methods, providers, links, recovery, pendingRecovery, phone };
  } finally {
    done();
  }
}

/** /settings/notices: the gate's checks, and the statements the page lists. */
export async function readNoticesFirstScreen(): Promise<NoticesFirstScreen | null> {
  const client = await visitorClient();
  if (client === null) return null;
  const { fact, done } = factReads();
  try {
    const [checks, read] = await Promise.all([readAccountChecks(client), fact(() => client.readModerationStatements())]);
    return checks === null ? null : { checks, stamp: randomUUID(), statements: read?.statements };
  } finally {
    done();
  }
}
