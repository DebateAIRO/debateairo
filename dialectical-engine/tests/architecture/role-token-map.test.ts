import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DESIGN provenance, never derived from the shipped bindings:
 * - design-document-original.html:388:
 *   `accentsFor(dk) = { pro: t.pro, con: t.con, reasoning: dk ? '#C8A055' : '#3D5A80' }`
 * - design-document-text.txt:575: "gold is reserved for reasoning & verdict."
 * Token family roles come from architecture/token-inventory.md:111-211. In
 * particular, Terracotta reasoning is slate `--reasoning-*`, never `--gold-*`.
 */

const paths = {
  page: "apps/ui/app/debate/[id]/DebatePageClient.tsx",
  guide: "apps/ui/components/GuideModal.tsx",
  map: "apps/ui/components/DebateMap.tsx",
  canvas: "apps/ui/components/DebateCanvas.tsx",
  models: "apps/ui/components/ModelPresentation.tsx",
  presentation: "apps/ui/lib/debatePresentation.ts",
  scrutiny: "apps/ui/lib/scrutiny.ts",
  synthesis: "apps/ui/components/SynthesisPanel.tsx",
  // The redesigned classic page draws its sides with the design's classes (build/app/screens/15-classic.js).
  classicCss: "apps/ui/app/design/screens/15-classic.css"
} as const;

type SourceName = keyof typeof paths;
type RoleExpectation = {
  surface: string;
  role: string;
  actual: string;
  family: RegExp;
};

type LocalizedAnchor = Readonly<{
  catalog: "debateViews" | "debateDrawers";
  key: string;
  english: string;
}>;

const sources = Object.fromEntries(
  Object.entries(paths).map(([name, path]) => [name, readFileSync(resolve(process.cwd(), path), "utf8")])
) as Record<SourceName, string>;

const englishCatalogs = {
  debateViews: JSON.parse(
    readFileSync(resolve(process.cwd(), "apps/ui/messages/en/debateViews.json"), "utf8")
  ) as Readonly<Record<string, string>>,
  debateDrawers: JSON.parse(
    readFileSync(resolve(process.cwd(), "apps/ui/messages/en/debateDrawers.json"), "utf8")
  ) as Readonly<Record<string, string>>
} as const;

const localizedAnchors: Readonly<Record<string, LocalizedAnchor>> = {
  "DebateMap Supports legend": {
    catalog: "debateViews",
    key: "debateViews.supports",
    english: "Supports"
  },
  "DebateMap Opposes legend": {
    catalog: "debateViews",
    key: "debateViews.opposes",
    english: "Opposes"
  }
};

function capturedToken(source: SourceName, pattern: RegExp): string {
  return sources[source].match(pattern)?.[1] ?? "<unbound>";
}

function objectAt(source: SourceName, anchor: string): string {
  const text = sources[source];
  const anchorAt = text.indexOf(anchor);
  if (anchorAt === -1) return "";
  const start = text.lastIndexOf("{", anchorAt + anchor.length);
  const end = text.indexOf("\n  }", anchorAt);
  return start === -1 || end === -1 ? "" : text.slice(start, end + 4);
}

function objectToken(source: SourceName, anchor: string, property: string): string {
  const match = objectAt(source, anchor).match(new RegExp(`\\b${property}:\\s*"var\\((--[\\w-]+)\\)"`));
  return match?.[1] ?? "<unbound>";
}

function expectRole({ surface, role, actual, family }: RoleExpectation): void {
  const localizedAnchor = localizedAnchors[surface];
  if (localizedAnchor !== undefined) {
    expect(
      englishCatalogs[localizedAnchor.catalog][localizedAnchor.key],
      `${localizedAnchor.key} English catalogue value`
    ).toBe(localizedAnchor.english);
  }
  if (!family.test(actual)) {
    throw new Error(`${surface}: expected role ${role}, but actually binds ${actual}`);
  }
}

const roles = {
  pro: /^--pro(?:$|-)/,
  con: /^--con(?:$|-)/,
  reasoning: /^--reasoning(?:$|-)/,
  agree: /^--agree(?:$|-)/,
  dispute: /^--dispute(?:$|-)/,
  generation: /^--gen(?:$|-)/,
  uncertainty: /^--score-uncertainty(?:$|-)/,
  strength: /^--score-strength(?:$|-)/,
  stateSurface: /^--surface-sunken$/,
  goldVerdict: /^--gold(?:$|-)/
} as const;

const expected: RoleExpectation[] = [
  // The redesign (28 Nov 2026, build/app/screens/15-classic.js `map`) draws the Map as boxes, not a sunburst: the
  // arcs and the hub are gone, a box's side is its class (for, con) coloured in app/design/screens/15-classic.css,
  // and only the legend's two marks are bound in the component.
  {
    surface: "DebateMap Supports legend",
    role: "pro stance",
    actual: capturedToken("map", /<i style=\{\{ background: "var\((--[\w-]+)\)" \}\} \/>\{t\(catalog, "debateViews\.supports"\)\}/),
    family: roles.pro
  },
  {
    surface: "DebateMap Opposes legend",
    role: "con stance",
    actual: capturedToken("map", /<i style=\{\{ background: "var\((--[\w-]+)\)" \}\} \/>\{t\(catalog, "debateViews\.opposes"\)\}/),
    family: roles.con
  },
  // The redesign (28 Nov 2026, 15-classic.js `tree`): the canvas's cards are the design's tree, a card's side is its class
  // (for, con) and 15-classic.css colours it; the stance tabs, the state card's ground, the review marks, the guide's icon
  // tiles and the adaptive-depth meter no longer bind a token inline (the guide's tiles are the kit's Tile, the review and
  // depth marks the design's tags), so those rows have no binding left to check.
  {
    surface: "DebateCanvas pro side",
    role: "pro stance",
    actual: /role === "pro" \? "for"/.test(sources.canvas)
      ? capturedToken("classicCss", /\.cl-tree li\.for::before[^{]*\{color:var\((--[\w-]+)\)\}/)
      : "<unbound>",
    family: roles.pro
  },
  {
    surface: "DebateCanvas con side",
    role: "con stance",
    actual: /role === "con" \? "con"/.test(sources.canvas)
      ? capturedToken("classicCss", /\.cl-tree li\.con::before[^{]*\{color:var\((--[\w-]+)\)\}/)
      : "<unbound>",
    family: roles.con
  },
  {
    surface: "Classic map pro cell",
    role: "pro stance",
    actual: capturedToken("classicCss", /\.cl-cell\.for\{border-color:var\((--[\w-]+)\)/),
    family: roles.pro
  },
  {
    surface: "Classic map con cell",
    role: "con stance",
    actual: capturedToken("classicCss", /\.cl-cell\.con\{border-color:var\((--[\w-]+)\)/),
    family: roles.con
  }
  // The synthesis verdict label's gold (the old `.synthCardLabel.verdict` in app/globals.css) is gone with the redesign: the
  // classic page's answer is the design's dark slab (15-classic.js, `slab cl-ans`), with no label of its own, and the
  // design's palette has no gold (app/design/tokens.css). Gold stays reserved: no surface below may bind it.
];

for (const [palette, family, role] of [
  ["pro", roles.pro, "pro stance"],
  ["con", roles.con, "con stance"]
] as const) {
  for (const property of ["text", "bg", "border", "line"] as const) {
    expected.push({
      surface: `ROLE_PALETTES.${palette}.${property}`,
      role,
      actual: objectToken("presentation", `  ${palette}: {`, property),
      family
    });
  }
}

for (const [tier, family, role] of [
  ["working", roles.reasoning, "reasoning scrutiny"],
  ["contested", roles.dispute, "disputed scrutiny"],
  ["strengthened", roles.agree, "agreed scrutiny"]
] as const) {
  for (const property of ["color", "bg", "text"] as const) {
    expected.push({
      surface: `scrutiny ${tier}.${property}`,
      role,
      actual: objectToken("scrutiny", `  ${tier}: {`, property),
      family
    });
  }
}

// `refuted` is deliberately not blessed by this role oracle: its current
// contested/refuted collision is the ARCH-owned exception t_41f2950f. The
// six-pair distinctness matrix, not this family map, owns that correction.
for (const [maker, token] of [
  ["anthropic", "--m-claude"],
  ["openai", "--m-gpt"],
  ["google", "--m-gemini"],
  ["xai", "--m-grok"],
  ["alibaba", "--m-qwen"]
] as const) {
  expected.push({
    surface: `model identity ${maker}`,
    role: `model identity ${token}`,
    actual: capturedToken("models", new RegExp(`case "${maker}":\\s+return "var\\((--[\\w-]+)\\)"`)),
    family: new RegExp(`^${token}$`)
  });
}
expected.push({
  surface: "model identity fallback",
  role: "model identity --m-default",
  actual: capturedToken("models", /default:\s+return "var\((--[\w-]+)\)"/),
  family: /^--m-default$/
});

describe("R2-C1 design-derived role to token-family oracle", () => {
  it.each(expected)("$surface binds its $role role", (row) => {
    // PROPERTY: a surface may retoken within its role family, but rebinding it
    // to another legal family's token is a semantic regression.
    expectRole(row);
  });

  it("reserves raw gold bindings for named verdict/reasoning treatments", () => {
    // PROPERTY: generic T1 chrome cannot couple itself to raw gold merely
    // because another role currently resolves to the same bytes.
    for (const sourceName of ["page", "guide", "map", "canvas", "models", "presentation", "scrutiny", "synthesis"] as const) {
      const lines = sources[sourceName].split("\n");
      lines.forEach((line, index) => {
        for (const match of line.matchAll(/var\((--gold[\w-]*)\)/g)) {
          throw new Error(
            `${paths[sourceName]}:${index + 1}: expected role non-gold T1 surface ` +
            `(gold is reserved for reasoning/verdict), but actually binds ${match[1]}`
          );
        }
      });
    }
  });
});
