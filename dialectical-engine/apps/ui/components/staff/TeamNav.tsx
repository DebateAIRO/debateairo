"use client";

/*
 * "On this page" on the Team page (60-staff.js `nav`): one link per group the page shows now, in the page's order, and a
 * knot of ink at the one the reader is at. The groups come from several panels, and each shows only when the server lets
 * this account read it, so the list follows the column: every group there is marked `data-nav-section`.
 */
import { useEffect, useState, type JSX, type RefObject } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { tm } from "./StaffParts";

/** What each group is called here: the group's own title, or the shorter name the design gives it. */
const NAMES: Readonly<Record<string, string>> = {
  access: "misc.staff.yourAccess", members: "staff.members", emergency: "staff.emergency", audit: "staff.audit", limit: "staff.teamLimit.title",
  quotas: "staff.teamAllowance.title", buyers: "misc.staff.whoMayBuy", recovery: "staff.recoveryPermits.title", reports: "staff.publicReports.title",
  debates: "staff.publicReview.title"
};

export function TeamNav({ column, catalog }: { column: RefObject<HTMLDivElement | null>; catalog: MessageCatalog }): JSX.Element {
  const [ids, setIds] = useState<readonly string[]>([]);
  const [on, setOn] = useState<string | null>(null);
  useEffect(() => {
    const host = column.current;
    if (host === null) return;
    const read = (): void => {
      const next = [...host.querySelectorAll<HTMLElement>("[data-nav-section]")].map((section) => section.dataset.navSection ?? "").filter((id) => id in NAMES);
      setIds((current) => current.length === next.length && current.every((id, index) => id === next[index]) ? current : next);
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(host, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [column]);
  useEffect(() => {
    if (ids.length === 0) return;
    let frame = 0;
    // The group the reader is at: the last one whose top has passed a third of the window.
    const place = (): void => {
      frame = 0;
      const line = window.innerHeight / 3;
      let at = ids[0]!;
      for (const id of ids) {
        const section = document.getElementById(`sf-${id}`);
        if (section !== null && section.getBoundingClientRect().top <= line) at = id;
      }
      setOn(at);
    };
    const ask = (): void => { if (frame === 0) frame = requestAnimationFrame(place); };
    place();
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask, { passive: true });
    return () => { window.removeEventListener("scroll", ask); window.removeEventListener("resize", ask); if (frame !== 0) cancelAnimationFrame(frame); };
  }, [ids]);
  const label = tm(catalog, "misc.staff.onThisPage");
  return (
    <nav className="sf-nav" aria-label={label}>
      <p className="menuLbl">{label}</p>
      <div className="menu">{ids.map((id) => {
        const key = NAMES[id]!;
        const current = id === (on ?? ids[0]);
        return <a key={id} href={`#sf-${id}`} className={current ? "on" : undefined} aria-current={current ? "true" : undefined}>{key.startsWith("misc.") ? tm(catalog, key) : t(catalog, key)}</a>;
      })}</div>
    </nav>
  );
}
