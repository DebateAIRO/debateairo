import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
// @ts-expect-error jsdom is a runtime test dependency without root-level declarations.
import { JSDOM } from "jsdom";
// @ts-expect-error React is provided by the UI workspace, outside the root declaration graph.
import { act, createElement } from "react";
// @ts-expect-error React DOM is provided by the UI workspace, outside the root declaration graph.
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

/*
 * The redesign's two themes (build/app/app.css, build/landing/hero.css): the colour tokens live in app/design/tokens.css
 * (and the few the design's app.css adds), the light theme on :root, the dark one on :root[data-mode="chamber"] and, with
 * no theme kept, under prefers-color-scheme: dark. The mode names and the storage key are the app's own.
 */
type Mode = "terracotta" | "chamber";
type TokenName = `--${string}`;

type TokenContractModule = {
  styledDocument: () => { window: Window; document: Document };
  tokenValue: (win: Window, name: TokenName, mode?: Mode) => string;
  declaredTokenNames: () => readonly string[];
  chamberTokenNames: () => readonly string[];
  systemDarkTokenNames: () => readonly string[];
  tokenBlock: (selector: string) => Readonly<Record<string, string>>;
};

type ContrastModule = {
  relativeLuminance: (hex: string) => number;
  contrastRatio: (a: string, b: string) => number;
  worstRatios: (
    tokens: Readonly<Record<string, string>>,
    surfaces: readonly string[]
  ) => ReadonlyArray<{ token: string; surface: string; ratio: number }>;
};

type ModeToggleModule = {
  ModeToggle: () => ReturnType<typeof createElement>;
};

type I18nProviderModule = {
  I18nProvider: (props: {
    locale: "en";
    catalog: Readonly<Record<string, string>>;
    children?: ReturnType<typeof createElement>;
  }) => ReturnType<typeof createElement>;
};

const root = process.cwd();
const tokensPath = resolve(root, "apps/ui/app/design/tokens.css");
const basePath = resolve(root, "apps/ui/app/design/base.css");
const shellPath = resolve(root, "apps/ui/app/design/shell.css");
const layoutPath = resolve(root, "apps/ui/app/layout.tsx");
const modeTogglePath = resolve(root, "apps/ui/components/ModeToggle.tsx");
const presentationPath = resolve(root, "apps/ui/lib/debatePresentation.ts");
const tokenSupportPath = resolve(root, "tests/support/tokenContract.ts");
const contrastSupportPath = resolve(root, "tests/support/contrast.ts");

/** The light theme's colours (tokens.css :root), as the design gives them. */
const TERRACOTTA = {
  "--bg": "#F3F5F9", "--surface": "#FFFFFF", "--raised": "#EEF1F6",
  "--ink": "#121826", "--text-2": "#4A5468", "--muted": "#5E6779",
  "--line": "#E3E7EF", "--line-strong": "#D3D9E4",
  "--pro": "#2350D8", "--pro-bg": "#E5EAFA",
  "--con": "#E8701A", "--con-text": "#A84B05", "--con-bg": "#FCEEE4",
  "--cta": "#FF8A2A", "--on-cta": "#121826",
  "--shine": "#FFFFFF"
} as const satisfies Readonly<Record<TokenName, string>>;

/** The dark theme's colours (tokens.css :root[data-mode="chamber"]). */
const CHAMBER = {
  "--bg": "#0E131D", "--surface": "#171E2B", "--raised": "#232C3C",
  "--ink": "#EEF2F8", "--text-2": "#A7B1C2", "--muted": "#8B95A8",
  "--line": "#263042", "--line-strong": "#34405A",
  "--pro": "#7C9DFF", "--pro-bg": "#27324D",
  "--con": "#FF9A45", "--con-text": "#FF9A45", "--con-bg": "#3C322F",
  "--cta": "#FF9A45", "--on-cta": "#0E131D",
  "--shine": "#FFD6A8"
} as const satisfies Readonly<Record<TokenName, string>>;

/** Words: every one clears 4.5:1 on every surface it is drawn on, in both themes. */
const TEXT_TOKENS = ["--ink", "--text-2", "--muted", "--pro", "--con-text"] as const;
/** The focus ring (app.css :focus-visible): 3:1 against every surface (WCAG 1.4.11, 2.4.13). */
const LINE_TOKENS = ["--pro"] as const;
const SURFACE_TOKENS = ["--bg", "--surface", "--raised"] as const;
/** A word on its own tint, and a button's words on its fill: 4.5:1. */
const PAIRS = [["--pro", "--pro-bg"], ["--con-text", "--con-bg"], ["--on-cta", "--cta"], ["--surface", "--ink"]] as const;

async function tokenContract(): Promise<TokenContractModule> {
  expect(existsSync(tokenSupportPath), "tests/support/tokenContract.ts exists").toBe(true);
  return vi.importActual<TokenContractModule>("../support/tokenContract.js");
}

async function contrastContract(): Promise<ContrastModule> {
  expect(existsSync(contrastSupportPath), "tests/support/contrast.ts exists").toBe(true);
  return vi.importActual<ContrastModule>("../support/contrast.js");
}

/** A 1-indexed, inclusive line interval. */
export type LineRange = readonly [start: number, end: number];

/**
 * The token blocks of a stylesheet (every block that declares custom properties and nothing else), located by syntax.
 * Throws if a block is unclosed: a boundary the guard cannot find is a broken guard, and a broken guard must stop the run.
 */
function tokenBlockRanges(css: string): readonly LineRange[] {
  const lines = css.split("\n");
  const ranges: LineRange[] = [];
  for (const [index, line] of lines.entries()) {
    if (!/^\s*:root[^{]*\{\s*$/.test(line)) continue;
    const end = lines.findIndex((next, at) => at > index && /^\s*\}/.test(next));
    if (end === -1) throw new Error(`token block at line ${index + 1} is not closed`);
    ranges.push([index + 1, end + 1]);
  }
  if (ranges.length === 0) throw new Error("no token block found");
  return ranges;
}

const isInsideTokenBlocks = (n: number, ranges: readonly LineRange[]): boolean =>
  ranges.some(([start, end]) => n >= start && n <= end);

describe("T9-C3 token contract (the redesign's tokens)", () => {
  it("declares the complete palette and the same mode-bearing key set in both themes, the system's dark the chosen one's", async () => {
    // PROPERTY: every colour of the palette is declared once in each theme, and the system's dark theme (no theme kept)
    // is exactly the chosen dark theme.
    const { styledDocument, tokenValue, declaredTokenNames, chamberTokenNames, systemDarkTokenNames, tokenBlock } = await tokenContract();
    const { window } = styledDocument();
    const rootNames = [...declaredTokenNames()];
    const chamberNames = [...chamberTokenNames()];
    expect(new Set(rootNames).size, "no duplicate :root declarations").toBe(rootNames.length);
    expect(new Set(chamberNames).size, "no duplicate Chamber declarations").toBe(chamberNames.length);
    for (const name of Object.keys(TERRACOTTA)) expect(rootNames, name).toContain(name);
    // Every token the dark theme changes is one the light theme declares, and every colour of the palette changes.
    for (const name of chamberNames) expect(rootNames, name).toContain(name);
    expect(chamberNames.sort()).toEqual(expect.arrayContaining(Object.keys(CHAMBER).sort()));
    expect([...systemDarkTokenNames()].sort()).toEqual([...chamberNames].sort());
    expect(tokenBlock(':root:not([data-mode="terracotta"])')).toEqual(tokenBlock(':root[data-mode="chamber"]'));

    for (const [name, value] of Object.entries(TERRACOTTA)) {
      expect(tokenValue(window, name as TokenName, "terracotta"), `Terracotta ${name}`).toBe(value);
    }
    for (const [name, value] of Object.entries(CHAMBER)) {
      expect(tokenValue(window, name as TokenName, "chamber"), `Chamber ${name}`).toBe(value);
    }
  });

  it("switches the real stylesheet live between the two background and stance palettes", async () => {
    // PROPERTY: changing only html[data-mode] re-cascades the real stylesheet from the light values to the dark ones.
    const { styledDocument, tokenValue } = await tokenContract();
    const { window } = styledDocument();

    expect(tokenValue(window, "--bg", "terracotta")).toBe("#F3F5F9");
    expect(tokenValue(window, "--pro", "terracotta")).toBe("#2350D8");
    expect(tokenValue(window, "--con", "terracotta")).toBe("#E8701A");
    expect(tokenValue(window, "--bg", "chamber")).toBe("#0E131D");
    expect(tokenValue(window, "--pro", "chamber")).toBe("#7C9DFF");
    expect(tokenValue(window, "--con", "chamber")).toBe("#FF9A45");
  });

  it("clears every published contrast row against every surface, in both themes", async () => {
    // PROPERTY: each word token clears 4.5:1 and the focus ring 3:1 on the worst of the three surfaces, in each theme
    // (6 tokens x 2 themes = 12 rows); each word on its tint, and a button's words on its fill, 4.5:1.
    const { styledDocument, tokenValue } = await tokenContract();
    const { contrastRatio, relativeLuminance, worstRatios } = await contrastContract();
    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance("#FFFFFF")).toBe(1);
    expect(contrastRatio("#000000", "#FFFFFF")).toBe(21);

    let measuredRows = 0;
    for (const mode of ["terracotta", "chamber"] as const) {
      const { window } = styledDocument();
      const surfaces = SURFACE_TOKENS.map((name) => tokenValue(window, name, mode));
      for (const [names, floor] of [
        [TEXT_TOKENS, 4.5],
        [LINE_TOKENS, 3]
      ] as const) {
        const values = Object.fromEntries(names.map((name) => [name, tokenValue(window, name, mode)]));
        const rows = worstRatios(values, surfaces);
        expect(rows).toHaveLength(names.length);
        for (const row of rows) {
          expect(row.ratio, `${mode} ${row.token} on ${row.surface}`).toBeGreaterThanOrEqual(floor);
          measuredRows += 1;
        }
      }
      for (const [text, ground] of PAIRS) {
        const ratio = contrastRatio(tokenValue(window, text, mode), tokenValue(window, ground, mode));
        expect(ratio, `${mode} ${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(measuredRows).toBe(12);
  });

  it("clears 3:1 for the switch's ON-vs-OFF state (app.css .swi), in both themes", async () => {
    // PROPERTY: WCAG 1.4.11 non-text contrast: the ON and OFF tracks are adjacent states of one control and must be
    // tellable apart at 3:1. The ratios are pinned to three decimals, so an edit to --ink or --line-strong has to restate
    // this measurement in the same change rather than drift past it.
    const app = readFileSync(resolve(root, "apps/ui/app/design/app.css"), "utf8");
    expect(app).toMatch(/\n\.swi\{[^}]*background:var\(--line-strong\)/);
    expect(app).toMatch(/\n\.swi\.on\{background:var\(--ink\)\}/);
    const { styledDocument, tokenValue } = await tokenContract();
    const { contrastRatio } = await contrastContract();
    for (const [mode, expectedRatio] of [
      ["terracotta", 12.509],
      ["chamber", 9.221]
    ] as const) {
      const { window } = styledDocument();
      const on = tokenValue(window, "--ink", mode);
      const off = tokenValue(window, "--line-strong", mode);
      const ratio = contrastRatio(on, off);
      expect(ratio, `${mode} switch ON ${on} vs OFF ${off}`).toBeGreaterThanOrEqual(3);
      expect(Number(ratio.toFixed(3)), `${mode} switch ON ${on} vs OFF ${off}`).toBe(expectedRatio);
    }
  });
});

describe("T9-C3 mode control and document guard", () => {
  it("renders one accessible toggle that reads the document mode, flips it, and persists it", async () => {
    // PROPERTY: the real control treats the document marker as initial truth and
    // one activation atomically flips marker, accessible state, label, and storage.
    expect(existsSync(modeTogglePath), "apps/ui/components/ModeToggle.tsx exists").toBe(true);
    const [{ ModeToggle }, { I18nProvider }] = await Promise.all([
      vi.importActual<ModeToggleModule>("../../apps/ui/components/ModeToggle.js"),
      vi.importActual<I18nProviderModule>("../../apps/ui/lib/i18n/I18nProvider.js")
    ]);
    const chromeCatalog = JSON.parse(
      readFileSync(resolve(root, "apps/ui/messages/en/chrome.json"), "utf8")
    ) as Readonly<Record<string, string>>;
    const dom = new JSDOM("<!doctype html><html data-mode='chamber'><body><div id='root'></div></body></html>", {
      url: "https://app.debateai.test/"
    });
    const previous = new Map<PropertyKey, PropertyDescriptor | undefined>();
    for (const [name, value] of Object.entries({
      window: dom.window,
      document: dom.window.document,
      HTMLElement: dom.window.HTMLElement,
      Event: dom.window.Event,
      MouseEvent: dom.window.MouseEvent,
      localStorage: dom.window.localStorage,
      IS_REACT_ACT_ENVIRONMENT: true
    })) {
      previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    const reactRoot = createRoot(dom.window.document.getElementById("root")!);
    try {
      await act(async () => {
        reactRoot.render(createElement(
          I18nProvider,
          { locale: "en", catalog: chromeCatalog },
          createElement(ModeToggle)
        ));
        await Promise.resolve();
      });
      const button = dom.window.document.querySelector<HTMLButtonElement>("button[data-mode-toggle]");
      expect(button, "single mode button").not.toBeNull();
      expect(dom.window.document.querySelectorAll("button[data-mode-toggle]")).toHaveLength(1);
      expect(button!.type).toBe("button");
      // The design's round icon button (kit.js tgl: .ibtn).
      expect(button!.className).toBe("ibtn modeToggle");
      expect(button!.getAttribute("aria-pressed")).toBe("true");
      expect(button!.getAttribute("aria-label")).toBe("Switch to light mode");
      // The glyph is the whole visible control (owner, 9 Dec 2026): the sun while the page is dark, the moon while it is
      // light; no theme name is rendered. Flicker check, 1 Jan 2027: both glyphs are in the button and the stylesheet shows
      // the one for the page's theme, which it knows before any script runs (picked by a script, a dark page showed the
      // moon first and then the sun); the button's name and pressed state still follow the page's mode.
      const marks = button!.innerHTML;
      expect(button!.textContent).toBe("");
      expect(button!.querySelectorAll("svg[aria-hidden='true']")).toHaveLength(2);
      expect(button!.querySelector("svg.modeSun circle"), "the sun, shown in the dark theme").not.toBeNull();
      expect(button!.querySelector("svg.modeMoon"), "the moon, shown in the light theme").not.toBeNull();
      expect(button!.querySelector("svg.modeMoon circle")).toBeNull();
      const shell = readFileSync(resolve(root, "apps/ui/app/design/shell.css"), "utf8");
      expect(shell).toContain(".modeToggle .modeSun{display:none}");
      expect(shell).toContain(':root[data-mode="chamber"] .modeToggle .modeSun{display:block}');
      expect(shell).toContain(':root[data-mode="chamber"] .modeToggle .modeMoon{display:none}');
      expect(shell).toContain(':root:not([data-mode="terracotta"]) .modeToggle .modeSun{display:block}');
      expect(shell).toContain(':root:not([data-mode="terracotta"]) .modeToggle .modeMoon{display:none}');

      await act(async () => button!.click());
      expect(dom.window.document.documentElement.dataset.mode).toBe("terracotta");
      expect(dom.window.localStorage.getItem("debateai.mode")).toBe("terracotta");
      expect(button!.getAttribute("aria-pressed")).toBe("false");
      expect(button!.getAttribute("aria-label")).toBe("Switch to dark mode");
      expect(button!.innerHTML, "the same two marks: the stylesheet shows the moon now").toBe(marks);
    } finally {
      await act(async () => reactRoot.unmount());
      dom.window.close();
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  it("loads the named variable fonts and installs the blocking storage guard before children", () => {
    // PROPERTY: the root layout exposes the design's two font variables and
    // executes the validated storage read in head before rendering app children.
    const source = readFileSync(layoutPath, "utf8");
    // The redesign: Piazzolla (what is said, with its optical-size axis) and Fira Sans (the interface); no third family.
    expect(source).toContain('import { Fira_Sans, Piazzolla } from "next/font/google";');
    expect(source).not.toMatch(/Bricolage_Grotesque|Instrument_Sans|Fraunces|Plus_Jakarta_Sans|JetBrains_Mono|Source_Serif_4|Hanken_Grotesk/);
    expect(source).toContain('axes: ["opsz"]');
    // Both faces carry Latin Extended too, where Romanian's ă, ș and ț are.
    expect(source.match(/subsets: \["latin", "latin-ext"\]/gu)).toHaveLength(2);
    // Phone loading (6 Dec 2026): neither face is fetched ahead of the page, so the first paint does not wait for ten font
    // files; each swaps in when it arrives.
    expect(source.match(/preload: false,\n {2}display: "swap"/gu)).toHaveLength(2);
    expect(source).toContain('variable: "--font-piazzolla"');
    expect(source).toContain('variable: "--font-fira"');
    expect(source).toContain("className={`${display.variable} ${sans.variable}`}");
    // tokens.css names them for the design (--f-head, --f-ui), with the Noto faces after them for other scripts.
    const tokens = readFileSync(tokensPath, "utf8");
    expect(tokens).toMatch(/--f-head:var\(--font-piazzolla\),/);
    expect(tokens).toMatch(/--f-ui:var\(--font-fira\),/);
    expect(source).toContain("<head>");
    expect(source).toContain("dangerouslySetInnerHTML");
    expect(source).toContain("try{var m=localStorage.getItem('debateai.mode')");
    expect(source).toContain("localStorage.getItem('debateai.mode')");
    expect(source).toContain("m==='chamber'||m==='terracotta'");
    expect(source).toContain("document.documentElement.dataset.mode=m");
    expect(source).toContain("catch(e){}");
    expect(source.indexOf("<head>"), "head precedes app children").toBeLessThan(source.indexOf("{children}"));

    const toggleSource = readFileSync(modeTogglePath, "utf8");
    expect(toggleSource, "head script remains storage's single reader").not.toContain("localStorage.getItem");
  });

  it("keeps the pre-paint storage guard inside head and before body", () => {
    // PROPERTY: the storage reader executes from the document head, never after
    // application children where the first Terracotta paint could already occur.
    const source = readFileSync(layoutPath, "utf8");
    const headStart = source.indexOf("<head");
    const guardStart = source.indexOf("dangerouslySetInnerHTML");
    const headEnd = source.indexOf("</head>");
    const bodyStart = source.indexOf("<body");

    expect(headStart, "head opening exists").toBeGreaterThanOrEqual(0);
    expect(guardStart, "guard follows head opening").toBeGreaterThan(headStart);
    expect(guardStart, "guard is inside head").toBeLessThan(headEnd);
    expect(headEnd, "head closes before body opens").toBeLessThan(bodyStart);
  });

  it("keeps hydration-warning suppression on both document root elements", () => {
    // PROPERTY: the server html/body tolerate the head guard's pre-hydration
    // data-mode mutation instead of reporting a mismatch for returning readers.
    const source = readFileSync(layoutPath, "utf8");

    expect(source, "html suppresses the expected data-mode mismatch").toMatch(
      /<html\b[^>]*\bsuppressHydrationWarning(?:\s|>)/
    );
    expect(source, "body retains its hydration suppression").toMatch(
      /<body\b[^>]*\bsuppressHydrationWarning(?:\s|>)/
    );
  });

  it("leaves no mode-inert colour literal in the theme's own files, outside the token blocks", () => {
    // PROPERTY: outside tokens.css's declared token blocks, every colour of the app's shell glue, the layout, the toggle
    // and the presentation helper is a custom-property reference and can therefore respond to the theme. The one
    // exception is the white ground brand artwork needs in both themes (ANPC's badge, the card marks, NETOPIA's logo on
    // paper and in a high-contrast mode), named here.
    const patterns = /oklch\(|#[0-9a-f]{3,8}\b|\brgba?\(/i;
    const brandGround = /^(?:\.marks > \.ph:not\(\.markNetopia\)|@media print, \(forced-colors: active\)\{\.markNetopia|\.ph\.anpc|\.anpcSm)\{[^}]*background:#fff/;
    const hits: string[] = [];
    for (const path of [tokensPath, basePath, shellPath, layoutPath, modeTogglePath, presentationPath]) {
      if (!existsSync(path)) {
        hits.push(`${path}:missing`);
        continue;
      }
      const css = readFileSync(path, "utf8");
      const ranges = path === tokensPath ? tokenBlockRanges(css) : [];
      const lines = css.split("\n");
      for (const [index, line] of lines.entries()) {
        const lineNumber = index + 1;
        if (path === tokensPath && isInsideTokenBlocks(lineNumber, ranges)) continue;
        if (path === shellPath && brandGround.test(line.trim()) && !patterns.test(line.replace(/background:#fff/g, "").replace(/#fff\b/g, ""))) continue;
        if (patterns.test(line)) hits.push(`${path}:${lineNumber}:${line.trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
