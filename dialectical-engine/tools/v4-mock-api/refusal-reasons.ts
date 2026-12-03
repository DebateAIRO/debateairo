import type { PublicRefusalReason } from "@debateai/contract";
import { exhaustive } from "@debateai/kernel";

/*
 * Migration 0206 in the stand-in: why an automated check kept something of the mock's person off a public page, as the real API says it
 * (codes only), so each line can be seen. `/__mock/set?refusal=…` picks the reason the KEPT_PRIVATE states carry (the Free debate's
 * visibility with `publicstate=KEPT_PRIVATE`, a dig kept private); `keptoff=…` what an allowed dig on the page changed above itself that
 * the check kept off; `reservation=ON` that the reports a public page shows left a reservation; `keptoffreport=ON` that the mock's
 * person's newest report on a public page was kept off it (their own read of the page).
 */
export const REFUSAL_MODES = ["PERSONAL_DATA", "CONTENT", "OFF_TOPIC", "MIXED", "UNSURE", "UNSURE_PERSONAL_DATA", "NONE"] as const;
export type RefusalMode = (typeof REFUSAL_MODES)[number];
export const KEPT_OFF_MODES = ["NONE", "PATH", "MAIN_ANSWER", "BOTH"] as const;
export type KeptOffMode = (typeof KEPT_OFF_MODES)[number];
export const ON_OFF = ["OFF", "ON"] as const;
export type OnOff = (typeof ON_OFF)[number];

/**
 * The reason a mode stands for, as the real API would send it from `source`: the dig check names one reason and refuses on it; the
 * publication check's record (the Free debate, what a dig changed above itself, a report) never tells a refused ground from a doubted one
 * on a refusal, and never names OFF_TOPIC. NONE: a refusal whose codes are not known (sent with no reason, as the real API does).
 */
export function reasonOfMode(mode: RefusalMode, source: "DIG_CHECK" | "RECORD" = "RECORD"): PublicRefusalReason | undefined {
  const refused = source === "DIG_CHECK" ? "REFUSED" as const : "REFUSED_OR_DOUBTED" as const;
  switch (mode) {
    case "PERSONAL_DATA": return { grounds: ["PERSONAL_DATA"], certainty: refused };
    case "CONTENT": return { grounds: ["CONTENT"], certainty: refused };
    case "OFF_TOPIC": return source === "DIG_CHECK" ? { grounds: ["OFF_TOPIC"], certainty: "REFUSED" } : undefined;
    case "MIXED": return source === "DIG_CHECK" ? undefined : { grounds: ["PERSONAL_DATA", "CONTENT"], certainty: "REFUSED_OR_DOUBTED" };
    case "UNSURE": return { grounds: [], certainty: "DOUBTED" };
    case "UNSURE_PERSONAL_DATA": return source === "DIG_CHECK" ? { grounds: [], certainty: "DOUBTED" } : { grounds: ["PERSONAL_DATA"], certainty: "DOUBTED" };
    case "NONE": return undefined;
    default: return exhaustive(mode);
  }
}

/** A dig's own contribution as the digger reads it, with the reason a KEPT_PRIVATE one carries and what an allowed one had kept off. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function withMockRefusals(contribution: any, refusal: RefusalMode, keptOff: KeptOffMode): any {
  if (contribution === undefined || contribution === null) return contribution;
  const reason = reasonOfMode(refusal);
  if (contribution.state === "KEPT_PRIVATE") return reason === undefined ? contribution : { ...contribution, refusal: reason };
  if (contribution.state !== "ON_THE_PAGE" || keptOff === "NONE") return contribution;
  // What the publication check keeps off above a dig is never OFF_TOPIC (only the dig's own check names that).
  const above = reason === undefined || reason.grounds.includes("OFF_TOPIC") ? undefined : reason;
  const parts = keptOff === "BOTH" ? (["PATH", "MAIN_ANSWER"] as const) : [keptOff];
  return { ...contribution, kept_off: parts.map((part) => above === undefined ? { part } : { part, refusal: above }) };
}
