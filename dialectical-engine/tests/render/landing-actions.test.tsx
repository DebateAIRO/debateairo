// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { LandingTwice } from "../../apps/ui/components/landing/LandingTwice";
import { catalogLocale, OFFERED_LOCALE_PREFERENCES } from "../../apps/ui/lib/i18n/locales";

const styles = document.createElement("style");
beforeAll(() => {
  styles.textContent = ["landing", "landing-replay"]
    .map(name => readFileSync(`apps/ui/app/design/screens/${name}.css`, "utf8")).join("\n");
  document.head.append(styles);
});
afterAll(() => styles.remove());

// jsdom can check the actual CSS rules and translated markup, but does not measure pixel geometry.
it("only adds the duplicate header action at desktop widths", () => {
  const active = [...styles.sheet!.cssRules].flatMap(rule => {
    const media = rule instanceof CSSMediaRule ? rule : null;
    return [...(media?.cssRules ?? [rule])].flatMap(child =>
      child instanceof CSSStyleRule && child.selectorText.endsWith(".navCta") && child.style.display
        ? [[media?.conditionText.replace(/\s/g, "") ?? "base", child.style.display]]
        : []);
  });
  expect(active).toEqual([["base", "none"], ["(min-width:960px)", "inline-flex"]]);
});

it.each(OFFERED_LOCALE_PREFERENCES)("keeps both comparison actions wrappable in $code", ({ code }) => {
  const catalog = JSON.parse(readFileSync(`apps/ui/messages/${catalogLocale(code)}/billing.json`, "utf8"));
  const root = document.createElement("div");
  root.className = "de";
  root.innerHTML = renderToStaticMarkup(<LandingTwice catalog={catalog} locale={code} plansHref="#pricing" billingOn />);
  document.body.append(root);
  try {
    for (const tier of ["free", "paid"]) {
      const link = root.querySelector(`[data-twice="${tier}"] > a`)!;
      expect(link.textContent).toBe(catalog[`billing.twice.${tier}.cta`]);
      const css = getComputedStyle(link);
      expect(css.whiteSpace).toBe("normal");
      expect(css.maxWidth).toBe("100%");
      expect(css.minHeight).toBe("44px");
      expect(css.height).toBe("auto");
    }
  } finally {
    root.remove();
  }
});
