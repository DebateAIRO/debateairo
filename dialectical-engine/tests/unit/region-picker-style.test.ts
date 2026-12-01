import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chamberTokenNames, declaredTokenNames } from "../support/tokenContract.js";

/*
 * The region picker's look (components/RegionField.tsx). Until the redesign it had its own delimited block in
 * app/globals.css. Now it is the design's kit (build/app/screens/30-auth.js `region`): the trigger is the kit's select
 * (`.select.au-sel` in a `.selWrap`), the list is the kit's popover (`.pop`), and the few rules of its own (a search,
 * then one scrolling list of every country) sit in the sign-in screens' sheet, app/design/screens/30-auth.css,
 * where the plans page's place form (45-plans.css) restyles it in its own row. What the old contract guarded still
 * holds and is pinned here: every colour comes from a token both themes define, no literal colour and no inline style,
 * the list sits over the page under the trigger, a picked and the active country are marked, the search stays put while
 * the list scrolls, long names never push the field wider, and every control the keyboard reaches keeps the focus ring.
 */
const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");
const kit = strip(readFileSync("apps/ui/app/design/app.css", "utf8"));
const auth = strip(readFileSync("apps/ui/app/design/screens/30-auth.css", "utf8"));
const plans = strip(readFileSync("apps/ui/app/design/screens/45-plans.css", "utf8"));
const component = readFileSync("apps/ui/components/RegionField.tsx", "utf8");

/** Every rule (with its selector) in a sheet that names one of the picker's classes. */
function pickerRules(css: string): string[] {
  return [...css.matchAll(/(?:^|[{}])\s*([^{}@]+)\{([^{}]*)\}/g)]
    .map((match) => `${match[1]!.trim()}{${match[2]!}}`)
    .filter((rule) => /\.(?:au-region|au-sel|au-flagE|au-state|region[A-Z])/.test(rule.slice(0, rule.indexOf("{"))));
}

/** The declarations of the rule whose selector list is exactly `selector`. */
function body(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[{}\\s])${escaped}\\{([^}]*)\\}`).exec(css);
  expect(match, `${selector} has a rule`).not.toBeNull();
  return match![1]!;
}

const own = [...pickerRules(auth), ...pickerRules(plans)];

describe("region picker CSS contract", () => {
  it("F1 draws the picker with the design's kit, plus a short block of its own on the sign-in screens' sheet", () => {
    expect(component).toContain('className="select au-sel regionTrigger"');
    expect(component).toContain('<span className="selWrap regionPicker">');
    expect(component).toContain('className="pop au-regionPop regionPopover"');
    expect(pickerRules(auth).length).toBeGreaterThan(0);
    // No other sheet of the design restyles the picker (the plans page's place form is the one deliberate exception).
    expect(pickerRules(kit)).toEqual([]);
  });

  it("F2 resolves every used token in both themes", () => {
    const light = new Set(declaredTokenNames());
    const dark = new Set(chamberTokenNames());
    const everywhere = readFileSync("apps/ui/app/design/tokens.css", "utf8") + readFileSync("apps/ui/app/design/app.css", "utf8");
    const tokens = [...new Set(own.flatMap((rule) => [...rule.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1]!)))];
    expect(tokens.length).toBeGreaterThan(0);
    for (const token of tokens) {
      expect(everywhere, `${token} is declared`).toMatch(new RegExp(`${token}\\s*:`));
      // A theme colour (one of the light palette's) is redefined for the dark theme too.
      if (light.has(token)) expect(dark.has(token), `chamber ${token}`).toBe(true);
    }
  });

  it("F3 keeps colour literals and inline styles out of the field", () => {
    for (const source of [own.join("\n"), component]) {
      expect(source).not.toMatch(/#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?\b/);
      expect(source).not.toMatch(/rgba?\(/);
    }
    expect(component).not.toMatch(/\bstyle\s*=/);
  });

  it("F4 opens the list over the page under the trigger, the search over one scrolling column, picked and active marked", () => {
    // The trigger is the kit's select: its border, its surface, and the bad state's colour.
    expect(body(kit, ".input,.select,.textarea")).toContain("border:1px solid var(--line-strong)");
    expect(body(kit, ".input,.select,.textarea")).toContain("background:var(--surface)");
    expect(body(kit, ".field.bad .input,.field.bad .select,.field.bad .textarea")).toContain("border-color:var(--bad)");
    expect(component).toContain('className={value.usState === "" ? "field bad au-state regionState" : "field au-state regionState"}');
    // The list: the kit's popover, raised over the page, right under the trigger and as wide as it.
    expect(body(kit, ".pop")).toMatch(/position:absolute;z-index:45;/);
    expect(body(kit, ".pop")).toContain("background:var(--surface)");
    expect(body(kit, ".pop")).toContain("box-shadow:var(--shadow)");
    expect(body(auth, ".au-regionPop")).toContain("top:calc(100% + 6px);left:0;right:0");
    // The popover holds still and only the list scrolls, so the search stays in view.
    expect(body(auth, ".au-regionPop")).toContain("overflow:hidden");
    expect(body(auth, ".au-regionSearch")).toContain("flex:none");
    expect(body(auth, ".au-regionList")).toContain("overflow-y:auto");
    expect(body(auth, ".au-regionList")).toContain("min-height:0");
    expect(component).toContain('className="input au-regionQuery regionQuery"');
    // The active country (where Enter lands) is raised, as the kit's hover is.
    expect(body(auth, '.au-regionPop .regionCountry[data-active="true"]')).toBe("background:var(--raised)");
    // The picked country: a raised row in bold, and the tick only on it.
    expect(body(auth, '.au-regionPop .regionCountry[aria-selected="true"]')).toBe("background:var(--raised);font-weight:600");
    expect(component).toContain("aria-selected={code === value.country}");
    expect(component).toContain("{code === value.country ? <I.tick className=\"ic\" /> : null}");
  });

  it("F6 long names never push the field wider", () => {
    expect(auth).toMatch(/(?:^|[{}\s])\.au-sel\{min-width:0\}/);
    for (const selector of [".au-sel .regionName", ".au-regionPop .regionCountry .regionCellName"]) {
      expect(body(auth, selector), selector).toBe("min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap");
    }
    expect(body(auth, ".au-regionPop .regionCountry")).toBe("min-width:0;flex:none");
  });

  it("F5 gives each keyboard control the shared focus ring", () => {
    // The trigger is the kit's select (its own ring), the search is the kit's input (its own ring); the countries are the
    // popover's buttons, which keep the kit's default ring: no rule of the picker's takes it away.
    expect(body(kit, ".input:focus-visible,.select:focus-visible,.textarea:focus-visible")).toContain("outline:2px solid var(--pro)");
    expect(body(kit, ":focus-visible")).toContain("outline:2px solid var(--pro)");
    expect(body(kit, ".input:focus-visible,.select:focus-visible,.textarea:focus-visible")).toContain("outline:2px solid var(--pro)");
    expect(component).toMatch(/<button\s+type="button"\s+role="option"\s+aria-selected=\{[^}]*\}\s+className="regionCountry"/);
    for (const rule of own) expect(rule, rule).not.toMatch(/outline\s*:\s*(?:none|0)\b/);
  });
});
