import { describe, expect, it } from "vitest";
import { hangChallengePopover, hungChallengeWidth, placeChallengePopover } from "../../apps/ui/components/ChallengePopover.js";

/*
 * Keyboard audit round 2 (2026-11-12), DEB2-14: the Challenge popover is a fixed card centred on
 * its anchor and drawn above it. Its focused action must not open off-screen: x is kept inside the
 * viewport, and the card goes below the anchor when there is no room above. (At 640px and below
 * globals.css draws it as a bottom sheet instead, whatever this says.)
 */
const viewport = { width: 1280, height: 720 };
const card = { width: 252, height: 260 };

describe("placeChallengePopover", () => {
  it("keeps the old placement when the card fits: centred on the anchor, above it", () => {
    expect(placeChallengePopover({ x: 640, top: 400, bottom: 440 }, card, viewport)).toEqual({ left: 640, top: 400, below: false });
  });

  it("keeps the whole card inside the left and right edges", () => {
    expect(placeChallengePopover({ x: 40, top: 400, bottom: 440 }, card, viewport).left).toBe(126 + 8);
    expect(placeChallengePopover({ x: 1270, top: 400, bottom: 440 }, card, viewport).left).toBe(1280 - 126 - 8);
  });

  it("centres the card on a viewport narrower than it", () => {
    expect(placeChallengePopover({ x: 20, top: 400, bottom: 440 }, card, { width: 200, height: 720 }).left).toBe(100);
  });

  it("goes below the anchor when there is no room above", () => {
    expect(placeChallengePopover({ x: 640, top: 120, bottom: 160 }, card, viewport)).toEqual({ left: 640, top: 168, below: true });
  });

  it("when neither side fits, goes where there is more room, kept inside the viewport", () => {
    // 250 px above, 120 px below: above.
    const above = placeChallengePopover({ x: 640, top: 250, bottom: 600 }, card, viewport);
    expect(above.below).toBe(false);
    expect(above.top).toBeGreaterThanOrEqual(0);
    // 150 px above, 220 px below: below, pulled up so the card ends inside the window.
    const below = placeChallengePopover({ x: 640, top: 150, bottom: 500 }, card, viewport);
    expect(below.below).toBe(true);
    expect(below.top + card.height).toBeLessThanOrEqual(viewport.height);
  });
});

/*
 * The redesign (15-classic.js ClassicChallenge): opened from a point's own Challenge button, the card hangs from the point's
 * card, its left edge on the card's and 8px under it, as wide as the card up to 420px. The audit's rule still holds: the
 * whole card stays inside the viewport, and it goes above the point's card only when there is no room below.
 */
describe("hangChallengePopover", () => {
  const point = { left: 300, width: 384 };
  const hung = { width: 384, height: 260 };

  it("hangs under the point's card, left edges together, 8px below it", () => {
    expect(hangChallengePopover({ top: 272, bottom: 400 }, point, hung, viewport)).toEqual({ left: 300, top: 408, below: true });
  });

  it("goes above the point's card when there is no room below", () => {
    expect(hangChallengePopover({ top: 492, bottom: 620 }, point, hung, viewport)).toEqual({ left: 300, top: 492, below: false });
  });

  it("keeps the whole card inside the left and right edges", () => {
    expect(hangChallengePopover({ top: 392, bottom: 520 }, { left: -20, width: 384 }, hung, viewport).left).toBe(8);
    expect(hangChallengePopover({ top: 392, bottom: 520 }, { left: 1100, width: 384 }, hung, viewport).left).toBe(1280 - 384 - 8);
  });

  it("when neither side fits, goes where there is more room, kept inside the viewport", () => {
    const tall = { width: 384, height: 500 };
    const below = hangChallengePopover({ top: 150, bottom: 260 }, point, tall, viewport);
    expect(below.below).toBe(true);
    expect(below.top + tall.height).toBeLessThanOrEqual(viewport.height);
    const above = hangChallengePopover({ top: 450, bottom: 560 }, point, tall, viewport);
    expect(above.below).toBe(false);
    expect(above.top - tall.height).toBeGreaterThanOrEqual(0);
  });

  it("is as wide as the point's card, at most 420px, and never wider than the viewport", () => {
    expect(hungChallengeWidth({ width: 384 }, 1280)).toBe(384);
    expect(hungChallengeWidth({ width: 900 }, 1280)).toBe(420);
    expect(hungChallengeWidth({ width: 900 }, 300)).toBe(284);
  });
});
