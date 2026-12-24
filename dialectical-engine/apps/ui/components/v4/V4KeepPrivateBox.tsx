"use client";

import { useEffect, useId } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/** The box as a dig button's foot is given it: the page's tick for the very digs that button starts. */
export type KeepPrivateTick = Readonly<{
  checked: boolean; onChange: (checked: boolean) => void;
  /** The button starts several digs, and the box keeps every one of them private: its words then speak of them all. */
  several?: boolean;
  hold?: Readonly<{ key: string; on: (key: string) => () => void }>;
}>;

/*
 * The box "Keep this dig private" beside a dig button on the author's own map of their public debate (the panel's dig block and the
 * tray). Every box for the same place shows the one tick the page keeps for that place, so what the person sees ticked is what is sent.
 * Ticked, it says the dig goes on their private copy. `hold`: the dig this box is for (its key), held while the box shows it, so the page can
 * drop a tick whose dig no box shows any more (a tick never comes back by itself when that dig shows again).
 */
export function V4KeepPrivateBox({ checked, onChange, several = false, disabled = false, hold, catalog }: KeepPrivateTick & Readonly<{
  disabled?: boolean; catalog: MessageCatalog;
}>) {
  const id = useId();
  const holdKey = hold?.key;
  const holdOn = hold?.on;
  useEffect(() => (holdKey === undefined || holdOn === undefined ? undefined : holdOn(holdKey)), [holdKey, holdOn]);
  return (
    <div className="stack g4" data-private-copy-map-box="">
      <label className="row g8 sm" htmlFor={id} data-private-copy-box="">
        <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} data-private-copy-keep="" />
        <span>{t(catalog, several ? "v4.privateCopy.digs.keepPrivate" : "v4.privateCopy.dig.keepPrivate")}</span>
      </label>
      {checked ? <p className="sm t2" data-private-copy-dig-terms="">{t(catalog, several ? "v4.privateCopy.digs.terms" : "v4.privateCopy.dig.terms")}</p> : null}
    </div>
  );
}
