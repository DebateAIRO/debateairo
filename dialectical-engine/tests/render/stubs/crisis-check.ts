import { detectCrisis, warmCrisisCheck } from "@debateai/contract";

/*
 * The tests' stand-in for apps/ui/lib/crisisCheck.ts (vitest.config.ts). On the site the self-harm check's script is
 * fetched after the page, and a press waits for it. A test that presses Start cannot say when a fetched script arrives,
 * so here the check is there from the start: every test of what a press does reads the real check, at once.
 *
 * The fetching itself is tested on the real file (tests/render/crisis-check-loader.test.tsx), and what a press does
 * while the script is on its way, or cannot be fetched, in tests/render/crisis-late-check.test.tsx.
 */
export type CrisisCheck = Readonly<{
  readsAsCrisis: (text: string) => boolean;
  warm: (keepGoing: () => boolean) => boolean;
}>;

const check: CrisisCheck = Object.freeze({
  readsAsCrisis: (text: string) => detectCrisis(text).crisis,
  warm: warmCrisisCheck
});

export function crisisCheckNow(): CrisisCheck | null {
  return check;
}

export function loadCrisisCheck(): Promise<CrisisCheck> {
  return Promise.resolve(check);
}

export function fetchCrisisCheckAfterLoad(): () => void {
  return () => {};
}
