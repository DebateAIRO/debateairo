/**
 * Whether a heading within `within` skips a level on the way down. `above`: the level of the heading the part stands under on its page (0: the
 * part begins with the page's own first heading).
 */
export function skipsALevel(within: ParentNode, above = 0): boolean {
  let before = above;
  for (const heading of within.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const level = Number(heading.tagName.slice(1));
    if (level > before + 1) return true;
    before = level;
  }
  return false;
}
