"use client";

import { usePathname } from "next/navigation";
import { Component, useEffect } from "react";
import { askPlaceHere, dropAskPlaceElsewhere, noteAskPlace, stayAtAskPlace, type AskPlace } from "@/lib/v4/askPlace";

/*
 * The ask page's place in the tab's history outlives what the router writes over it (lib/v4/askPlace.ts): neither part draws anything.
 */

/** On every page of the site: notes what the entry the browser moves to has of the ask page, which is drawn later. */
export function V4AskPlaceNoted() {
  const pathname = usePathname();
  useEffect(() => {
    const onMove = (event: PopStateEvent): void => noteAskPlace(event.state);
    window.addEventListener("popstate", onMove);
    return () => window.removeEventListener("popstate", onMove);
  }, []);
  useEffect(() => { dropAskPlaceElsewhere(pathname); }, [pathname]);
  return null;
}

/**
 * On the ask page; `asked`: the question the server was asked with. A class, as React tells only a class the moment before a change is made:
 * the router writes the entry in the same change that shows the server's answer.
 */
export class V4AskPlaceKept extends Component<Readonly<{ asked: string }>> {
  override getSnapshotBeforeUpdate(): AskPlace | null {
    return askPlaceHere();
  }

  override componentDidUpdate(before: Readonly<{ asked: string }>, _state: unknown, was: AskPlace | null): void {
    if (was !== null) stayAtAskPlace(was, before.asked !== "" && this.props.asked === "");
  }

  override render() {
    return null;
  }
}
