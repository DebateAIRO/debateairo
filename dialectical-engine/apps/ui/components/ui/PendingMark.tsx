"use client";

import { useLinkStatus } from "next/link";
import type { JSX, ReactNode } from "react";
import { Spinner } from "@/components/ui/kit";

/**
 * The small spinner a pressed link shows while the page it opens is on its way. Drawn inside a `<Link>` (it reads that
 * link's own state); nothing otherwise. `idle` is what stands in its place the rest of the time (a link's arrow), so the
 * spinner takes the arrow's place and nothing beside it moves. It is never read out: the link keeps its name, and the top
 * bar's sign says "Loading…" once.
 */
export function PendingMark({ idle = null }: Readonly<{ idle?: ReactNode }>): JSX.Element | null {
  const { pending } = useLinkStatus();
  if (!pending) return idle === null ? null : <>{idle}</>;
  return <span className="busyMark" aria-hidden="true" data-pending-mark=""><Spinner /></span>;
}

/** The same spinner for a button that opens another page itself (useGo): shown while its navigation is on its way. */
export function BusyMark({ on }: Readonly<{ on: boolean }>): JSX.Element | null {
  return on ? <span className="busyMark" aria-hidden="true" data-pending-mark=""><Spinner /></span> : null;
}
