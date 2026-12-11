import { readdirSync, readFileSync } from "node:fs";

/**
 * The sentences a page writes around the parts of a dig's question (apps/ui/lib/v4/askText.ts digItems and writeDig): "Look into this:
 * {text}", "Please look into these questions together:", "This follows from an earlier question: “{question}”" and the rest, in every
 * language the site ships, read from the page's own catalogues, so the server knows them exactly as a page writes them. The page chooses
 * the language; the server compares with every shipped one, and believes nothing the page says about which it used.
 */

/** The catalogue keys the page writes a dig's question with (askText.ts DIG_KIND_KEYS, digItems, pickItem, writeDig). */
export const DIG_FRAMING_KEYS = Object.freeze([
  "v4.digText.path", "v4.digText.suggestion", "v4.digText.ownView", "v4.digText.kind.STILL_ARGUED", "v4.digText.kind.OBJECTION",
  "v4.digText.kind.WOULD_CHANGE", "v4.digText.together", "v4.digText.context"
] as const);

/**
 * Whether a line of a dig's question is one of the page's framing sentences: alone (a sentence with no part in it), or around a part that
 * `proven` accepts (the part in the sentence's one place for it, trimmed).
 */
export type DigFraming = Readonly<{ frames: (line: string, proven: (part: string) => boolean) => boolean }>;

const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const PLACEHOLDER = /(\{[A-Za-z][A-Za-z0-9_]*\})/u;

/** The framing of these catalogue sentences (each one at most one place for a part). Sentences of no use (empty) are left out. */
export function digFramingOf(sentences: readonly string[]): DigFraming {
  const fixed = new Set<string>();
  const shaped: RegExp[] = [];
  for (const sentence of new Set(sentences.map((one) => one.trim()).filter((one) => one.length > 0))) {
    const pieces = sentence.split(PLACEHOLDER);
    const places = pieces.filter((piece) => PLACEHOLDER.test(piece)).length;
    if (places === 0) fixed.add(sentence);
    else if (places === 1) shaped.push(new RegExp(`^${pieces.map((piece) => (PLACEHOLDER.test(piece) ? "(.*)" : escape(piece))).join("")}$`, "u"));
  }
  return Object.freeze({
    frames: (line: string, proven: (part: string) => boolean): boolean => {
      const words = line.trim();
      if (fixed.has(words)) return true;
      return shaped.some((pattern) => {
        const part = pattern.exec(words)?.[1]?.trim();
        return part !== undefined && part.length > 0 && proven(part);
      });
    }
  });
}

/**
 * The shipped page catalogues (apps/ui/messages/<locale>/v4.json), found from this module and never through a machine path: the API runs
 * from the repository tree, beside the website (mail-attachments.ts finds the legal texts the same way).
 */
export function defaultMessagesRoot(): URL {
  return new URL("../../../ui/messages/", import.meta.url);
}

/**
 * Every shipped language's framing sentences. A catalogue that cannot be read gives none, so its lines count as typed (they are judged):
 * `unreadable` counts them, the folder itself included when it cannot be listed, for the one line said at start-up.
 */
export function readDigFraming(root: URL = defaultMessagesRoot()): Readonly<{ framing: DigFraming; unreadable: number }> {
  const sentences: string[] = [];
  let locales: string[] = [];
  try {
    locales = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return Object.freeze({ framing: digFramingOf([]), unreadable: 1 });
  }
  let unreadable = locales.length === 0 ? 1 : 0;
  for (const locale of locales) {
    try {
      const catalogue = JSON.parse(readFileSync(new URL(`${locale}/v4.json`, root), "utf8")) as Record<string, unknown>;
      for (const key of DIG_FRAMING_KEYS) {
        const value = catalogue[key];
        if (typeof value === "string") sentences.push(value);
      }
    } catch {
      unreadable += 1;
    }
  }
  return Object.freeze({ framing: digFramingOf(sentences), unreadable });
}

let framing: DigFraming | null = null;
/**
 * The framing the API compares with. Read once, when the API is built (loadShippedDigFraming); a catalogue that could not be read is said
 * then, in one line, by code only, and the API carries on judging those lines as typed.
 */
export function loadShippedDigFraming(report: (line: Readonly<{ event: string; code: string }>) => void, root: URL = defaultMessagesRoot()): DigFraming {
  const read = readDigFraming(root);
  if (read.unreadable > 0) report({ event: "api.dig_framing.catalogue_unreadable", code: "DIG_FRAMING_CATALOGUE_UNREADABLE" });
  framing = read.framing;
  return framing;
}
/** The framing read at start-up (or now, by a caller with no start-up of its own, such as a test). */
export function shippedDigFraming(): DigFraming {
  framing ??= readDigFraming().framing;
  return framing;
}
