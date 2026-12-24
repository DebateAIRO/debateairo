// tests/unit/example-match.test.ts
// The end game, stage 2, Task 27: a complete example an AI copied from a page is looked for on that page as it is stored, through
// tables, lists and emphasis signs, and handed back in the page's own words. One changed amount means not found. Made-up pages only.
import { describe, expect, it } from "vitest";
import { EXAMPLE_LIMITS, examplePage, findExample } from "../../packages/evidence/src/index.js";

const TABLE = "| Strong flour | 500 g |\n|---|---|\n| Butter | 180 g |";
const BULLETS = "* **Strong flour** 500 g\n* Butter 180 g";
const NOT_ON_PAGE = { kind: "NOT_READ", why: "NOT_ON_PAGE" };
const TOO_LONG = { kind: "NOT_READ", why: "TOO_LONG" };
const kindOf = (page: string, example: string) => findExample(page, example).kind;

describe("an example is found through a table and a list, in the page's own words", () => {
  it("a table and a bulleted list both hold the plain copy", () => {
    for (const page of [TABLE, BULLETS]) {
      expect(findExample(`Intro.\n${page}\nMore.`, "Strong flour 500 g\nButter 180 g")).toMatchObject({ kind: "FOUND" });
    }
  });

  it("what comes back is the page's slice, from the first token to the last", () => {
    expect(findExample(`Intro.\n${TABLE}\nMore.`, "Strong flour 500 g Butter 180 g"))
      .toEqual({ kind: "FOUND", text: "Strong flour | 500 g |\n|---|---|\n| Butter | 180 g" });
  });

  it("a passage the page holds word for word is found by the exact check, quote marks evened out", () => {
    expect(findExample("He said: “Butter: 180 g”, twice.", "\"Butter: 180 g\"")).toEqual({ kind: "FOUND", text: "“Butter: 180 g”" });
  });

  it("the signs of a list, a heading, a quote and a checkbox go at the start of a line only", () => {
    const page = "## Dough\r\n> - [ ] Flour 500 g\r\n>   - [x] Butter 180 g\r\n• Salt 9 g\n▢ Yeast 4 g";
    expect(kindOf(page, "Dough\nFlour 500 g\nButter 180 g\nSalt 9 g\nYeast 4 g")).toBe("FOUND");
    expect(kindOf("Flour 500 g\nButter 180 g", "- Flour 500 g\n- Butter 180 g")).toBe("FOUND");
    expect(kindOf("Rest at - 5 °C\nthen bake", "Rest at 5 °C then bake")).toBe("NOT_READ");
    expect(kindOf("- > 90 °C inside\nthen cool", "90 °C inside then cool")).toBe("FOUND");
    expect(kindOf("Core\n- > 90 °C inside", "Core 90 °C inside")).toBe("NOT_READ");
    expect(kindOf("Rest at\n-5 °C", "Rest at 5 °C")).toBe("NOT_READ");
  });

  it("emphasis signs around a word are no part of it; between two letters or digits they are the text's own", () => {
    expect(kindOf("**Butter**: _180 g_\nSalt", "Butter: 180 g Salt")).toBe("FOUND");
    expect(kindOf("Butter:  180 g\nSalt", "**Butter:** *180 g*\n**Salt**")).toBe("FOUND");
    for (const sign of ["*", "_", "**"]) {
      expect(kindOf(`Butter |1${sign}80 g`, "Butter 180 g")).toBe("NOT_READ");
      expect(kindOf(`Butter |1${sign}80 g`, "Butter 1 80 g")).toBe("NOT_READ");
      expect(kindOf(`Butter |1${sign}\u200B80 g`, "Butter 180 g")).toBe("NOT_READ");
    }
  });

  it("the rules of a table are skipped in every form, and also where the page lost its line breaks", () => {
    for (const rule of ["|---|---|", "| :--: | ---: |", ":-- | --", "|-|-|"]) {
      expect(kindOf(`| Flour | 500 g |\n${rule}\n| Butter | 180 g |`, "Flour 500 g Butter 180 g"), rule).toBe("FOUND");
    }
    expect(kindOf("| Flour | 500 g | |---|---| | Butter | 180 g |", "Flour 500 g Butter 180 g")).toBe("FOUND");
    expect(kindOf("| Flour | 500 g |\n\n---\n\n| Butter | 180 g |", "Flour 500 g Butter 180 g")).toBe("FOUND");
    // A single dash in a row of the table is what the row says.
    expect(kindOf("| Salt | - |\n| Butter | 180 g |", "Salt Butter 180 g")).toBe("NOT_READ");
  });
});

describe("one changed amount means not found", () => {
  it("two tokens parted on the page are never read as one, nor one as two", () => {
    expect(findExample("| Butter | 1 | 80 g |", "Butter 180 g")).toEqual(NOT_ON_PAGE);
    expect(kindOf("Butter 180 g", "Butter 1 80 g")).toBe("NOT_READ");
    expect(kindOf("Use\n1. 5 kg", "Use 1.5 kg")).toBe("NOT_READ");
    expect(kindOf("Butter | 180g", "Butter 180 g")).toBe("NOT_READ");
  });

  it("another amount, another item, another order, a line left out", () => {
    for (const wrong of ["Strong flour 500 g Butter 190 g", "Strong flour 500 g Sugar 180 g", "Butter 180 g Strong flour 500 g"]) {
      expect(kindOf(TABLE, wrong), wrong).toBe("NOT_READ");
    }
    expect(kindOf("Flour 500 g\nSalt 9 g\nButter 180 g", "Flour 500 g\nButter 180 g")).toBe("NOT_READ");
  });

  it("a minus inside a line counts", () => {
    expect(kindOf("Butter 180\u00A0g -5 °C", "Butter 180 g 5 °C")).toBe("NOT_READ");
  });

  it("an example that begins or ends inside a number of the page is not the page's: 80 g is not found in 180 g", () => {
    expect(findExample("Butter: use 180 g of it", "80 g of it")).toEqual(NOT_ON_PAGE);
    expect(findExample("Use 1.5 kg of flour", "5 kg of flour")).toEqual(NOT_ON_PAGE);
    expect(findExample("Flour, 1,500 g", "Flour, 1")).toEqual(NOT_ON_PAGE);
    expect(findExample("Water 1800", "Water 180")).toEqual(NOT_ON_PAGE);
    for (const [page, copy] of [["Use 1/2 cup of milk", "2 cup of milk"], ["Use 1½ cups of milk", "½ cups of milk"], ["Bake 10-15 minutes", "15 minutes"],
      ["Bake for 10-15 minutes", "Bake for 10"], ["Keep it at -5 °C", "5 °C"]] as const) expect(findExample(page, copy), copy).toEqual(NOT_ON_PAGE);
    // A list written with a bare dash is no minus, and the whole amount further down is still found.
    expect(kindOf("Dough\n-180 g butter\n-9 g salt", "180 g butter\n-9 g salt")).toBe("FOUND");
    expect(kindOf("In all 180 g of it. Then 80 g of it.", "80 g of it.")).toBe("FOUND");
    expect(kindOf("Bake for 45. Then cool.", "Bake for 45")).toBe("FOUND");
  });
});

describe("an exact find never begins or ends inside a word, and an amount never loses a part", () => {
  it("an apostrophe that parts thousands belongs to its amount, straight or typographic, at both ends of a find", () => {
    for (const sign of ["'", "’"]) {
      expect(findExample(`1${sign}500 g flour`, "500 g flour"), sign).toEqual(NOT_ON_PAGE);
      expect(findExample(`| Flour | 1${sign}500 g |`, "500 g"), sign).toEqual(NOT_ON_PAGE);
      expect(findExample(`Flour 1${sign}500 g`, "Flour 1"), sign).toEqual(NOT_ON_PAGE);
      // The whole amount is the page's, and so is an amount that only stands in quote marks.
      expect(kindOf(`Use 1${sign}500 g flour`, `1${sign}500 g flour`), sign).toBe("FOUND");
      expect(kindOf(`Use ${sign}500 g flour${sign}`, "500 g flour"), sign).toBe("FOUND");
    }
  });

  it("a unit or a word cut short is not the page's: a letter, digit or mark on both sides of an edge", () => {
    for (const [page, copy] of [["Water 1.5 lb", "Water 1.5 l"], ["Salt 2 tbsp", "Salt 2 t"],
      ["unsalted butter 180 g and flour", "salted butter 180 g and flour"], ["Cre\u0300me 200 g", "Cre"], ["Salt 2 t\u00ADbsp", "Salt 2 t"],
      ["un**salted** butter 180 g", "salted** butter 180 g"], ["黄油180克", "黄油"]] as const) {
      expect(findExample(page, copy), copy).toEqual(NOT_ON_PAGE);
    }
    expect(findExample("| Milk | 10 ml |", "Milk 10 m")).toEqual(NOT_ON_PAGE);
  });

  it("a mark of the sentence, an emphasis sign or a script without spaces may stand at the edge", () => {
    expect(kindOf("Then (butter 180 g), and salt.", "butter 180 g")).toBe("FOUND");
    expect(kindOf("**Butter 180 g**", "Butter 180 g")).toBe("FOUND");
    expect(kindOf("先加黄油180克面粉", "黄油180克")).toBe("FOUND");
  });

  it("an amount written with a space keeps all its parts, by the exact check and by the token check", () => {
    for (const [page, copy] of [["Use 1 500 g flour", "500 g flour"], ["Use 1 1/2 cups milk", "1/2 cups milk"], ["Use 1 ½ cups milk", "½ cups milk"],
      ["Use (1\u202F500 g flour)", "500 g flour"], ["Use 1 500g flour", "500g flour"], ["Use 1 **500** g flour", "500 g flour"],
      ["Flour 1 500 g", "Flour 1"], ["Milk 1 1/2 cups", "Milk 1"], ["Milk 1 ½ cups", "Milk 1"],
      ["| Use | 1 500 g | flour |", "500 g flour"], ["| Milk | 1 1/2 | cups |", "1/2 cups"], ["| Flour | 1 500 g |", "Flour 1"]] as const) {
      expect(findExample(page, copy), `${page} / ${copy}`).toEqual(NOT_ON_PAGE);
    }
  });

  it("a number on the line or in the cell beside it is no part of the amount", () => {
    const list = "500 g flour\n180 g butter";
    expect(findExample(`Serves 4\n${list}`, list)).toEqual({ kind: "FOUND", text: list });
    expect(findExample("Serves 4\n\n- 500 g flour\n- 180 g butter", list)).toEqual({ kind: "FOUND", text: "500 g flour\n- 180 g butter" });
    expect(findExample("| 1 | 500 g | flour |", "500 g flour")).toEqual({ kind: "FOUND", text: "500 g | flour" });
    // The same after it, by the exact check and by the token check.
    expect(findExample("Eggs: 2\r\n500 g flour", "Eggs: 2")).toEqual({ kind: "FOUND", text: "Eggs: 2" });
    expect(findExample("| Eggs | 2 |\n| 500 g | flour |", "Eggs 2")).toEqual({ kind: "FOUND", text: "Eggs | 2" });
    expect(findExample("| Eggs | 2 | 500 g | flour |", "Eggs 2")).toEqual({ kind: "FOUND", text: "Eggs | 2" });
  });

  it("the known cost of that: an amount the page itself breaks over two lines can lose its first part", () => {
    expect(findExample("Use 1\n500 g flour", "500 g flour")).toEqual({ kind: "FOUND", text: "500 g flour" });
    expect(findExample("Use 1 500 g flour", "500 g flour")).toEqual(NOT_ON_PAGE);
  });

  it("an ordinary example after a sentence that ends in a word is found, and one whose whole amount stands further down", () => {
    expect(findExample("Weigh the flour. 500 g flour, 180 g butter. Then mix.", "500 g flour, 180 g butter")).toEqual({ kind: "FOUND", text: "500 g flour, 180 g butter" });
    expect(kindOf("Here is what you need\n| 500 g | flour |", "500 g flour")).toBe("FOUND");
    expect(kindOf("Use 1 500 g flour\nor 500 g flour", "500 g flour")).toBe("FOUND");
  });
});

describe("a range and a price written with its currency's letters are one amount (Task 27a, minor 7)", () => {
  it("a find never holds only one end of a range, whichever dash and spaces it is written with", () => {
    for (const dash of ["–", "-", "—", "−", "**–**"]) {
      for (const [open, close] of [[" ", " "], ["\u00A0", "\u202F"], [" ", ""], ["", " "]] as const) {
        const range = `10${open}${dash}${close}15`;
        for (const page of [`Bake ${range} minutes`, `| Bake | ${range} minutes |`]) {
          for (const copy of ["15 minutes", "Bake 10", `${dash} 15 minutes`]) expect(findExample(page, copy), `${page} / ${copy}`).toEqual(NOT_ON_PAGE);
          expect(kindOf(page, `Bake ${range} minutes`), page).toBe("FOUND");
        }
      }
    }
    // Fractions are ends of a range too.
    expect(findExample("Use 1 – ½ cup milk", "½ cup milk")).toEqual(NOT_ON_PAGE);
    expect(findExample("Use ½ – 1 cup milk", "Use ½")).toEqual(NOT_ON_PAGE);
  });

  it("a dash after words, on another line or in another cell makes no range", () => {
    expect(kindOf("Dough – 500 g flour, 180 g butter", "500 g flour, 180 g butter")).toBe("FOUND");
    expect(kindOf("Butter 180 g – 9 g salt", "Butter 180 g")).toBe("FOUND");
    expect(kindOf("Serves 4\n- 500 g flour\n- 180 g butter", "500 g flour\n180 g butter")).toBe("FOUND");
    expect(kindOf("Serves 4\n– 500 g flour", "500 g flour")).toBe("FOUND");
    expect(kindOf("| 4 | - | 500 g flour |", "500 g flour")).toBe("FOUND");
    expect(kindOf("Bake 10 – 15 minutes, or 15 minutes with a fan", "15 minutes with a fan")).toBe("FOUND");
  });

  it("the thousands of an amount glued to letters are never left behind, nor taken alone", () => {
    for (const [page, copy] of [["Dress R1 500 or less", "500 or less"], ["CHF1 500", "500"], ["| Price | CHF12 500 |", "500"], ["RON1\u202F500.50 a night", "500.50 a night"],
      ["Dress R1 500", "Dress R1"], ["| Price | CHF1 500 |", "Price CHF1"], ["Rent €1 500", "500"]] as const) {
      expect(findExample(page, copy), `${page} / ${copy}`).toEqual(NOT_ON_PAGE);
    }
    expect(kindOf("Dress R1 500 or less", "Dress R1 500 or less")).toBe("FOUND");
  });

  it("letters and digits before something that is no group of thousands stay a name", () => {
    expect(kindOf("Vitamin B12 50 mg", "50 mg")).toBe("FOUND");
    expect(kindOf("Bus M4 1200 m", "1200 m")).toBe("FOUND");
    expect(kindOf("Flour W3500 500 g", "500 g")).toBe("FOUND");
    expect(kindOf("| W350 | 500 g |", "500 g")).toBe("FOUND");
    expect(kindOf("Flour W350\n500 g", "500 g")).toBe("FOUND");
    // The cost: a flour's strength before an amount of three digits reads as `R1 500` does.
    expect(findExample("Flour W350 500 g", "500 g")).toEqual(NOT_ON_PAGE);
    expect(kindOf("Flour W350 500 g", "Flour W350 500 g")).toBe("FOUND");
  });
});

describe("spaces that carry no meaning in some scripts, and signs nobody sees", () => {
  it("a missing space is no difference only between two characters of Han, kana, Thai, Lao, Khmer or Myanmar", () => {
    expect(kindOf("黄油 180 克", "黄油180克")).toBe("NOT_READ");
    expect(kindOf("黄 油 180 克", "黄油 180 克")).toBe("FOUND");
    expect(kindOf("| 黄油 | 180 克 |", "黄 油 180 克")).toBe("FOUND");
    expect(kindOf("バ ター 180 g", "バター 180 g")).toBe("FOUND");
    expect(kindOf("เนย สด 180 g", "เนยสด 180 g")).toBe("FOUND");
    expect(kindOf("버 터 180 g", "버터 180 g")).toBe("NOT_READ");
    expect(kindOf("But ter 180 g", "Butter 180 g")).toBe("NOT_READ");
  });

  it("a soft hyphen or a zero-width sign inside a word joins its halves", () => {
    for (const sign of ["\u00AD", "\u200B", "\u2060", "\uFEFF"]) {
      expect(kindOf(`But${sign}ter | 180 g`, "Butter 180 g"), sign.codePointAt(0)!.toString(16)).toBe("FOUND");
    }
    expect(kindOf("But\u00ADter 180 g", "Butter 180 g")).toBe("FOUND");
  });

  it("the same letter written in two ways is one letter", () => {
    expect(findExample("| Cre\u0300me | 200 g |", "Cr\u00E8me 200 g")).toEqual({ kind: "FOUND", text: "Cre\u0300me | 200 g" });
    expect(kindOf("| か\u3099 | 200 g |", "が 200 g")).toBe("FOUND");
  });

  it("a passage with a Unicode tag character or a direction override is not used, whichever check finds it", () => {
    expect(kindOf("Butter \u{E0041}180 g", "Butter \u{E0041}180 g")).toBe("NOT_READ");
    for (const sign of ["\u202D", "\u202E"]) {
      expect(findExample(`Butter ${sign}180 g`, `Butter ${sign}180 g`)).toEqual(NOT_ON_PAGE);
      expect(findExample(`| Butter | ${sign}180 g |`, `Butter ${sign}180 g`)).toEqual(NOT_ON_PAGE);
    }
  });
});

describe("the limits", () => {
  it("are the plan's, frozen", () => {
    expect(EXAMPLE_LIMITS).toEqual({ maxBytes: 40_000, perPath: 3, gapMaxChars: 200 });
    expect(Object.isFrozen(EXAMPLE_LIMITS)).toBe(true);
  });

  it("an example on the page over 40,000 bytes is too long, by the exact check and by the token check", () => {
    const line = "Fold the dough and rest it. ";
    const pageOf = (chars: number) => line.repeat(Math.ceil(chars / line.length)).slice(0, chars);
    // 40,001 bytes and 40,000, each ending on a whole word (a copy that ends inside one is not on the page).
    expect(findExample(`${"a ".repeat(20_500)}b`, `${"a ".repeat(20_000)}b`)).toEqual(TOO_LONG);
    expect(findExample(`${"a ".repeat(20_500)}bc`, `${"a ".repeat(19_999)}bc`).kind).toBe("FOUND");
    const rows = Array.from({ length: 2_000 }, (_, index) => `| Step ${String(index)} | fold it |`);
    expect(findExample(rows.join("\n"), rows.map((row) => row.replaceAll("|", " ")).join("\n"))).toEqual(TOO_LONG);
    // Bytes, not letters: 20,001 letters of two bytes each.
    expect(findExample("ș".repeat(20_001), "ș".repeat(20_001))).toEqual(TOO_LONG);
    // A long text the page does not hold is not on the page.
    expect(findExample("Butter 180 g", pageOf(41_000))).toEqual(NOT_ON_PAGE);
  });

  it("a gap over 200 characters breaks the run; the rules of a table do not count towards it", () => {
    const gapOf = (chars: number) => `Butter${" ".repeat(chars - 1)}|180 g`;
    expect(kindOf(gapOf(200), "Butter 180 g")).toBe("FOUND");
    expect(kindOf(gapOf(201), "Butter 180 g")).toBe("NOT_READ");
    expect(kindOf(`| Flour | 500 g |\n|${"-".repeat(300)}|${"-".repeat(300)}|\n| Butter | 180 g |`, "Flour 500 g Butter 180 g")).toBe("FOUND");
    expect(kindOf(`But${"\u200B".repeat(201)}ter | 180 g`, "Butter 180 g")).toBe("NOT_READ");
    // A run broken at one place is still found whole further down.
    expect(kindOf(`${gapOf(400)}\n| Butter | 180 g |`, "Butter 180 g")).toBe("FOUND");
  });

  it("nothing to look for is not on the page", () => {
    for (const empty of ["", "  \n", "|---|---|", "**", "\u200B"]) expect(findExample(`${TABLE} ** \u200B`, empty), JSON.stringify(empty)).toEqual(NOT_ON_PAGE);
    expect(findExample("", "Butter 180 g")).toEqual(NOT_ON_PAGE);
    // Words of the copy that are a table's rule on the page: no token of the page to look at, and no failure.
    expect(findExample("|--|--|", "--")).toEqual({ kind: "FOUND", text: "--" });
  });

  it("a page made to be slow is read in one pass", () => {
    const started = performance.now();
    expect(kindOf(`${"a ".repeat(200_000)}|b`, `${"a ".repeat(15_000)}c`)).toBe("NOT_READ");
    expect(kindOf(`${"*_".repeat(200_000)}|${" ".repeat(200_000)}|${"|-".repeat(100_000)}x`, "Butter 180 g")).toBe("NOT_READ");
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

it("place says where the words stand, and tells a hidden sign from words that are not there; find gives the words, and no reason but the two", () => {
  const text = `Butter 180 g.\nButter \u202E180 g. ${"a ".repeat(20_500)}b`;
  const page = examplePage(text);
  expect(page.place("Butter 180 g")).toEqual({ kind: "FOUND", start: 0, end: 12 });
  expect(page.place("Butter \u202E180 g")).toEqual({ kind: "NOT_READ", why: "HIDDEN_SIGN" });
  expect(page.find("Butter \u202E180 g")).toEqual(NOT_ON_PAGE);
  expect(page.place("Butter 190 g")).toEqual(NOT_ON_PAGE);
  expect(page.place(`${"a ".repeat(20_000)}b`)).toEqual(TOO_LONG);
});

it("a page read once answers for many examples as findExample does", () => {
  const page = examplePage(`Intro.\n${TABLE}\nMore.`);
  for (const example of ["Strong flour 500 g Butter 180 g", "Butter 190 g", "Intro."]) {
    expect(page.find(example)).toEqual(findExample(`Intro.\n${TABLE}\nMore.`, example));
  }
});
