// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PublicDebateSchema, type PublicDebateSummary } from "../../packages/contract/src/index.js";
import { PublicDebatesBuffer } from "../../apps/ui/components/DebatesBuffer.js";
import { V4MapTree, type MapPiecesProps } from "../../apps/ui/components/v4/V4MapTree.js";
import { V4Outline } from "../../apps/ui/components/v4/V4Outline.js";
import { V4PathList } from "../../apps/ui/components/v4/V4MapPlace.js";
import { PublicSourceCard } from "../../apps/ui/components/v4/V4PublicSource.js";
import { V4PublicReportPage } from "../../apps/ui/components/v4/V4PublicReportPage.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { PUBLIC_REF, PUBLIC_REF_HOMEWORK, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * The round arrow on a card (kit.cardGo) says "this opens": a click or a tap on it, or on the card's empty area where the whole card is one
 * target, does exactly what the card's own control does (the owner, from the live site: a press on the arrow of the public page's old folded
 * rows did nothing, because the control was the title alone and the arrow sat beside it). Each card keeps one real control for the keyboard and
 * screen readers, and the arrow stays decorative: either the arrow is inside that control (the card is the button or the link), or the control
 * is the card's one `.cardLink`, whose `::after` is stretched over the whole card (the card is positioned) with the card's other controls raised
 * above it. jsdom draws no layout, so these check that structure on every kind of card that shows the arrow, and the CSS that makes it a hit
 * area; the real clicks are checked in a browser (the hand-back of the one-page-map branch lists the pages and widths).
 */
const ROOT = resolve(import.meta.dirname, "../..");
const read = (path: string): string => readFileSync(resolve(ROOT, path), "utf8");
const messages = (locale: string, name: string) => JSON.parse(read(`apps/ui/messages/${locale}/${name}.json`)) as Record<string, string>;
const V4 = messages("en", "v4");
const PUBLIC = messages("en", "public");

/** Every arrow in `root`, with the control a press on it reaches, or why it reaches none. */
function arrowTargets(root: ParentNode): ReadonlyArray<Readonly<{ control: Element | null; why: string }>> {
  return [...root.querySelectorAll(".cardGo")].map((go) => {
    // The arrow is decorative: never a control, never read out.
    if (go.getAttribute("aria-hidden") !== "true" && go.closest("[aria-hidden='true']") === null) return { control: null, why: "the arrow is read out" };
    const own = go.closest("button, a, label");
    if (own !== null) return { control: own, why: "inside its control" };
    const card = go.closest(".card, .rowLink");
    if (card === null) return { control: null, why: "no card around the arrow" };
    const links = [...card.querySelectorAll(".cardLink")];
    if (links.length !== 1) return { control: null, why: `${links.length} stretched controls on the card` };
    return { control: links[0]!, why: "the card's one stretched control" };
  });
}

function expectEveryArrowReachesItsControl(root: ParentNode, kind: string): void {
  const targets = arrowTargets(root);
  expect(targets.length, `${kind}: arrows drawn`).toBeGreaterThan(0);
  for (const target of targets) expect(target.control, `${kind}: ${target.why}`).not.toBeNull();
}

const html = (markup: string): HTMLElement => {
  const host = document.createElement("div");
  host.innerHTML = markup;
  return host;
};

describe("the CSS that makes a stretched control the card's hit area", () => {
  const app = read("apps/ui/app/design/app.css");
  it("positions the card, stretches the control's ::after over it, and raises the card's other controls above it", () => {
    expect(app).toMatch(/\n\.card\{[^}]*position:relative/u);
    expect(app).toMatch(/\.cardLink::after\{content:"";position:absolute;inset:0;border-radius:inherit\}/u);
    expect(app).toMatch(/\.card :is\(button,a,label\):not\(\.cardLink\)\{position:relative;z-index:1\}/u);
    // The arrow and its "Open" words take no press of their own: they are pictures inside the hit area. Their hover movement is a
    // transform, which paints them above the stretched link, so without this a press that began on the link ended on the arrow and
    // opened nothing (the click goes to what the press and the release share).
    expect(app).toMatch(/\.cardGo,\.cardMore\{pointer-events:none\}/u);
    expect(app).not.toMatch(/\.cardGo\{[^}]*position:(?:relative|absolute)/u);
    expect(app).not.toMatch(/\.cardGo\{[^}]*z-index/u);
  });

  it("keeps the strip a lifted card leaves under the pointer, so a pointer resting on the lower edge does not lift and drop it for ever", () => {
    const legal = read("apps/ui/app/design/screens/50-legal.css");
    // The lift is 3 px; the stretch goes 5 px past the card's edge (and its 1 px border), only while the card is hovered.
    expect(app).toMatch(/\.card:hover \.cardLink::after\{bottom:-6px\}/u);
    // The version card is itself the link, so its words hold the strip, and the rule for links in the text leaves its own glide alone.
    expect(legal).toMatch(/\.lg-verC:hover > \.grow::after\{content:"";position:absolute;inset:100% 0 auto;height:6px\}/u);
    expect(legal).toMatch(/\.doc a:not\(\.btn\):not\(\.cardLink\):not\(\.rowLink\):not\(\.card\)\{transition:/u);
  });
});

describe("every card kind that shows the arrow", () => {
  const homework = PublicDebateSchema.parse(seedPublicDebates().find((page) => page.public_ref === PUBLIC_REF_HOMEWORK));
  const { map } = publicMapOf(homework);
  const pieces: MapPiecesProps = { map, digs: [], selected: "root", changed: new Set(), picked: new Set(), onSelect: () => undefined,
    onTogglePick: () => undefined, catalog: V4, locale: "en", readOnly: true };

  it("the map's path cards (the tree): the card is the button", () => {
    const tree = html(renderToStaticMarkup(<V4MapTree {...pieces} />));
    expectEveryArrowReachesItsControl(tree, "tree path card");
    for (const target of arrowTargets(tree)) expect(target.control!.classList.contains("m4MapPath")).toBe(true);
  });

  it("the outline's path rows (a phone and a tablet): the row is the button, and its fold button stands beside it", () => {
    const outline = html(renderToStaticMarkup(<V4Outline {...pieces} />));
    expectEveryArrowReachesItsControl(outline, "outline row");
    for (const target of arrowTargets(outline)) expect(target.control!.classList.contains("m4OutPath")).toBe(true);
  });

  it("the phone's list of paths under the question: the row is the button", () => {
    const list = html(renderToStaticMarkup(<V4PathList map={map} onSelect={() => undefined} catalog={V4} />));
    expectEveryArrowReachesItsControl(list, "phone path row");
  });

  it("the home page's public debates: the question's link is stretched over the card, the vote box raised above it", () => {
    const row: PublicDebateSummary = { public_ref: "33333333-3333-4333-8333-333333333333", author_pseudonym: "Calm Otter", question: "Should cities build more bike lanes?",
      published_at: "2026-10-24T08:00:00.000Z", models: [], verdict: "SUPPORTED", confidence_band: "moderate", vote_count: 999 };
    const list = html(renderToStaticMarkup(
      <PublicDebatesBuffer debates={[row]} catalog={{ ...messages("en", "home"), ...messages("en", "chrome") }} timeCatalog={messages("en", "time")} locale="en"
        cardWords={V4} votes={{ signedIn: true, voted: new Set<string>(), signInHref: "/login" }} />
    ));
    expectEveryArrowReachesItsControl(list, "home public card");
    expect(arrowTargets(list)[0]!.control!.getAttribute("href")).toBe("/public/debate/33333333-3333-4333-8333-333333333333");
  });

  it("a source's card: its site's link is stretched over the card", () => {
    const card = html(renderToStaticMarkup(
      <PublicSourceCard site="example.org" link="https://example.org/a" title="A page" about={null} quote="A quote." date={null} catalog={V4} />
    ));
    expectEveryArrowReachesItsControl(card, "source card");
  });

  it("the report page's earlier versions: each row is the link", () => {
    const first = PublicDebateSchema.parse(seedPublicDebates().find((page) => page.public_ref === PUBLIC_REF));
    const report = first.reports![0]!;
    const page = html(renderToStaticMarkup(
      <V4PublicReportPage debate={{ ...first, reports: [report, { ...report, report_version: 2 }] }} version={null} pdfOffered catalog={V4} publicCatalog={PUBLIC}
        storyLocale="en" locale="en" />
    ));
    expectEveryArrowReachesItsControl(page, "report version row");
  });

  it("every other file that draws the arrow puts it inside its control or beside the card's one stretched control", () => {
    // The kinds not drawn above (they need a signed-in page's reads); each is checked by a click in the browser too.
    const files: Readonly<Record<string, RegExp>> = {
      "apps/ui/components/DebatesBuffer.tsx": /className="cardLink"/u, // the home page's own debates
      "apps/ui/components/v4/V4AllMaps.tsx": /className="cardLink"/u, // "My questions"
      "apps/ui/components/v4/V4MapShelf.tsx": /cardLink a4ShelfCard/u, // the ask page's shelf of maps
      "apps/ui/components/v4/V4NotStarted.tsx": /cardLink a4NotStartedPickUp/u, // the questions not started yet
      "apps/ui/components/v4/V4ReportClient.tsx": /<Link className="cardLink" href=\{mapHref\}/u, // the report's path cards
      "apps/ui/components/legal/LegalBodies.tsx": /className="cardLink grow"/u,
      "apps/ui/components/billing/LegalAcceptGate.tsx": /className="cardLink grow"/u,
      "apps/ui/app/contact/page.tsx": /className="cardLink"/u,
      "apps/ui/app/privacy/page.tsx": /<a className="card tight lg-verC"/u, // the card is the link
      "apps/ui/components/auth/AuthParts.tsx": /className="cardLink"/u,
      "apps/ui/components/billing/SubscriptionControls.tsx": /<a className="rowLink st-inv"/u, // the row is the link
      "apps/ui/components/support/Assistant.tsx": /className="rowLink hp-topic"/u, // each row is the link or the button
      "apps/ui/components/PublicReviewPanel.tsx": /className="cardLink"/u,
      "apps/ui/components/PublicationReviewsPanel.tsx": /className="cardLink"/u
    };
    for (const [file, control] of Object.entries(files)) expect(read(file), file).toMatch(control);
  });
});
