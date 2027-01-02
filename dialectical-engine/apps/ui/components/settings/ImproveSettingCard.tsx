"use client";

import { useEffect, useState } from "react";
import type { ContractClient, ImproveSetting } from "@debateai/contract";
import { contractClient, holdsNoSession } from "@/lib/contractClient";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import type { LocaleCode } from "@/lib/i18n/locales";
import { Note } from "@/components/ui/kit";
import { Sec } from "@/components/settings/SettingsFrame";
import { useOwnTimeZone, useSeed, type Seed } from "@/lib/firstScreenSeed";

/** The section's id on the Settings page, and in its list of sections. */
export const IMPROVE_SECTION = "improve";

type Offered = Extract<ImproveSetting, { offered: true }>;

/**
 * Settings → "Help us improve" (migration 0235): whether our team may look at how the AIs worked on the person's private debates,
 * to find faults and make the answers better. On unless they turn it off here; they can turn it on again. It says on, or off since
 * when, and nothing about whether anyone looked.
 *
 * Drawn only while the server offers the reading, and only for a person it is about: the server says so (they turned it off once,
 * or own a debate not asked on Free), or the page knows their plan is a paid one now (`paidPlan`, from the plan's usage reading).
 * Otherwise (not offered, a failed read, no session) the section is not drawn at all, and `onShown(false)` keeps it out of the
 * page's list of sections.
 *
 * `seed`: the setting as the page's server read it (lib/accountFirstScreen.ts). With it the section is in the page from
 * the first look; without it the section was put in between Privacy and Export once its read answered, and its entry
 * into the list at the side, pushing both down.
 */
export function ImproveSettingCard({ catalog, locale, client = contractClient, paidPlan = false, onShown, seed }: {
  catalog: MessageCatalog;
  locale: LocaleCode;
  client?: Pick<ContractClient, "readImproveSetting" | "turnOffImproveSetting" | "turnOnImproveSetting">;
  /** The plan the page's usage reading names is a paid one. */
  paidPlan?: boolean;
  onShown?: (shown: boolean) => void;
  seed?: Seed<ImproveSetting> | undefined;
}) {
  const first = useSeed(seed, "improve");
  const [state, setState] = useState<Offered | null>(first.value?.offered === true ? first.value : null);
  const ownZone = useOwnTimeZone();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    // The server's read of this visit is the first read.
    if (first.fresh) return () => { active = false; };
    if (holdsNoSession()) { setState(null); return () => { active = false; }; }
    // A client that cannot read it, a refusal or a failure all leave the section out.
    void Promise.resolve().then(() => client.readImproveSetting()).then(
      (read) => { if (active) setState(read.offered ? read : null); },
      () => { if (active) setState(null); }
    );
    return () => { active = false; };
  }, [client, first.fresh]);

  const visible = state !== null && (state.shown || paidPlan);
  useEffect(() => { onShown?.(visible); }, [visible, onShown]);
  if (!visible) return null;

  const on = state.state === "on";
  const change = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const after = on ? await client.turnOffImproveSetting() : await client.turnOnImproveSetting();
      setState(after.offered ? after : null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sec id={IMPROVE_SECTION} title={t(catalog, "settings.improve.title")} icon="help" kind="tell" headingId="improve-heading">
      <p className="t2 read" id="improve-text">{t(catalog, "settings.improve.text")}</p>
      {/* The day is the reader's own; in the page the server draws it is UTC's, until the browser has taken the page over. */}
      <p className="t2" role="status" id="improve-state" data-improve={state.state} suppressHydrationWarning>
        {on || state.off_since === null ? t(catalog, "settings.improve.on")
          : t(catalog, "settings.improve.offSince", { date: formatDate(locale, state.off_since, { dateStyle: "long", ...(ownZone ? {} : { timeZone: "UTC" }) }) })}
      </p>
      <div className="row">
        {/* A button that says what it does, like the other switches of Settings; the heading and the state describe it. */}
        <button type="button" className={busy ? "btn out off" : "btn out"} aria-describedby="improve-heading improve-state"
          disabled={busy} onClick={() => { void change(); }}>
          {on ? t(catalog, "settings.improve.turnOff") : t(catalog, "settings.improve.turnOn")}
        </button>
      </div>
      {failed ? <Note kind="bad" role="status">{t(catalog, "settings.improve.failed")}</Note> : null}
    </Sec>
  );
}
