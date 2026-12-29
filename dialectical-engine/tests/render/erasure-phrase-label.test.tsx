// The words to type before an account is deleted stand out in their sentence (V 2026-12-29): in quote marks, and in a
// <strong> of their own that the Settings stylesheet paints bold and red. Both places that ask for the phrase draw it.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ErasurePhraseLabel } from "../../apps/ui/components/AccountErasureControls.js";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";

const read = (path: string) => readFileSync(resolve(process.cwd(), "apps/ui", path), "utf8");
const QUOTED = /[“„«»”「‘״]\u00a0?<strong>([^<]+)<\/strong>\u00a0?[”“»«」’״]/u;

describe("the phrase to type before an account is deleted", () => {
  it.each(LOCALES.map(({ code }) => code))("%s: stands in quote marks, in a strong of its own", (code) => {
    const catalog = JSON.parse(read(`messages/${code}/settings.json`)) as Record<string, string>;
    const phrase = catalog["settings.erasure.confirmationPhrase"]!;
    const html = renderToStaticMarkup(<ErasurePhraseLabel catalog={catalog} />);
    expect(QUOTED.exec(html)?.[1]).toBe(phrase);
    expect(html.replace(/<\/?strong>/gu, "")).toBe(catalog["settings.erasure.typeConfirmation"]!.replace("{confirmation}", phrase));
  });

  it("is bold and red, in Settings and after a provider check alike", () => {
    expect(read("app/design/screens/40-settings.css")).toContain(".st-phrase .label strong{font-weight:700;color:var(--bad)}");
    for (const file of ["components/AccountErasureControls.tsx", "components/auth/SecurityActionResume.tsx"]) {
      expect(read(file)).toMatch(/st-phrase"[\s\S]{0,300}<ErasurePhraseLabel catalog=/u);
    }
  });
});
