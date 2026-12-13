"use client";

import { useId } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * The box "Keep this dig private" beside a dig button on the author's own map of their public debate (the panel's dig block and the
 * tray). Every box for the same place shows the one tick the page keeps for that place, so what the person sees ticked is what is sent.
 * Ticked, it says the dig goes on their private copy.
 */
export function V4KeepPrivateBox({ checked, onChange, disabled = false, catalog }: Readonly<{
  checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; catalog: MessageCatalog;
}>) {
  const id = useId();
  return (
    <div className="stack g4" data-private-copy-map-box="">
      <label className="row g8 sm" htmlFor={id} data-private-copy-box="">
        <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} data-private-copy-keep="" />
        <span>{t(catalog, "v4.privateCopy.dig.keepPrivate")}</span>
      </label>
      {checked ? <p className="sm t2" data-private-copy-dig-terms="">{t(catalog, "v4.privateCopy.dig.terms")}</p> : null}
    </div>
  );
}
