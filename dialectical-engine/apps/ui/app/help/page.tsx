import { headers } from "next/headers";
import { Assistant } from "@/components/support/Assistant";
import { HelpSupport } from "@/components/support/HelpSupport";
import { readCrisisCountryHint } from "@/lib/crisisLines";

/* The help page, under the top bar of the site (Help lit) and its one-line footer; HelpSupport picks the column of the page. */
export default async function HelpPage() {
  return (
    <div className="hp-page" data-help-page>
      <HelpSupport chat={<Assistant fullPage crisisCountryHint={readCrisisCountryHint(await headers())} />} />
    </div>
  );
}
