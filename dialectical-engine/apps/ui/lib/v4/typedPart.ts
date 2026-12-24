/*
 * A field the page fills in and the person may change holds two people's words in one text. Which characters the person typed is kept beside
 * it, so that only theirs are shown to copy once the page's text may no longer be on the screen.
 */

/** `typed`: for each character of `text`, whether the person wrote it. */
export type WrittenOver = Readonly<{ text: string; typed: readonly boolean[] }>;

/** A text the page wrote. */
export function pageText(text: string): WrittenOver {
  return { text, typed: [...text].map(() => false) };
}

/** The field after one change by the person: what stands between the parts that stayed is theirs. */
export function writtenOver(before: WrittenOver, text: string): WrittenOver {
  const [old, now] = [[...before.text], [...text]];
  const most = Math.min(old.length, now.length);
  let start = 0;
  while (start < most && old[start] === now[start]) start += 1;
  let end = 0;
  while (end < most - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end += 1;
  return { text, typed: [...before.typed.slice(0, start), ...now.slice(start, now.length - end).map(() => true), ...before.typed.slice(old.length - end)] };
}

/** A field as it was kept with the page (JSON); null: none. Where what is the person's cannot be told any more, all of it counts as theirs. */
export function writtenOverOf(value: unknown): WrittenOver | null {
  const { text, typed } = (value ?? {}) as Readonly<{ text?: unknown; typed?: unknown }>;
  if (typeof text !== "string") return null;
  const characters = [...text];
  const told = Array.isArray(typed) && typed.length === characters.length && typed.every((one) => typeof one === "boolean");
  return { text, typed: told ? typed as readonly boolean[] : characters.map(() => true) };
}

/** What the person typed in it, without the page's words; "" when nothing. */
export function typedPartOf(field: WrittenOver): string {
  const parts: string[] = [];
  let open = false;
  [...field.text].forEach((character, at) => {
    if (field.typed[at] !== true) open = false;
    else if (open) parts[parts.length - 1] += character;
    else {
      parts.push(character);
      open = true;
    }
  });
  return parts.map((part) => part.trim()).filter((part) => part !== "").join(" ");
}
