import { vi } from "vitest";

/** One line as a page keeps it, over a real socket. */
export type LiveLineReader = Readonly<{ response: Response; text: () => string; events: () => readonly string[]; token: () => string; ended: () => boolean;
  until: (what: (text: string, ended: boolean) => boolean, ms?: number) => Promise<void>; leave: () => void }>;
/** Opens a line and reads it in the background; `closing` gets what lets it go. */
export async function openLiveLine(closing: (() => Promise<unknown>)[], base: string, path: string,
  headers: Readonly<Record<string, string>> = {}): Promise<LiveLineReader> {
  const leaving = new AbortController();
  const response = await fetch(`${base}${path}`, { headers: { accept: "text/event-stream", ...headers }, signal: leaving.signal });
  closing.push(async () => { leaving.abort(); });
  let text = "";
  let ended = response.body === null;
  if (response.ok && response.headers.get("content-type")?.includes("text/event-stream")) {
    void (async () => {
      const decoder = new TextDecoder();
      try { for await (const chunk of response.body!) text += decoder.decode(chunk as Uint8Array, { stream: true }); } catch { /* the test left */ }
      ended = true;
    })();
  }
  return { response, text: () => text, ended: () => ended, leave: () => leaving.abort(),
    events: () => [...text.matchAll(/^event: (.+)$/gmu)].map((match) => match[1]!), token: () => [...text.matchAll(/^id: (.*)$/gmu)].at(-1)?.[1] ?? "",
    until: (what, ms = 10_000) => vi.waitFor(() => { if (!what(text, ended)) throw new Error(`still waiting; so far:\n${text}`); }, { timeout: ms, interval: 10 }) };
}
