"use client";

import { I } from "@/components/ui/kit";
import Link from "next/link";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import type { DigTrail } from "@/lib/v4/load";
import { cardLabel } from "@/lib/v4/mapLooks";
import { levelHref } from "@/lib/v4/storage";
import type { ReadingLevel } from "@/lib/v4/types";
import { shortText } from "./V4MapTree";

/*
 * Dig model revision W4-6 (draft 5.5, "Nesting"): on a dig's own map, where it sits: the main question, then each path
 * that was dug on the way down ("Your question › {path} › …", the record's name for the question's own place: map-d1,
 * map-f7), and "Level {n} of 10". Each part opens that map at that path. The dig level counts the digs above this debate
 * (owner Q-D12), never how far one debate's argument tree grows.
 * Until the debates above are read (or when one cannot be), the trail shows what it knows: the level, and "…" for the
 * part it could not read.
 */

function mapHref(runId: string, pathRef: string | null, level: ReadingLevel | null): string {
  const base = `/v4/debate/${encodeURIComponent(runId)}`;
  return levelHref(pathRef === null ? base : `${base}?path=${encodeURIComponent(pathRef)}`, level);
}

export function V4LevelTrail(props: Readonly<{
  /** This dig's level (1 to DIG_LEVEL_MAX). */
  level: number;
  /** The debates above it, top first; null while they are being read. */
  trail: DigTrail | null;
  linkLevel: ReadingLevel | null;
  catalog: MessageCatalog;
}>) {
  const { trail, catalog } = props;
  const steps = trail?.steps ?? [];
  const root = trail !== null && trail.complete ? steps[0] ?? null : null;
  // The design's breadcrumb (12-map.js .mp-crumb, as the panel's), then the level as a small muted line.
  return (
    <nav className="row between g8 mp-trail m4Trail" aria-label={t(catalog, "v4.nest.trailLabel")}>
      {trail === null ? null : (
        <ol className="mp-crumb sm m4TrailParts">
          {root !== null ? (
            <li className="row g8 nowrap"><Link href={mapHref(root.runId, null, props.linkLevel)}>{t(catalog, "v4.nest.trailRoot")}</Link><I.right /></li>
          ) : <li className="row g8 nowrap" aria-hidden="true">…<I.right /></li>}
          {steps.map((step) => step.pathRef === null ? null : (
            <li key={`${step.runId}/${step.pathRef}`} className="row g8 nowrap">
              <Link href={mapHref(step.runId, step.pathRef, props.linkLevel)}>
                {step.line === null || step.line.trim().length === 0
                  ? t(catalog, "v4.map.pathUntitled")
                  // map-f25 / r2-20 A: a path in the trail is named by its short label, never with its outcome words.
                  : <span data-ai-generated="true" dir="auto">{shortText(cardLabel(step.line), 40)}</span>}
              </Link>
              <I.right />
            </li>
          ))}
        </ol>
      )}
      <p className="sm mut m4TrailLevel">{t(catalog, "v4.nest.level", { n: props.level })}</p>
    </nav>
  );
}
