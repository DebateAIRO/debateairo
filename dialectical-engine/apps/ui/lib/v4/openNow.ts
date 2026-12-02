/*
 * What would change the answer NOW, as a read gives it: its `open_now`, a list of items (a narrower point a dig left open, or a card under
 * the main question nobody has dug yet), each with its words in `text`. The field is new on both reads (the debate's own and the public
 * page's) and not in every contract a page may meet, so it is read loosely here: anything that is not that shape reads as absent, and the
 * page then says the first answer's own line, without "now".
 */

/** The words of each item of a read's `open_now`, in its order; null when the read carries none. */
export function openNowTexts(read: unknown): readonly string[] | null {
  if (read === null || typeof read !== "object") return null;
  const list = (read as Readonly<Record<string, unknown>>).open_now;
  if (!Array.isArray(list)) return null;
  const texts = list.flatMap((item: unknown) => {
    if (item === null || typeof item !== "object") return [];
    const text = (item as Readonly<Record<string, unknown>>).text;
    return typeof text === "string" && text.trim().length > 0 ? [text.trim()] : [];
  });
  return texts.length === 0 ? null : texts;
}
