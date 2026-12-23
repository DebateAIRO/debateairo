import type { TaxEngine, TaxQuote, TaxStatus } from "@debateai/billing-core";
import type { BillingCurrency } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import { planNetPrice, priceCurrencyFor, type BillingPlans, type BillingPolicy, type PlanId } from "@debateai/register";
import type { BillingAudit } from "./audit.js";
import { taxRefusalDetail } from "./quote.js";

/**
 * Terms §12: "Prices include VAT or GST, which depends on where you live"; in the United States and Canada the sales tax
 * for the billing address is added at checkout. The tax one place adds to every plan, priced in that place's currency,
 * as the plans list shows it before any address is given (never for the US or Canada: those cards show the price before tax).
 */
export type DisplayedTax = Readonly<{
  country: string;
  currency: BillingCurrency;
  taxName: string;
  taxRateBasisPoints: number;
  status: TaxStatus;
  /** Every plan's net price in `currency` with the place's tax, in micro-units; the free plan's is 0. */
  totalMicros: ReadonlyMap<PlanId, number>;
}>;

/**
 * Where a visitor lives, as far as the list's tax needs it: the country, and in the US and Canada (where the state's
 * or province's tax comes from it) the postal code, already checked against the country's format.
 */
export type DisplayedTaxPlace = Readonly<{ country: string; postalCode: string | null }>;

/** Whose visit asks for the place, as a log line may say it: never an address or the browser's own line. */
export type DisplayedTaxVisit = Readonly<{
  /** Which of the plans list's sources named the country. */
  source: "CHOSEN" | "ACCOUNT" | "CONNECTION" | "DEFAULT";
  visitor: VisitorKind;
}>;

/** What a visitor says it is. Anyone can claim to be a browser, so this is a hint for reading the log, never a rule. */
export type VisitorKind = "BROWSER" | "BOT" | "SCRIPT" | "UNNAMED";

export function visitorKind(userAgent: string | undefined): VisitorKind {
  if (userAgent === undefined || userAgent.trim() === "") return "UNNAMED";
  if (/bot|crawl|spider|slurp|preview|scan|headless|monitor/iu.test(userAgent)) return "BOT";
  return /^Mozilla\/5\.0 \(.+(?:Chrome|Safari|Firefox)\//u.test(userAgent) ? "BROWSER" : "SCRIPT";
}

export interface DisplayedTaxPort {
  /** Null while the tax service has not answered for the place. */
  read(place: DisplayedTaxPlace, visit?: DisplayedTaxVisit): Promise<DisplayedTax | null>;
}

type Entry = {
  value: DisplayedTax | null; freshUntil: number; pending: Promise<DisplayedTax | null> | null;
  /** The refreshes failed in a row; each one doubles the wait before the next. */
  failures: number;
};

/**
 * Rates change by law, a few times a year, and Quaderno bills every call, whoever opened the page: a day keeps bots'
 * visits from using up the calls. The checkout's quote always asks Quaderno itself, so a card a day behind a new rate
 * never decides what a person pays.
 */
const FRESH_MS = 24 * 60 * 60 * 1_000;
/** A place the tax service could not price is asked again after a minute, then two, then four, up to an hour. */
const RETRY_MS = 60 * 1_000;
const MAX_RETRY_MS = 60 * 60 * 1_000;
/**
 * The questions the price pages may ask Quaderno in a day, whoever visits: enough for every country open for payment
 * once a day, and little enough that visits never use up the calls the checkout, renewals and invoices need. They come
 * back evenly over the day, so a burst that spends them leaves no country without a price until the next day.
 */
const QUESTIONS_A_DAY = 40;
const DAY_MS = 24 * 60 * 60 * 1_000;
/**
 * The longest a visitor's page waits for a refresh (Quaderno's client may take two 5-second attempts); past it the page
 * gets the last answer, or none, and the refresh still finishes for the visitors after.
 */
const WAIT_MS = 2_000;
/**
 * The places kept at once. Countries are a few hundred; US and Canadian postal codes come from visitors, so the least
 * recently read place makes room for a new one rather than the cache growing with every code typed.
 */
const MAX_PLACES = 4_096;

/** An answer that is not the plan's net, or not in the place's currency: never shown as the place's price. */
const ANSWER_MISMATCH = "TAX_ANSWER_MISMATCH";
/** The day's questions are spent: the last answer stays, or no price is shown, until one comes back. */
const QUESTIONS_SPENT = "TAX_QUESTIONS_SPENT";

/** The micro-units in one cent. */
const CENT_MICROS = 10_000n;

/**
 * The tax on `netMicros` at the rate `quote` answered, or null when it is not a whole number of cents: how the tax
 * service rounds is its own rule, never guessed here. Zero wherever the answer added no tax (a place we are not
 * registered in, say), whatever rate it names.
 */
function taxAtRateOf(quote: TaxQuote, netMicros: number): number | null {
  if (quote.taxMicros === 0) return 0;
  // The rate comes in basis points with up to two decimals (8.875% is 887.5): whole hundredths keep the sum exact.
  const millionths = BigInt(netMicros) * BigInt(Math.round(quote.taxRateBasisPoints * 100));
  return millionths % (1_000_000n * CENT_MICROS) === 0n ? Number(millionths / 1_000_000n) : null;
}

/** The audit line's content-free codes: the tax engine's own (its detail beside it), or this reader's. */
function failureFields(error: unknown): Readonly<Record<string, string>> {
  if (error instanceof TypedDomainError && (error.code === ANSWER_MISMATCH || error.code === QUESTIONS_SPENT)) {
    return { code: error.code };
  }
  if (error instanceof TypedDomainError && /^TAX_SERVICE_[A-Z]{1,24}$/u.test(error.code)) {
    return { code: error.code, reason: taxRefusalDetail(error) };
  }
  return { code: "UNKNOWN" };
}

/**
 * The plans list's tax, per place, from the tax engine the quote asks (Quaderno), with the place as the location: the
 * country, and in the US and Canada the postal code the checkout's quote also sends, so the card and the checkout
 * agree. One answer per place is kept for `FRESH_MS`, one request at a time asks for it, and a failed refresh keeps
 * the last answer, so a tax-service outage leaves the cards as they were. A place costs one call: the highest price is
 * asked, and the other plans' tax is worked out from its rate wherever that is exact to the cent. All places together
 * may ask `QUESTIONS_A_DAY`, and every question writes one line saying which country it was for and what kind of visit
 * caused it.
 */
export class DisplayedTaxReader implements DisplayedTaxPort {
  readonly #entries = new Map<string, Entry>();
  /** The questions left, and when they were last counted. */
  #questions: { left: number; at: number } | null = null;

  constructor(private readonly deps: Readonly<{
    tax: Pick<TaxEngine, "quote">;
    plans: BillingPlans;
    policy: Pick<BillingPolicy, "taxCode">;
    audit: BillingAudit;
    clock: () => Date;
    /** Tests and the development mock only: `WAIT_MS`, `MAX_PLACES` and `QUESTIONS_A_DAY` otherwise. */
    waitMs?: number;
    maxPlaces?: number;
    questionsADay?: number;
  }>) {}

  async read(place: DisplayedTaxPlace, visit?: DisplayedTaxVisit): Promise<DisplayedTax | null> {
    const now = this.deps.clock().getTime();
    const key = place.postalCode === null ? place.country : `${place.country} ${place.postalCode}`;
    const entry = this.#entries.get(key) ?? { value: null, freshUntil: 0, pending: null, failures: 0 };
    // Map order is read order: the first key is the least recently read place.
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    if (this.#entries.size > (this.deps.maxPlaces ?? MAX_PLACES)) {
      const oldest = this.#entries.keys().next().value;
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
    if (now < entry.freshUntil) return entry.value;
    entry.pending ??= this.#refresh(place, entry, now, visit).finally(() => { entry.pending = null; });
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<DisplayedTax | null>((resolve) => {
      timer = setTimeout(() => resolve(entry.value), this.deps.waitMs ?? WAIT_MS);
      timer.unref();
    });
    return Promise.race([entry.pending, waited]).finally(() => clearTimeout(timer));
  }

  /** Takes one of the day's questions, or refuses when none is left. */
  #takeQuestion(now: number): void {
    const most = this.deps.questionsADay ?? QUESTIONS_A_DAY;
    const last = this.#questions ?? { left: most, at: now };
    const left = Math.min(most, last.left + Math.max(0, now - last.at) * most / DAY_MS);
    this.#questions = { left: left < 1 ? left : left - 1, at: now };
    if (left < 1) throw new TypedDomainError(QUESTIONS_SPENT, QUESTIONS_SPENT);
  }

  async #refresh(
    place: DisplayedTaxPlace, entry: Entry, now: number, visit: DisplayedTaxVisit | undefined
  ): Promise<DisplayedTax | null> {
    try {
      entry.value = await this.#price(place, now, visit);
      entry.freshUntil = now + FRESH_MS;
      entry.failures = 0;
    } catch (error) {
      // The country only, never the postal code: an audit line carries no part of an address.
      this.deps.audit("billing.plans.tax_unavailable", { country: place.country, ...failureFields(error) });
      entry.freshUntil = now + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** entry.failures);
      entry.failures += 1;
    }
    return entry.value;
  }

  async #price(place: DisplayedTaxPlace, now: number, visit: DisplayedTaxVisit | undefined): Promise<DisplayedTax> {
    const date = new Date(now);
    const { country } = place;
    const currency = priceCurrencyFor(this.deps.plans, country);
    const location = Object.freeze({
      country, region: null, postalCode: place.postalCode, city: null, street: null, ip: null
    });
    const ask = async (netMicros: number): Promise<TaxQuote> => {
      this.#takeQuestion(now);
      this.deps.audit("billing.plans.tax_asked", {
        country, source: visit?.source ?? null, visitor: visit?.visitor ?? null
      });
      const quote = await this.deps.tax.quote({
        netMicros, currency, location, taxId: null, taxCode: this.deps.policy.taxCode, date
      });
      // The quote's own rule: the plan's net, for a country of that currency, or not the price this visitor would pay.
      if (quote.netMicros !== netMicros || quote.totalMicros !== netMicros + quote.taxMicros
        || priceCurrencyFor(this.deps.plans, quote.taxCountry) !== currency) {
        throw new TypedDomainError(ANSWER_MISMATCH, ANSWER_MISMATCH);
      }
      return quote;
    };
    const nets = this.deps.plans.plans.map((plan) => ({ planId: plan.planId, netMicros: planNetPrice(plan, currency) }));
    const highest = Math.max(...nets.map((plan) => plan.netMicros));
    if (!(highest > 0)) throw new TypedDomainError(ANSWER_MISMATCH, ANSWER_MISMATCH);
    const asked = await ask(highest);
    // A rate that does not give back the tax it came with (two taxes added up, say) prices nothing else: each plan is
    // then asked for itself, as is a plan whose tax at the rate is not in whole cents.
    const rateHolds = taxAtRateOf(asked, highest) === asked.taxMicros;
    const totals = await Promise.all(nets.map(async ({ planId, netMicros }): Promise<[PlanId, number]> => {
      if (netMicros === 0) return [planId, 0];
      if (netMicros === highest) return [planId, asked.totalMicros];
      const taxMicros = rateHolds ? taxAtRateOf(asked, netMicros) : null;
      return [planId, taxMicros === null ? (await ask(netMicros)).totalMicros : netMicros + taxMicros];
    }));
    return Object.freeze({
      country, currency, taxName: asked.taxName, taxRateBasisPoints: asked.taxRateBasisPoints, status: asked.status,
      totalMicros: new Map(totals)
    });
  }
}
