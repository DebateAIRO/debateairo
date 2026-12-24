import { useRef, useState, type ReactNode } from "react";
import type { StartMenu, StartStepRoom } from "../../packages/contract/src/index.js";
import { V4StartFullChoice, type StartFullRequest, type StartShare } from "../../apps/ui/components/v4/V4StartCard.js";
import { V4StartMore } from "../../apps/ui/components/v4/V4StartMore.js";
import type { StartPlanProps } from "../../apps/ui/components/v4/V4StartRow.js";
import { V4StartList } from "../../apps/ui/components/v4/V4StartRow.js";
import { V4StartSuggest } from "../../apps/ui/components/v4/V4StartSuggest.js";
import { pathPlanReduce, type PathPlan, type PathPlanAction } from "../../apps/ui/lib/v4/pathPlan.js";

/*
 * The list with ⋯ menus and the pile, the one-tap suggestions, "more to explore" and the full list's choice, together as the
 * choosing card held them before the ticked list took their place there. A dig still uses the list; the others are on no page
 * and keep their tests here until they are taken out of the code. The plan is the real one.
 */
export type StartOldPartsProps = Readonly<{
  initial: PathPlan;
  menu: StartMenu;
  widths: StartStepRoom["widths"] | null;
  /** Look wider's share. */
  wider: StartShare | null;
  catalog: Record<string, string>;
  /** Every action, in order, and the plan after it. */
  onAction(action: PathPlanAction, plan: PathPlan): void;
  /** Hands out a way to change the plan from outside, as the hook does. */
  onReady?(change: (next: (plan: PathPlan) => PathPlan) => void): void;
}>;

export function StartOldParts({ initial, menu, widths, wider, catalog, onAction, onReady }: StartOldPartsProps) {
  const [plan, setPlan] = useState(initial);
  const now = useRef(initial);
  const set = (next: PathPlan): void => {
    now.current = next;
    setPlan(next);
  };
  onReady?.((next) => set(next(now.current)));
  const dispatch = (action: PathPlanAction) => {
    const result = pathPlanReduce(now.current, action);
    set(result.plan);
    onAction(action, result.plan);
    return result.refusal;
  };
  const parts: StartPlanProps = { plan, catalog, locale: "en", dispatch, onRefusal: () => undefined, share: null, narrow: false, ticks: true };
  const fullChoice = (request: StartFullRequest): ReactNode => (
    <V4StartFullChoice plan={plan} widths={widths} catalog={catalog} wider={wider} send={dispatch} request={request} />
  );
  return (
    <section className="a4StartCard">
      <V4StartSuggest {...parts} />
      <V4StartList {...parts} />
      <V4StartMore {...parts} angles={menu.angles} fullChoice={fullChoice} />
    </section>
  );
}
