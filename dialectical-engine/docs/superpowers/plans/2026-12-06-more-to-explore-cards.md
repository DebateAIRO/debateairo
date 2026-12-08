# "More to explore" cards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each "More to explore" item in the map panel becomes one lit card that is itself the dig button.

**Architecture:** `MoreBody` in `apps/ui/components/v4/V4Panel.tsx` renders the cards; their look lives in
`apps/ui/app/design/screens/12-map.css` next to `.mp-pMore`. Parts reused: `Tile`, `I.right`, `.lit`, `.tag`.

**Tech Stack:** React 19 / Next.js, plain CSS tokens, Vitest + jsdom render tests.

**Spec:** `docs/superpowers/specs/2026-12-06-more-to-explore-cards-design.md`

## Global Constraints

- No new catalogue strings; only `v4.paths.moreHint`, `moreLater`, `moreNew`, `digThis`.
- Colours only from tokens; blue and orange only as the pair, orange tile alone only where the card digs.
- Corner rule: list 8px inside the panel border, card radius 20 - 8 - 1 = 11px, card side padding 17px; tile and tag 8px
  inside the card border, radius 11 - 8 - 1 = 2px. Phone: card 16px, tile and tag 16 - 9 = 7px, no pull-out.
- Title and question keep `data-ai-generated="true"`.

## Review Focus

- A long title in German or another long locale: the title wraps beside the tile, the tile stays top left.
- Keyboard: Tab reaches each card, Enter/Space digs it, focus ring visible (`:focus-visible`).
- RUN phase: nothing pressable, no orange tile.
- Phone layout: cards do not pull out past the screen edge.
- Screen reader: name is "Dig into this <title>", description is the question.

---

### Task 1: The card markup and behaviour

**Files:**
- Modify: `apps/ui/components/v4/V4Panel.tsx` (`MoreBody`, ~1197-1220)
- Test: `tests/render/v4-branch-map.test.tsx` (the "'+ 2 more to explore' opens the list" and RUN-phase cases)
- Test: `tests/render/v4-debate-branches.test.tsx:113` (find the card, not a button whose whole text is "Dig into this")

**Interfaces:**
- Produces classes: `ul.mp-pMore.m4MoreCards` > `li` > `button.m4MoreCard.lit` (or `div.m4MoreCard.lit.is-still` in RUN),
  inside it `.m4MoreHead` (Tile + `.m4MoreTitle`), `.m4MoreQ`, `.m4MoreFoot` (`.m4MoreGo` + optional `.tag.m4MoreNew`).

- [ ] Step 1: Change the tests first: in the list case, the cards are `panel.querySelectorAll("button.m4MoreCard")` (2);
  each card's `aria-labelledby` ids resolve to `"Dig into this"` and the title, joined `"Dig into this Falling prices"`;
  `aria-describedby` resolves to the question; the "New" item has `.m4MoreFoot .m4MoreNew`; clicking card 0 digs
  `more-kp02`. In the RUN case: no `button.m4MoreCard`, `.m4MoreCard .tile.ask` is null, text has no "Dig into this".
  In `v4-debate-branches`, click `panel().querySelectorAll("button.m4MoreCard")[1]`.
- [ ] Step 2: Run `pnpm vitest run tests/render/v4-branch-map.test.tsx tests/render/v4-debate-branches.test.tsx`; expect
  the changed cases to FAIL.
- [ ] Step 3: Rewrite `MoreBody`: ids from `useId()` per list; spans inside the button (no `p` in a button).
- [ ] Step 4: Run the same command; expect PASS.

### Task 2: The look

**Files:**
- Modify: `apps/ui/app/design/screens/12-map.css` (after `.mp-pMore{gap:20px}`, line 354)

- [ ] Step 1: Port the draft's B2 CSS under the `m4More*` names, with the corner rule's numbers written as calc from the
  panel's 20/1/26 and the card's 11, the phone override under `.mp-pPhone`, and RUN cards without hover.
- [ ] Step 2: Check in the browser on the dev stack: desktop dark and light, phone width, hover/focus, RUN phase if
  reachable; measure insets (9px panel to card, 9px card to tile and tag, radii 11/2, phone 16/7).
- [ ] Step 3: Run the UI render suite for the v4 panel (`pnpm vitest run tests/render/v4-`); expect PASS.
