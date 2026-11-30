import { describe, expect, it } from "vitest";
import { citedParts, pointSourceTargets, quotedPassageLink, sourceItemId, sourceTargets } from "../../apps/ui/lib/v4/sourceCodes.js";
import { digSourceTargets } from "../../apps/ui/lib/v4/publicPage.js";

/*
 * The codes in a point's words that link to the source listed beside it, and a source's link that opens the page at the quoted words (a text
 * fragment) where the browser can. Made-up pages only.
 */

describe("a point's words, cut into plain parts and code links", () => {
  const targets = sourceTargets("dig-b1", ["S1-22", "S3-12", "S3-13"]);

  it("each listed code is a link, in brackets and in lists too; the parts give the words back", () => {
    const text = "Winter falls (S1-22), the counts agree (S3-12, S3-13; S9-9) and XS3-12 is no code.";
    const parts = citedParts(text, targets);
    expect(parts.filter((part) => part.kind === "code").map((part) => part.kind === "code" ? [part.code, part.target] : null)).toEqual([
      ["S1-22", "src-dig-b1-S1-22"], ["S3-12", "src-dig-b1-S3-12"], ["S3-13", "src-dig-b1-S3-13"]]);
    expect(parts.map((part) => part.kind === "text" ? part.text : part.code).join("")).toBe(text);
  });

  it("a code with no item stays plain text, and words with no listed code are one plain part", () => {
    expect(citedParts("Only S9-9 here.", targets)).toEqual([{ kind: "text", text: "Only S9-9 here." }]);
    expect(citedParts("No codes.", new Map())).toEqual([{ kind: "text", text: "No codes." }]);
  });

  it("an item's id names its list as well as its code, safe for an id and a link", () => {
    expect(sourceItemId("f2000000-0000-4000-8000-000000000001-b1", "S1-1")).toBe("src-f2000000-0000-4000-8000-000000000001-b1-S1-1");
    expect(sourceItemId("p:1#2 x", "S1-1")).toBe("src-p_1_2_x-S1-1");
    expect(pointSourceTargets("pt-n1", undefined).size).toBe(0);
  });

  it("two digs' S1-1 and two paths of one dig name different items", () => {
    const one = digSourceTargets({ digRef: "dig-one", ref: "b1", sources: [{ extract_id: "S1-1" }] as never });
    const two = digSourceTargets({ digRef: "dig-two", ref: "b1", sources: [{ extract_id: "S1-1" }] as never });
    const other = digSourceTargets({ digRef: "dig-one", ref: "b2", sources: [{ extract_id: "S1-1" }] as never });
    expect(new Set([one.get("S1-1"), two.get("S1-1"), other.get("S1-1")]).size).toBe(3);
  });
});

describe("a source's link to the quoted words", () => {
  it("names the quote's first words, without the punctuation at their ends", () => {
    expect(quotedPassageLink("https://towns.example.org/winter", "Ridership in small towns fell by a fifth in winter, the counts say."))
      .toBe("https://towns.example.org/winter#:~:text=Ridership%20in%20small%20towns%20fell%20by%20a%20fifth");
    expect(quotedPassageLink("https://towns.example.org/winter", "“Queues reach forty minutes.”"))
      .toBe("https://towns.example.org/winter#:~:text=Queues%20reach%20forty%20minutes");
  });

  it("encodes every character the directive or the address cannot hold, the directive's own signs too", () => {
    const link = quotedPassageLink("https://ro.example.org/preturi?an=2025&luna=1", "Prețul a crescut cu 10% - adică, mult & repede.");
    expect(link).toBe("https://ro.example.org/preturi?an=2025&luna=1#:~:text=Pre%C8%9Bul%20a%20crescut%20cu%2010%25%20%2D%20adic%C4%83%2C%20mult");
    expect(decodeURIComponent(link.split("#:~:text=")[1]!)).toBe("Prețul a crescut cu 10% - adică, mult");
    expect(new URL(link).protocol).toBe("https:");
  });

  it("a cut quote leaves out the word before the cut mark, which may be only part of a word", () => {
    expect(quotedPassageLink("https://a.example.org/p", "Short phrase partwo…")).toBe("https://a.example.org/p#:~:text=Short%20phrase");
    expect(quotedPassageLink("https://a.example.org/p", "Wordonly partwo…")).toBe("https://a.example.org/p");
  });

  it("keeps the plain link: an address with a fragment, an empty or one-word quote, an address that is not http(s)", () => {
    expect(quotedPassageLink("https://a.example.org/p#section-2", "Ridership in small towns fell.")).toBe("https://a.example.org/p#section-2");
    expect(quotedPassageLink("https://a.example.org/p#:~:text=old", "Ridership in small towns fell.")).toBe("https://a.example.org/p#:~:text=old");
    expect(quotedPassageLink("https://a.example.org/p", "")).toBe("https://a.example.org/p");
    expect(quotedPassageLink("https://a.example.org/p", "Ridership.")).toBe("https://a.example.org/p");
    expect(quotedPassageLink("https://a.example.org/p", "… …")).toBe("https://a.example.org/p");
    expect(quotedPassageLink("javascript:alert(1)", "Ridership in small towns fell.")).toBe("javascript:alert(1)");
    expect(quotedPassageLink("not an address", "Ridership in small towns fell.")).toBe("not an address");
  });
});
