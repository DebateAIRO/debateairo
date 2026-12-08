# "More to explore" cards (map panel)

Approved by the owner on 6 Dec 2026 ("build it") from the Superdesign draft "B. Two threads", version 6
(draft 49dc6b15-eb88-4dc3-a36a-244481f1f217).

## Why

Each item in the panel's "More to explore" list (`MoreBody` in `components/v4/V4Panel.tsx`) had no edge of its own, and its
only action was a small outlined pill. The owner found it hard to use and wanted it clean, easy to use, and more colourful
than the plain blue, white and navy.

## What gets built

- Each item becomes one card, and the whole card is the button that digs it. Inside: A's orange search tile, the title, the
  one-sentence question, and an ink "Dig into this" line with a chevron. A "New" tag sits on that last row, at the right.
- The card is `--raised` with the two soft lights (`.lit`) and the two threads on its top edge (blue from the left, orange
  from the right). On hover or keyboard focus it lifts 2px, the threads meet near the middle, the tile grows a little and the
  chevron moves 3px. A press scales it to .985. Reduced motion is honoured by the global rule.
- The corner rule (app.css, "Corners", owner 1 Dec 2026), applied at both levels:
  - the list is the panel's corner-most thing, so it sits 8px inside the panel's border (sides and bottom) with 8px between
    cards, and each card takes 20 - 8 - 1 = 11px; its side padding is 26 - 8 - 1 = 17px, so its words stay on the heading's
    column;
  - the tile (top left) and the New tag (bottom right) are each the card's corner-most thing, so they sit 8px inside the
    card's border and take 11 - 8 - 1 = 2px. The card's top and bottom padding are that 8px, and the last row keeps the tag's
    26px height, so "Dig into this" stands at the same place with and without the tag.
- No new strings: the words are `v4.paths.moreHint`, `moreLater`, `moreNew` and `digThis`, already in all 35 locales.

## Calls made while building (owner may overrule)

- Phone (`.mp-pPhone`, no panel box): there is no panel corner to follow, so the list does not pull out. Each card stands on
  its own with 16px corners, as the phone's dig block (`.mp-pFoot`) already does; the tile and tag then take 16 - 9 = 7px.
- While the answer is still running (`map.phase === "RUN"`) nothing can be dug: the card is not a button, has no hover, no
  "Dig into this" line, and its tile is the plain one (an orange tile alone means "you are asked to act").
- The button's name is "Dig into this" followed by the title (`aria-labelledby`), and the question is its description, so a
  screen reader hears the action first and not the whole card as one long name.
- The title and question keep `data-ai-generated="true"`.

## Approaches considered

1. Restyle the existing pill only (bigger, orange): least change, but leaves items without edges, which was the complaint.
2. A card per item with a separate button inside: two targets per item, more height.
3. The whole card as the button (chosen with the draft): one large target, shortest card.
