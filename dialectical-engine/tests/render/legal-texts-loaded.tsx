import { loadClientLegalDocument } from "../../apps/ui/components/consent/useLegalDocument.js";

/**
 * The English Privacy Policy and Terms, fetched before a test file's first test. In the browser each text is fetched
 * when a person opens its dialog, and the dialog shows its loading view until the text is there. A test that opens a
 * dialog and looks at its text in the same breath would depend on how fast that fetch is on the machine it runs on;
 * a file that imports this module finds both texts already in the tab's store, so the dialog opens on its text.
 * Tests of the fetch itself (loading, failure, another edition) do not import it and empty the store themselves.
 */
await Promise.all([loadClientLegalDocument("en", "privacy"), loadClientLegalDocument("en", "terms")]);
