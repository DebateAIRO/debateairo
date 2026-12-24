"use client";

import { usePathname } from "next/navigation";
import { Component, useEffect } from "react";
import { askPlaceHere, dropAskPlaceElsewhere, noteAskPlace, putAskPlaceBack, type AskPlace } from "@/lib/v4/askHistory";

/*
 * The ask page's place in the tab's history outlives what the router writes over it (lib/v4/askHistory.ts): neither part draws anything.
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
 * On the ask page: the page without the question in its address has come from the server (`asked`, the question the server was asked with, is
 * empty now). A class, as React tells only a class the moment before a change is made: the router writes the entry in that same change, and what
 * the person did until then (step 2 opened meanwhile) is part of the place.
 */
export class V4AskPlaceKept extends Component<Readonly<{ asked: string }>> {
  override getSnapshotBeforeUpdate(before: Readonly<{ asked: string }>): AskPlace | null {
    return before.asked !== "" && this.props.asked === "" ? askPlaceHere() : null;
  }

  override componentDidUpdate(_props: unknown, _state: unknown, was: AskPlace | null): void {
    if (was !== null) putAskPlaceBack(was);
  }

  override render() {
    return null;
  }
}
