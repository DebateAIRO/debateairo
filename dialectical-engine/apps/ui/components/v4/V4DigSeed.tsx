"use client";

import { useState } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { digGroupOf, useDigUndo, type DigUndoEntry } from "@/lib/v4/digUndo";
import { DigFirstQuestion } from "./V4DigUndo";

/*
 * V4 UX fixes (owner pick dig-d3 B): the map answers a dig at the click. A card grows under the path at once ("Your dig ·
 * Is storage cheap enough… · starting"), Undo pulls it back in, and once the dig is sent the real dig card takes its place
 * (with its own state words). For people who ask for less motion it simply appears and goes. The owner's answers of 5 Nov
 * (question 22 A): the card has journey-f2's "being looked into" look, hatched, never dashed, with no pulse until it starts
 * (app/design/screens/12-map.css .mp-sSeed).
 * The map tree inserts these leaves at the end of a group's column (V4MapTree's Leaves); the card's final look is the
 * map's (journey-f2), so the classes here are plain and local.
 */

function SeedLeaf(props: Readonly<{ entry: DigUndoEntry; catalog: MessageCatalog }>) {
  const { entry, catalog } = props;
  // Undo: the card shrinks back (0.3 s), then leaves the column.
  const [gone, setGone] = useState(false);
  if (gone) return null;
  const leaving = entry.phase === "CANCELLED";
  return (
    <li className={`mp-leaf m4MapLeaf m4MapLeafSeed${leaving ? " m4MapLeafSeedLeaving" : ""}`} aria-hidden={leaving ? "true" : undefined}>
      {/* MapDigUndo: the design's dig card as it grows, "Your dig", its first question, "Starting" on a still hollow dot. */}
      <div
        className={`card tight mp-seed mp-sSeed m4DigSeed${leaving ? " mp-sSeedLeaving m4DigSeedLeaving" : ""}`}
        onAnimationEnd={leaving ? () => setGone(true) : undefined}
      >
        <span className="sm mut">{t(catalog, "v4.seed.yourDig")}</span>
        <span className="mp-digT m4DigSeedTitle"><DigFirstQuestion target={entry.dig.target} /></span>
        <span className="state wait m4MapNote"><i aria-hidden="true" /><span>{sentenceCase(t(catalog, "v4.seed.starting"))}</span></span>
      </div>
    </li>
  );
}

/** "starting" written on its own as the start of a line (the catalogue's word follows a middle dot in the old look). */
function sentenceCase(word: string): string {
  return word.length === 0 ? word : word.charAt(0).toLocaleUpperCase() + word.slice(1);
}

/** The digs of one group (a path id, or "root") on this debate's map whose seed shows: waiting, or just undone. */
export function useDigSeeds(runId: string, groupKey: string): readonly DigUndoEntry[] {
  const entries = useDigUndo();
  return entries.filter((entry) => entry.parentRunId === runId
    && (entry.phase === "COUNTING" || entry.phase === "SENDING" || entry.phase === "CANCELLED")
    && digGroupOf(entry.dig.target) === groupKey);
}

/**
 * The seeds of one group (a path id, or "root") on this debate's map, while their digs wait or were just undone: on the
 * drawn map and in the outline (the tablet's list and the phone's Map sheet) alike.
 */
export function V4DigSeedLeaves(props: Readonly<{ runId: string; groupKey: string; catalog: MessageCatalog }>) {
  const seeds = useDigSeeds(props.runId, props.groupKey);
  if (seeds.length === 0) return null;
  return <>{seeds.map((entry) => <SeedLeaf key={entry.id} entry={entry} catalog={props.catalog} />)}</>;
}
