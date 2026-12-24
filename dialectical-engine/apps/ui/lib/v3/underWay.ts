/*
 * What the person has under way on this page and only this page knows: a press a moment ago, words typed and not sent, requests not yet
 * over. Seen from the page as a whole (every field, every request), so that no part of the site has to report itself. A full load of
 * the page would lose it (newVersionLoad.ts waits for it). Memory only: nothing is stored or sent, and no password or code is kept.
 */

/** A request this soon after a press is what the press asked for; its end counts as a press, for what the page then shows or saves. */
const ASKED_BY_PRESS_MS = 2_000;
/** A text this long found inside a longer one that was sent is taken as sent with it; a shorter one must be sent whole, by itself. */
const TELLING_LENGTH = 8;

let pressedAt = Number.NEGATIVE_INFINITY;
/** The last press, or the end of what it asked for. */
let actedAt = Number.NEGATIVE_INFINITY;
/** The last scroll or touch move. A change of focus is not one: the site moves it by itself. */
let movedAt = Number.NEGATIVE_INFINITY;
/** The address where the person last wrote, chose or sent something, or that was opened with a one-time token in it. */
let workedAt: string | null = null;

export function actedWithin(ms: number): boolean {
  return performance.now() - actedAt < ms;
}

export function movedWithin(ms: number): boolean {
  return performance.now() - movedAt < ms;
}

/** Something was written, chosen or sent since the person came to this address. */
export function workedHere(): boolean {
  if (workedAt !== window.location.pathname) workedAt = null;
  return workedAt !== null;
}

/* Words. */

const FIELD = "textarea, input, [contenteditable]:not([contenteditable=false])";
/** Fields whose words are nobody's work once the field is gone: secrets, codes, and the box that searches a list. */
const NOT_KEPT = "[type=password], [autocomplete=one-time-code], [type=search], [role=combobox], [role=searchbox]";
/** Each field typed in, with the address it was typed at. A field that left the page still answers what was in it. */
const typedIn = new Map<Element, string>();

const plain = (text: string): string => text.normalize("NFC").replace(/\s+/gu, " ").trim();

export function wordsIn(field: Element): string {
  return plain(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement ? field.value : field.textContent ?? "");
}

/** Every text in a JSON document, as `wordsIn` gives a field's. */
export function textsOf(document: string | null): ReadonlySet<string> {
  const texts = new Set<string>();
  const walk = (value: unknown): void => {
    if (typeof value === "string") texts.add(plain(value));
    else if (typeof value === "object" && value !== null) Object.values(value).forEach(walk);
  };
  try {
    walk(document === null ? null : JSON.parse(document));
  } catch {
    // Not JSON: no text of it is known.
  }
  return texts;
}

/**
 * Typed words whose field is no longer on the page (a box that was closed, an answer put aside) and that are not known to be anywhere else:
 * not in a request that was answered, nor `kept`. The page may still hold them for when the box opens again.
 */
export function wordsPutAway(kept: (words: string) => boolean): boolean {
  let any = false;
  for (const [field, address] of typedIn) {
    if (field.isConnected) continue;
    const words = wordsIn(field);
    if (words === "" || address !== window.location.pathname || kept(words)) typedIn.delete(field);
    else any = true;
  }
  return any;
}

/** Typing, and also a tick or a choice in a list. */
function onInput(event: Event): void {
  workedAt = window.location.pathname;
  const field = event.target;
  if (!(field instanceof Element) || !field.matches(FIELD) || field.matches(NOT_KEPT)) return;
  wordsPutAway(() => false);
  typedIn.set(field, window.location.pathname);
}

/** A box opened again shows the words it kept: they are this field's now, and what becomes of them is told by it. */
function onFocus(event: Event): void {
  const field = event.target;
  if (!(field instanceof Element) || !field.matches(FIELD) || field.matches(NOT_KEPT) || typedIn.has(field)) return;
  const words = wordsIn(field);
  if (words === "") return;
  for (const [other] of typedIn) {
    if (other.isConnected || wordsIn(other) !== words) continue;
    typedIn.delete(other);
    typedIn.set(field, window.location.pathname);
  }
}

function wordsSent(body: unknown): void {
  if (typeof body !== "string") return;
  const sent = [...textsOf(body)];
  for (const [field] of typedIn) {
    const words = wordsIn(field);
    if (sent.some((text) => text === words || (words.length >= TELLING_LENGTH && text.includes(words)))) typedIn.delete(field);
  }
}

/* Requests. */

/** `held`: the person would lose something if it were cut off: it changes something, or a press asked for it (a file, for one). */
type Request = Readonly<{ held: boolean }>;
const onTheWay = new Set<Request>();

export function requestsHeld(): boolean {
  return [...onTheWay].some((request) => request.held);
}

/** Once nothing is on its way any more, the page's own reads too, or after `limitMs`. */
export async function requestsOver(limitMs: number): Promise<void> {
  const until = performance.now() + limitMs;
  while (onTheWay.size > 0 && performance.now() < until) await new Promise((next) => { setTimeout(next, 50); });
}

/**
 * Until the whole answer has come; false for an event stream that was only read: the live connection has no end to wait for. One that a
 * change asked for (the AIs writing, piece by piece) has an end, and is somebody's work until then.
 */
async function wholeAnswer(response: Response, changes: boolean): Promise<boolean> {
  if (!changes && (response.headers?.get("content-type") ?? "").includes("text/event-stream")) return false;
  if (!(response.body instanceof ReadableStream) || response.bodyUsed) return true;
  // A copy is read to its end, so the caller's own answer stays as it was.
  const copy = response.clone().body!.getReader();
  try {
    while (!(await copy.read()).done);
  } catch {
    // Cut off or called off: over as well.
  }
  return true;
}

function counted(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method === "HEAD") return send(input, init);
    const changes = method !== "GET";
    const pressed = performance.now() - (changes ? actedAt : pressedAt) < ASKED_BY_PRESS_MS;
    const request: Request = { held: changes || pressed };
    if (changes) workedAt = window.location.pathname;
    onTheWay.add(request);
    const over = (): void => {
      onTheWay.delete(request);
      if (pressed) actedAt = performance.now();
    };
    try {
      const response = await send(input, init);
      if (changes && response.ok) wordsSent(init?.body);
      void wholeAnswer(response, changes).then((ended) => { if (ended) over(); else onTheWay.delete(request); });
      return response;
    } catch (failure) {
      over();
      throw failure;
    }
  };
}

let watching = 0;
let stopWatching = (): void => undefined;

/**
 * Starts seeing all of the above, once however often it is asked; answers how to stop. The site starts it before any other script of
 * the page runs (instrumentation-client.ts), so a part that keeps `fetch` for itself keeps this one.
 */
export function watchUnderWay(): () => void {
  watching += 1;
  if (watching === 1) {
    const onPress = (): void => { pressedAt = performance.now(); actedAt = pressedAt; };
    const onMove = (): void => { movedAt = performance.now(); };
    const heard: readonly (readonly [string, (event: Event) => void])[] = [
      ["pointerdown", onPress], ["keydown", onPress], ["input", onInput], ["focusin", onFocus],
      ["wheel", onMove], ["touchmove", onMove], ["scroll", onMove]
    ];
    for (const [name, listener] of heard) document.addEventListener(name, listener, { capture: true, passive: true });
    if (/[\w-]{43}/u.test(window.location.hash)) workedAt = window.location.pathname;
    const before = window.fetch;
    const own = counted(before);
    window.fetch = own;
    stopWatching = () => {
      for (const [name, listener] of heard) document.removeEventListener(name, listener, { capture: true });
      if (window.fetch === own) window.fetch = before;
    };
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    watching -= 1;
    if (watching === 0) stopWatching();
  };
}
