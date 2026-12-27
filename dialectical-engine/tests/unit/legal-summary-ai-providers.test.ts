import { describe, expect, it } from "vitest";
import { legalText } from "../support/legalText.js";

/**
 * Both texts' summaries say that a text goes to one or more of the AI providers in the Register, and name no company as the
 * main one: the share each company receives is not measured, so no text claims one.
 */

const summary = (kind: "PRIVACY" | "TERMS", code: string): string =>
  legalText(kind, code).split("\n").find((line) => line.startsWith("**In short.**"))!;

describe("the summaries send the reader to the Register, and no text says who receives the most", () => {
  it("English and Romanian, word for word", () => {
    expect(summary("PRIVACY", "en")).toContain("Your questions go to one or more of the AI providers listed in our Register, ");
    expect(summary("TERMS", "en")).toContain("Text you submit is sent to one or more of the AI providers listed in our Provider Register, ");
    expect(summary("PRIVACY", "ro")).toContain("Întrebările dumneavoastră sunt transmise unuia sau mai multora dintre furnizorii de IA enumerați în Registrul furnizorilor de IA, ");
    expect(summary("TERMS", "ro")).toContain("Textul pe care îl transmiteți este trimis unuia sau mai multora dintre furnizorii de IA enumerați în Registrul furnizorilor de IA, ");
  });

  it.each(["PRIVACY", "TERMS"] as const)("%s: no share of the text is claimed for a provider", (kind) => {
    expect(legalText(kind, "en")).not.toMatch(/Most of a debate's text|mainly |serves most of|main (AI )?provider/u);
    expect(legalText(kind, "ro")).not.toMatch(/furnizorul principal|cea mai mare parte a textului/u);
  });
});
