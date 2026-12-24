"use client";

import { useEffect, useState, useSyncExternalStore, type ComponentType } from "react";
import { usePathname } from "next/navigation";
import { onConversationReset } from "@/components/support/sessionChange";
import { contractClient } from "@/lib/contractClient";
import type { MessageCatalog } from "@/lib/i18n/translate";
import { hostSignInEnd, onSignInEnd, reminderHasItsPlace, signInEndPageOpened, signInReminder, type SignInEndClient } from "@/lib/signInEnd";
import type { SignInEndsProps } from "./auth/SignInEnds";

const onSignInChange = (listener: () => void): (() => void) =>
  onConversationReset((reason) => { if (reason === "session-change") listener(); });
const passkeysHere = (): boolean => typeof PublicKeyCredential !== "undefined";
type Box = ComponentType<SignInEndsProps>;
const fetchBox = (): Promise<Box> => import("./auth/SignInEnds").then((made) => made.SignInEnds);

/**
 * On every page, once: notices when the page's sign-in is about to end (lib/signInEnd.ts) and draws the reminder under the top bar, in the
 * page's own flow, so it never lies over anything. A part of the page with a place of its own beside the work shows it there instead. The
 * reminder's own script is fetched only when there is something to remind of.
 */
export function StaySignedIn({ catalog, client = contractClient, load = fetchBox }: Readonly<{
  catalog: MessageCatalog; client?: SignInEndClient; load?: () => Promise<Box>;
}>) {
  const pathname = usePathname();
  const reminder = useSyncExternalStore(onSignInEnd, signInReminder, () => null);
  const elsewhere = useSyncExternalStore(onSignInEnd, reminderHasItsPlace, () => false);
  const [Box, setBox] = useState<Box | null>(null);
  useEffect(() => hostSignInEnd({ client, onSignInChange, passkeysHere }), [client]);
  useEffect(() => { signInEndPageOpened(pathname ?? window.location.pathname); }, [pathname, client]);
  const here = reminder !== null && !(reminder.lastDay && elsewhere);
  useEffect(() => {
    if (!here || Box !== null) return undefined;
    let live = true;
    void load().then((made) => { if (live) setBox(() => made); }, () => undefined);
    return () => { live = false; };
  }, [here, Box, load]);
  return here && Box !== null ? <Box reminder={reminder} catalog={catalog} className="staySignedIn" /> : null;
}
