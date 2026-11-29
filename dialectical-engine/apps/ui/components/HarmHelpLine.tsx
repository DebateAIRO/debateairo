"use client";

import * as React from "react";
import { harmHelplineFor, type HarmHelpline } from "@debateai/contract";
import { EmergencyLine } from "@/components/CrisisSupport";
import { Tile } from "@/components/ui/kit";
import { CRISIS_LINES } from "@/lib/crisisLines";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/** Keep dialable numbers in reading order inside right-to-left sentences. */
function callLink(template: string, printed: string, tel: string, linkClass?: string): React.ReactNode {
  const [before, after] = template.split("{number}", 2);
  if (after === undefined) return template;
  return <>{before}<a className={linkClass} href={`tel:${tel}`}>{`\u2066${printed}\u2069`}</a>{after}</>;
}

/**
 * The help a refusal offers when someone may be at risk (design 25-gates): the helpline as one more fact card with the
 * phone tile, then the emergency line as the dialog's one dark slab, as on the crisis screen.
 */
export function HarmHelpLine({ catalog, country, helpline }: Readonly<{
  catalog: MessageCatalog;
  locale: string;
  country: string | null;
  helpline?: HarmHelpline | null;
}>): React.ReactElement {
  const line = helpline === undefined ? harmHelplineFor(country)
    : country !== null && helpline !== null && helpline.countries.includes(country) ? helpline : null;
  const emergency = country === null ? undefined : CRISIS_LINES[country]?.emergency;
  return <>
    {line !== null ? (
      <ul className="facts">
        <li className="fact" data-part="helpline">
          <Tile icon="phone" kind="tell" size="sm" />
          <div><p>{callLink(t(catalog, "home.harmHelpLine.helpline", { name: line.name }), line.phone, line.tel, "link")}</p></div>
        </li>
      </ul>
    ) : null}
    <EmergencyLine>
      {emergency === undefined
        ? t(catalog, "home.crisisSupport.emergencyAnywhere")
        : callLink(t(catalog, "home.crisisSupport.emergency"), emergency, emergency)}
    </EmergencyLine>
  </>;
}
