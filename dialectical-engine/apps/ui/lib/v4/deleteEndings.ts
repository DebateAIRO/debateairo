import { t, type MessageCatalog } from "../i18n/translate.js";
import type { DeleteRunEnd } from "./deleteRun.js";

/*
 * The debate page's own Delete sentences, for the two other places that delete a private debate: the older debate page and the way back
 * from a sign-in provider's check. They have no `v4` catalogue in the browser, so their server hands these lines alone to them.
 */

const KEYS = {
  working: "v4.deletePrivate.working",
  lost: "v4.deletePrivate.lost",
  marked: "v4.deletePrivate.marked",
  wentPublic: "v4.deletePrivate.wentPublic",
  switchedOff: "v4.deletePrivate.switchedOff",
  notOffered: "v4.deletePrivate.notOffered",
  legacy: "v4.deletePrivate.legacy",
  unconfirmed: "v4.deletePrivate.unconfirmed",
  ranOut: "v4.signInAgain.confirmationRanOut",
  /** Make public pressed on a debate the person deleted on another page. */
  cannotPublish: "v4.makePublic.deleted"
} as const;

export type DeleteEndings = Readonly<Record<keyof typeof KEYS, string>>;

export function deleteEndingsOf(v4Catalog: MessageCatalog): DeleteEndings {
  return Object.freeze(Object.fromEntries(Object.entries(KEYS).map(([name, key]) => [name, t(v4Catalog, key)]))) as DeleteEndings;
}

/** What to say of a Delete that ended without the debate being gone; without the page's own sentences, the older page's words. */
export function deleteEndingLine(end: Exclude<DeleteRunEnd, "DELETED" | "STOPPED">, endings: DeleteEndings | undefined, publicCatalog: MessageCatalog): string {
  const refused = t(publicCatalog, "public.publication.deletionUnauthorized");
  switch (end) {
    case "KEPT": return endings?.marked ?? t(publicCatalog, "public.publication.deletionPending");
    case "WENT_PUBLIC": return endings?.wentPublic ?? t(publicCatalog, "public.publication.mustBePrivate");
    case "LEGACY": return endings?.legacy ?? t(publicCatalog, "public.publication.legacyRetained");
    case "NOT_OFFERED": return endings?.notOffered ?? refused;
    case "SWITCHED_OFF": return endings?.switchedOff ?? refused;
    case "UNCONFIRMED": return endings?.unconfirmed ?? refused;
    case "RAN_OUT": return endings?.ranOut ?? refused;
    case "SIGNED_OUT": case "CONFIRM_AGAIN": return refused;
  }
}
