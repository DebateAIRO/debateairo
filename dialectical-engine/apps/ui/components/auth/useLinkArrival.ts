"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { takeFragmentToken } from "@/lib/mfaEnrollment";
import { dropFragment, tellRouterFragmentIsGone } from "@/lib/spentFragment";
import { linkWaits } from "./linkArrival";

/** How long a first step that the server must name is waited for. After it the page shows what it has. */
const WAIT_MS = 5_000;

/**
 * A flow whose first step may come from the address of an emailed link (linkArrival.tsx). `arriving` is true from the
 * server's page until the flow has chosen its first step; hand it to the shell and to useStepFocus. The flow reads the
 * address in a layout effect and calls `arrived` there, in the same batch as the step it sets, so nothing else is ever
 * painted. A flow that has to ask the server which step it is at calls `waits` instead, and `arrived` with the answer.
 *
 * The flow takes the link out of the address itself (dropFragment, or takeLinkToken below). The router keeps an address
 * of its own, which it would write back at its next refresh, so it is told here once the link is gone.
 */
export function useLinkArrival(): Readonly<{ arriving: boolean; arrived: () => void; waits: () => void }> {
  const [arriving, setArriving] = useState(true);
  // A hook's effects run in the order they are called, so this reads the address before the flow has changed it.
  const opened = useRef<string | null>(null);
  useLayoutEffect(() => { opened.current ??= window.location.href; }, []);
  useEffect(() => window.location.href === opened.current ? undefined : tellRouterFragmentIsGone(), []);
  const arrived = useCallback(() => setArriving(false), []);
  useEffect(() => {
    if (!arriving) return;
    const timer = setTimeout(arrived, WAIT_MS);
    return () => clearTimeout(timer);
  }, [arriving, arrived]);
  return { arriving, arrived, waits: linkWaits };
}

/**
 * The one token an emailed link may carry (takeFragmentToken says which are refused). The fragment is first taken out of
 * the address and out of what the router wrote beside it, so the token is left in neither.
 */
export function takeLinkToken(acceptLegacyQuery = false): string | null {
  const address = { href: window.location.href };
  if (window.location.hash) dropFragment(window);
  return takeFragmentToken(address, window.history, acceptLegacyQuery);
}
