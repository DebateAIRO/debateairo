import { TypedDomainError } from "@debateai/kernel";

/**
 * The sealed row `acceptanceOrganCostBounds` has two lawful forms:
 *  - the judge's bound alone (`organs: { JUDGE }`), the form this code publishes;
 *  - the judge's bound beside the bounds of the two retired debate steps, the composer and the conformance check
 *    (`organs: { JUDGE, COMPOSER, CONFORMANCE }`), the form every version published before holds.
 * The two retired members are never read. A version in the older form must stay readable: a debate or a late story
 * pinned to it is then refused (if at all) for its real reason, by a typed code, and falls back to today's settings; an
 * untyped parse error here would stop that fallback. Each retired member must be a whole bound, and the two come
 * together or not at all: no code ever published one without the other.
 */
export const RETIRED_ORGAN_BOUND_MEMBERS = Object.freeze(["COMPOSER", "CONFORMANCE"] as const);

/** The refusal of a row whose retired members are not both there as whole bounds, nor both absent. */
export const ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED = "ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED" as const;

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const positiveWhole = (value: unknown): boolean => Number.isInteger(value) && (value as number) > 0;

/** A whole bound: exactly the three members a call bound has, each a positive whole number. */
function isWholeBound(value: unknown): boolean {
  if (!isObject(value)) return false;
  const keys = Object.keys(value).sort();
  return keys.length === 3 && keys[0] === "deadlineMs" && keys[1] === "maxAttempts" && keys[2] === "tokenCeiling"
    && positiveWhole(value.deadlineMs) && positiveWhole(value.maxAttempts) && positiveWhole(value.tokenCeiling);
}

/**
 * The row's value with the two retired members taken out, for a reader to parse with its own schema (the judge's bound
 * and everything else stay as they are, so each reader's own refusals are unchanged). A value without an `organs`
 * object is returned as it is, for the reader to refuse. Refuses ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED when one
 * retired member is there without the other, or either is not a whole bound.
 */
export function withoutRetiredOrganBounds(value: unknown): unknown {
  if (!isObject(value) || !isObject(value.organs)) return value;
  const organs = value.organs;
  const present = RETIRED_ORGAN_BOUND_MEMBERS.filter((member) => Object.hasOwn(organs, member));
  if (present.length === 0) return value;
  if (present.length !== RETIRED_ORGAN_BOUND_MEMBERS.length || !present.every((member) => isWholeBound(organs[member]))) {
    throw new TypedDomainError(ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED,
      "The organ cost bounds carry the retired steps' bounds only in part, or not as whole bounds");
  }
  const kept = Object.fromEntries(Object.entries(organs)
    .filter(([member]) => !(RETIRED_ORGAN_BOUND_MEMBERS as readonly string[]).includes(member)));
  return { ...value, organs: kept };
}
