/**
 * A page left for a sign-in with Google and loaded again, for the tests of what each page puts back (apps/ui/lib/signInTrip.ts). The module is the
 * real one; the caller takes its page off the screen and puts a new one on it, as leaving and loading do.
 */
import { signInTripArrives, signInTripBack, leaveOnSignInTrip, resetSignInTrip, type SignInTripAsk } from "../../apps/ui/lib/signInTrip.js";
import { putTripPart, tripPart } from "../../apps/ui/lib/v4/tabItem.js";

const tripNow = (): string | null => { const trip = tripPart(); return trip === null ? null : JSON.stringify(trip); };
export const GOOGLE = "https://accounts.google.test/o/oauth2/auth?state=made-up";

export type Trip = Readonly<{
  /** Whether the page could be left at all; false: it stayed. */
  left: boolean;
  /** What the trip's part of the item held while the tab was away. */
  aside: string;
  /** What stands in the trip's part of the item once the page is on the screen again. */
  after: string | null;
}>;

export async function toGoogleAndBack({ purpose, pressedAtMs = Date.now(), leave, load, account = "maria", request = null }: Readonly<{
  purpose: SignInTripAsk["purpose"]; pressedAtMs?: number; leave: () => Promise<void>; load: () => Promise<void>; account?: string; request?: SignInTripAsk["request"];
}>): Promise<Trip> {
  let address = "";
  const left = leaveOnSignInTrip({ account, purpose, pressedAtMs, request }, GOOGLE, (to) => { address = to; });
  const aside = tripNow() ?? "";
  if (!left) return { left, aside, after: aside };
  if (address !== GOOGLE) throw new Error(`left for ${address}`);
  await leave();
  resetSignInTrip();
  // Taking the page apart may read as closing the dialog; a browser that leaves a page runs nothing of it.
  putTripPart(JSON.parse(aside) as object);
  const session = { readSession: async () => ({ asker_id: account }), writePublicReport: async () => ({}) as never };
  let opened = false;
  const how = await signInTripBack(session, (path, state) => { opened = true; window.history.replaceState(state, "", path); });
  if (how !== "BACK" || !opened) throw new Error(`came back: ${how}`);
  resetSignInTrip();
  await signInTripArrives(session.readSession);
  const after = tripNow();
  await load();
  return { left, aside, after };
}
