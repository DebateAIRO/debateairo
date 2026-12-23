import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import ro from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import { Mix, ShadeKey } from "../../apps/ui/components/ui/kit.js";
import { shadesOf } from "../../apps/ui/components/v4/V4PublicPanel.js";
import { howSureSentence, V4TrustBar } from "../../apps/ui/components/v4/V4TrustBar.js";

/*
 * The bar's grey part: the points only an AI of the writer's own company agreed with. It is there only when there are any (every other bar's
 * markup is as before), an all-grey bar is grey and not empty, and the bar's words name the number for a screen reader.
 */

const CATALOG = v4 as Record<string, string>;
const counts = (SURE = 0, SURE_FOR_CASE = 0, STILL_ARGUED = 0, DIDNT_HOLD = 0) => ({ SURE, SURE_FOR_CASE, STILL_ARGUED, DIDNT_HOLD });
const bar = (of: ReturnType<typeof counts>, grey?: number) => renderToStaticMarkup(<V4TrustBar counts={of} sameCompanyAgreed={grey} oneCompany catalog={CATALOG} />);
/** The drawn parts, with their shares, in order. */
const parts = (html: string) => [...html.matchAll(/class="(sh-[a-z]+)[^"]*" style="flex-grow:(\d+)"/gu)].map((part) => [part[1], Number(part[2])]);

describe("the bar's grey part", () => {
  it("one argued point beside four grey ones: a fifth of the bar is argued, and its words name both", () => {
    const html = bar(counts(0, 0, 1), 4);
    expect(parts(html)).toEqual([["sh-same", 4], ["sh-argued", 1]]);
    expect(html).toContain("One point is still argued. 4 checked only by the same company&#x27;s AI");
  });

  it("only grey points: a grey bar, not an empty one; no point at all: an empty one", () => {
    expect(parts(bar(counts(), 3))).toEqual([["sh-same", 3]]);
    expect(bar(counts(), 3)).not.toContain("m4BarEmpty");
    expect(bar(counts())).toContain("m4BarEmpty");
  });

  it("no grey point: the markup of every other bar, unchanged", () => {
    expect(bar(counts(1, 2, 1, 1), 0)).toBe(bar(counts(1, 2, 1, 1)));
    expect(bar(counts(1, 2, 1, 1))).not.toContain("sh-same");
    expect(renderToStaticMarkup(<Mix {...shadesOf({ counts: counts(1, 2, 1, 1) })} />)).toBe(renderToStaticMarkup(<Mix sure={1} cased={2} argued={1} fell={1} />));
  });

  it("the public bar and the key draw it too, the key in the mark's own words and only when it is given", () => {
    expect(parts(renderToStaticMarkup(<Mix {...shadesOf({ counts: counts(0, 1, 2), sameCompanyAgreed: 6 })} />))).toEqual([["sh-case", 1], ["sh-same", 6], ["sh-argued", 2]]);
    const words = { sure: "S", cased: "C", argued: "A", fell: "F" };
    expect(renderToStaticMarkup(<ShadeKey {...words} />)).not.toContain("sh-same");
    expect(renderToStaticMarkup(<ShadeKey {...words} same="G" />)).toContain('<i class="sh-same"></i>G');
    expect(renderToStaticMarkup(<ShadeKey {...words} only={new Set()} same="G" />)).toBe('<p class="key"><span><i class="sh-same"></i>G</span></p>');
    expect(renderToStaticMarkup(<ShadeKey {...words} only={new Set()} />)).toBe("");
  });
});

describe("the number of grey points in Romanian", () => {
  it("one point takes the singular, more take the plural (with no noun after the number, 20 and more read as 2 does)", () => {
    const said = (grey: number) => howSureSentence(counts(0, 0, 1), ro as Record<string, string>, 0, true, grey);
    expect(said(1)).toMatch(/(?:^| )1 verificat doar de un model de IA al aceleiași companii$/u);
    for (const grey of [2, 19, 20, 101]) expect(said(grey)).toMatch(new RegExp(`(?:^| )${String(grey)} verificate doar de un model de IA al aceleiași companii$`, "u"));
  });
});
