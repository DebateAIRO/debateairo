"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { challengeActions, type PopoverState } from "@/lib/scrutiny";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import debateDrawersEnglish from "@/messages/en/debateDrawers.json";
import composeEnglish from "@/messages/en/compose.json";
import { useDialogSurface } from "@/components/dialogSurface";
import { Tile, type IconName } from "@/components/ui/kit";

/** The design's tile for each way to challenge (15-classic `popover`): counter, fact-check, mark as weak, reinterpret. */
const ACTION_ICONS: Readonly<Record<string, IconName>> = {
  counter: "chat",
  factcheck: "search",
  weak: "warn",
  reinterpret: "refresh"
};

/** `below`: the card hangs under its anchor (there was no room above it); else it sits above. */
export type ChallengePopoverPlacement = { left: number; top: number; below: boolean };

/** Space kept between the card and the viewport's edges. */
const EDGE = 8;

/**
 * Where the card goes (keyboard audit 2026-11-12): centred on the anchor and above it, as before,
 * but its left edge and right edge kept inside the viewport, and below the anchor when there is no
 * room above, so the action that takes focus is never drawn off-screen. `anchor.top` is the point
 * the card's bottom sits on (the anchor's top less 8, from the page); `card` is the card's laid-out
 * size, its bottom margin included. A card that fits on neither side goes where there is more room,
 * pulled back inside the viewport as far as it can be.
 */
export function placeChallengePopover(
  anchor: { x: number; top: number; bottom: number },
  card: { width: number; height: number },
  viewport: { width: number; height: number }
): ChallengePopoverPlacement {
  const half = card.width / 2;
  const left = viewport.width < card.width + 2 * EDGE
    ? viewport.width / 2
    : Math.min(Math.max(anchor.x, half + EDGE), viewport.width - half - EDGE);
  const roomAbove = anchor.top - EDGE;
  const belowTop = anchor.bottom + EDGE;
  const roomBelow = viewport.height - EDGE - belowTop;
  if (roomAbove >= card.height) return { left, top: anchor.top, below: false };
  if (roomBelow >= card.height) return { left, top: belowTop, below: true };
  if (roomAbove >= roomBelow) return { left, top: Math.min(EDGE + card.height, viewport.height - EDGE), below: false };
  return { left, top: Math.max(EDGE, viewport.height - EDGE - card.height), below: true };
}

/** The widest a card hung from a point's card gets (15-classic.css `.cl-pop`: min(100%, 420px)). */
const HUNG_WIDTH = 420;

/** The card's width when it hangs from a point's card: the point's width, at most 420, inside the viewport's edges. */
export function hungChallengeWidth(hang: { width: number }, viewportWidth: number): number {
  return Math.max(0, Math.min(hang.width, HUNG_WIDTH, viewportWidth - 2 * EDGE));
}

/**
 * Where the card goes when a point's own Challenge button opened it (15-classic.js ClassicChallenge): it hangs from the
 * point's card, its left edge on the card's, 8px under it, and goes above the card only when there is no room below.
 * The keyboard audit's rule holds as before: the whole card stays inside the viewport, and a card that fits on neither
 * side goes where there is more room. `top` is the card's top edge when below, its bottom edge when above.
 */
export function hangChallengePopover(
  anchor: { top: number; bottom: number },
  hang: { left: number; width: number },
  card: { width: number; height: number },
  viewport: { width: number; height: number }
): ChallengePopoverPlacement {
  const left = Math.min(Math.max(hang.left, EDGE), Math.max(EDGE, viewport.width - card.width - EDGE));
  const belowTop = anchor.bottom + EDGE;
  const roomBelow = viewport.height - EDGE - belowTop;
  const roomAbove = anchor.top - EDGE;
  if (roomBelow >= card.height) return { left, top: belowTop, below: true };
  if (roomAbove >= card.height) return { left, top: anchor.top, below: false };
  if (roomBelow >= roomAbove) return { left, top: Math.max(EDGE, viewport.height - EDGE - card.height), below: true };
  return { left, top: Math.min(EDGE + card.height, viewport.height - EDGE), below: false };
}

export function ChallengePopover({
  state,
  anchorBottom,
  hang,
  part,
  returnFocus,
  onClose,
  onChoose,
  catalog = debateDrawersEnglish,
  composeCatalog = composeEnglish
}: {
  state: PopoverState;
  /** The bottom of what the popover is anchored to, so the card can go below it. */
  anchorBottom?: number;
  /**
   * Opened from a point's Challenge button: the point's card (its left edge and width, from the viewport). The popover then
   * hangs from that card as the design draws it; left out (a selection in the prose), it is centred above the selection.
   */
  hang?: { left: number; width: number };
  /**
   * Opened from a Challenge button: the "Which part?" box is shown, starting with this text (a
   * selection in the argument's prose, or ""). Left out for a selection, whose quote is the part.
   */
  part?: string;
  /** Where a key press that closes the card puts focus when its opener has gone (a pointer selection). */
  returnFocus?: () => HTMLElement | null;
  onClose: () => void;
  /** `part` is the box's words, trimmed, when the box is shown. */
  onChoose: (actionKey: string, part?: string) => void;
  catalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue: the challenge actions. */
  composeCatalog?: MessageCatalog;
}) {
  // Escape is a key press, so focus must land somewhere real (keyboard audit 2026-11-12): the
  // opener when it is still there, else `returnFocus`. A click on the scrim leaves the page as it was.
  const keyReturnRef = useRef<HTMLElement | null>(null);
  const dialogRef = useDialogSurface<HTMLDivElement>(() => {
    keyReturnRef.current = returnFocus?.() ?? null;
    onClose();
  }, keyReturnRef);
  const [partText, setPartText] = useState(part ?? "");
  const partId = useId();
  const [place, setPlace] = useState<ChallengePopoverPlacement | null>(null);
  // Measured before paint, so the card never shows off-screen first. The card is its own anchor: it is placed where
  // the measure says, and drawn above (or below) that point by its own class (app/design/screens/15-classic.css).
  const hangLeft = hang?.left;
  const hangWidth = hang?.width;
  const width = hangLeft === undefined || hangWidth === undefined || typeof window === "undefined"
    ? undefined : hungChallengeWidth({ width: hangWidth }, window.innerWidth);
  useLayoutEffect(() => {
    const anchor = dialogRef.current;
    if (anchor === null) return;
    const card = { width: anchor.offsetWidth, height: anchor.offsetHeight };
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const bottom = anchorBottom ?? state.y + EDGE;
    setPlace(hangLeft !== undefined && hangWidth !== undefined
      ? hangChallengePopover({ top: state.y, bottom }, { left: hangLeft, width: hangWidth }, card, viewport)
      : placeChallengePopover({ x: state.x, top: state.y, bottom }, card, viewport));
  }, [state.x, state.y, anchorBottom, hangLeft, hangWidth, dialogRef]);
  return (
    <>
      {/* A click beside the card closes it and leaves the page as it was; the design dims nothing under a popover. */}
      <div className="cl-popCatch" data-challenge-scrim onClick={onClose} />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="pop cl-pop cl-popAt"
        role="dialog"
        aria-modal
        aria-label={t(catalog, "debateDrawers.challenge.title")}
        data-challenge-popover
        data-placement={place?.below ? "below" : "above"}
        data-align={width === undefined ? undefined : "start"}
        style={{ left: place?.left ?? (hangLeft ?? state.x), top: place?.top ?? state.y, ...(width === undefined ? {} : { width }) }}
      >
        <div className="cl-popT">
          <Tile icon="help" kind="ask" size="sm" />
          <p className="b" aria-hidden="true">{t(catalog, "debateDrawers.challenge.title")}</p>
        </div>
        {part !== undefined ? (
          <div className="cl-popF">
            <div className="field">
              <label className="label" htmlFor={partId}>{t(catalog, "debateDrawers.challenge.whichPart")}</label>
              <input
                id={partId}
                type="text"
                className="input"
                value={partText}
                onChange={(event) => setPartText(event.target.value)}
              />
            </div>
          </div>
        ) : state.text ? (
          <div className="cl-popF">
            <p className="say plain sm" data-challenge-quote>“{state.text}”</p>
          </div>
        ) : null}
        {challengeActions(composeCatalog).map((action) => (
          <button
            key={action.key}
            type="button"
            data-challenge-action={action.key}
            onClick={() => (part !== undefined ? onChoose(action.key, partText.trim()) : onChoose(action.key))}
          >
            <Tile icon={ACTION_ICONS[action.key] ?? "help"} size="sm" />
            <span className="cl-ch">
              <span className="b">{action.label}</span>
              <span className="sm t2">{action.sub}</span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
