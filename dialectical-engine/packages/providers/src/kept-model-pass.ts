/**
 * FOR THE WHOLE-DEBATE TESTS ONLY. Their made-up gates let a model that is kept from text stand for the AI of any further company. A set
 * of gates marked here passes the guarded fetch's list check (`createPreviewGuardedFetch`). The package does not export this file, so no
 * program can import it, and tests/unit/register-at-the-call.test.ts holds that none names it.
 */
const marked = new WeakSet<object>();

/** Marks a test's made-up gates, and gives them back. */
export function letKeptModelsPass<Ports extends object>(ports: Ports): Ports {
  marked.add(ports);
  return ports;
}

export function keptModelsPass(ports: object): boolean {
  return marked.has(ports);
}
