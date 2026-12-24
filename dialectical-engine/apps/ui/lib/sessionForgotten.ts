/*
 * Says that this browser stopped holding a session, at the moment the website learned it from the server's own refusal
 * (lib/contractClient.ts `forgetEndedSession`). Whoever listens then reads for itself what the browser holds. In a file of its own, because
 * the client is read by everything that listens.
 */
const listeners = new Set<() => void>();

export function onSessionForgotten(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function sessionForgotten(): void {
  for (const listener of [...listeners]) listener();
}
