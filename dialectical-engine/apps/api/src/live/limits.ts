import { z } from "zod";

/**
 * How many lines open pages may hold in one API process, and how often they may ask. Visitors (the public route) and signed-in people (the
 * account route) are counted apart in every one of them, so whatever visitors use up, a member's own line keeps its room. They are first guesses, to be set from a load test, so
 * the operator can change any of them (LIVE_LINE_LIMITS) without a new release. Over a limit nothing breaks: the page looks slowly instead.
 */
const count = z.number().int().min(0).max(100_000);
const LimitsSchema = z.strictObject({
  /** Lines of people who are not signed in, in total. 0 closes the lines to them. */
  visitors: count,
  /** Lines of signed-in people, in total. 0 closes the lines to them. */
  signedIn: count,
  /** Lines from one address (an IPv6 network counts as one): a home or a small office. */
  perAddress: count,
  perSession: count,
  perAccount: count,
  /** Lines on one debate. */
  perDebate: count,
  /** Different debates watched at once by visitors, and as many by signed-in people: twice this bounds what one look at the database costs. */
  debates: count,
  /** Openings from one address in one window. Apart from the page's own reads, so a line that returns never uses them up. */
  openingsPerAddress: count,
  /** Slow looks (`once`) from one address in one window: one a minute from each of some two hundred open pages that have no line. */
  looksPerAddress: count,
  windowSeconds: z.number().int().min(1).max(3_600),
  /** What a page over a limit is asked to wait before it tries a line again. */
  retryAfterSeconds: z.number().int().min(1).max(3_600)
});
export type LiveLineLimits = Readonly<z.infer<typeof LimitsSchema>>;

export const LIVE_LINE_LIMITS: LiveLineLimits = Object.freeze({
  visitors: 1_000, signedIn: 500, perAddress: 20, perSession: 8, perAccount: 16, perDebate: 750, debates: 500,
  openingsPerAddress: 30, looksPerAddress: 1_000, windowSeconds: 300, retryAfterSeconds: 900
});

/** The operator's JSON object: any of the members above, the rest as they are here. An unknown name or a bad number refuses the start. */
export function liveLineLimitsFrom(json: string | undefined): LiveLineLimits {
  if (json === undefined || json.trim() === "") return LIVE_LINE_LIMITS;
  try {
    const named = z.record(z.string(), z.unknown()).parse(JSON.parse(json));
    return Object.freeze(LimitsSchema.parse({ ...LIVE_LINE_LIMITS, ...named }));
  } catch {
    throw new TypeError("LIVE_LINE_LIMITS_INVALID");
  }
}

export type LiveLineRefusal = "VISITORS" | "SIGNED_IN" | "ADDRESS" | "SESSION" | "ACCOUNT" | "DEBATE" | "DEBATES" | "OPENINGS" | "LOOKS";
/** Whose budget: a visitor's or a signed-in person's. */
export type LiveLineGroup = "VISITORS" | "SIGNED_IN";
export type LiveLineHolder = Readonly<{
  address: string;
  /** The debate on screen, public or own; null for the list alone. */
  debate: string | null;
  person: Readonly<{ sessionId: string; ownerRef: string }> | null;
}>;

/** At most this many addresses are counted in one window; past it the count starts again and the limits on open lines still hold. */
const ADDRESSES_COUNTED = 65_536;

export class LiveLineSlots {
  readonly #held = new Map<string, number>();
  readonly #debates: Record<LiveLineGroup, number> = { VISITORS: 0, SIGNED_IN: 0 };
  readonly #asked = new Map<string, number>();
  #windowEnds = 0;

  constructor(readonly limits: LiveLineLimits = LIVE_LINE_LIMITS) {}

  /** A place for one line (its release is idempotent), or why none is free. Nothing is counted unless every count has room. */
  open(holder: LiveLineHolder): Readonly<{ release(): void }> | LiveLineRefusal {
    const { limits } = this;
    const { person, debate } = holder;
    const group: LiveLineGroup = person === null ? "VISITORS" : "SIGNED_IN";
    const debateKey = `debate:${group}:${debate}`;
    const counts: readonly (readonly [key: string, limit: number, refusal: LiveLineRefusal])[] = [
      [group, person === null ? limits.visitors : limits.signedIn, group],
      [`address:${group}:${holder.address}`, limits.perAddress, "ADDRESS"],
      ...(person === null ? [] : [
        [`session:${person.sessionId}`, limits.perSession, "SESSION"], [`account:${person.ownerRef}`, limits.perAccount, "ACCOUNT"]
      ] as const),
      ...(debate === null ? [] : [[debateKey, limits.perDebate, "DEBATE"]] as const)
    ];
    for (const [key, limit, refusal] of counts) if ((this.#held.get(key) ?? 0) >= limit) return refusal;
    const newDebate = debate !== null && !this.#held.has(debateKey);
    if (newDebate && this.#debates[group] >= limits.debates) return "DEBATES";
    if (newDebate) this.#debates[group] += 1;
    for (const [key] of counts) this.#held.set(key, (this.#held.get(key) ?? 0) + 1);
    let released = false;
    return Object.freeze({
      release: () => {
        if (released) return;
        released = true;
        for (const [key] of counts) {
          const left = (this.#held.get(key) ?? 0) - 1;
          if (left > 0) this.#held.set(key, left);
          else {
            this.#held.delete(key);
            if (key === debateKey) this.#debates[group] -= 1;
          }
        }
      }
    });
  }

  /** Counts one opening or one slow look of an address in its group: null when it may, else the milliseconds until it may again. */
  ask(what: "OPENINGS" | "LOOKS", group: LiveLineGroup, address: string, now: number): number | null {
    if (now >= this.#windowEnds || this.#asked.size >= ADDRESSES_COUNTED) {
      this.#asked.clear();
      this.#windowEnds = now + this.limits.windowSeconds * 1_000;
    }
    const key = `${what}:${group}:${address}`;
    const asked = this.#asked.get(key) ?? 0;
    if (asked >= (what === "OPENINGS" ? this.limits.openingsPerAddress : this.limits.looksPerAddress)) return this.#windowEnds - now;
    this.#asked.set(key, asked + 1);
    return null;
  }

  /** How many lines are open now, and how many different names are counted (0 when none: the counts never grow by themselves). */
  held(): Readonly<{ visitors: number; signedIn: number; names: number }> {
    return Object.freeze({ visitors: this.#held.get("VISITORS") ?? 0, signedIn: this.#held.get("SIGNED_IN") ?? 0, names: this.#held.size });
  }
}
