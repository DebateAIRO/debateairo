import type { MessageCatalog } from "../../lib/i18n/translate";

/**
 * The staff pages' few words that live in the `misc` catalogue (the staff catalogue is kept in English and Romanian
 * only): the pages hand them to their panels together with the staff words.
 */
export function staffWords(misc: MessageCatalog): MessageCatalog {
  return Object.fromEntries(Object.entries(misc).filter(([key]) => key.startsWith("misc.staff.")));
}
