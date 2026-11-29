import type { ReactNode } from "react";

/*
 * The staff pages (the redesign's 60-staff screens). Their stylesheet (app/design/screens/60-staff.css) carries a few rules
 * written for the staff screens' shared parts (a panel's edge folds, a fold body's inset, a list row's current mark); every
 * page loads every screen stylesheet, so those rules are scoped to this wrapper and reach no other page. The wrapper
 * itself draws no box (display: contents), so the page's own column is laid out as before.
 */
export default function StaffLayout({ children }: { children: ReactNode }) {
  return <div className="sf-scope">{children}</div>;
}
