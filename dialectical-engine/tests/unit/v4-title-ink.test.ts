import { describe, expect, it } from "vitest";
import { teaserOf, titleInkOf } from "../../apps/ui/lib/v4/answerTeasers.js";

/*
 * V 2026-12-14 (UX review, finding 26; draft "B. Two lines that fade"): a long debate title is held to a few lines whose last one
 * fades out. The lines cut it; this rule only says which of its words stand in full ink (the sentence that asks) and which stand
 * lighter behind it. No word is changed, added or dropped.
 */

const TWO = "Should a small public library with a fixed staffing budget open on Sundays by closing on Mondays instead? "
  + "How could it test the change fairly over eight weeks, and what would count as a success?";
const ONE = "Should my city build a new metro line or spend the same money on buses, given that the metro would take twelve years to open, "
  + "cost four times as much, and reach only the northern districts where a third of the people live?";
const BACKGROUND = "I run a bakery with six employees in Cluj. Rent went up 30% this year and flour prices keep changing. "
  + "Two of my staff have asked for a raise. Should I raise prices now, cut opening hours, or take a loan to get through the winter?";

const whole = (ink: NonNullable<ReturnType<typeof titleInkOf>>): string => ink.before + ink.lead + ink.after;

describe("which words of a long debate title stand in full ink", () => {
  it("leaves a title of up to 110 characters whole", () => {
    expect(titleInkOf("Should my city build a new metro line, or spend the money on buses?")).toBeNull();
    expect(titleInkOf("Is nuclear power the fastest way for Romania to cut its emissions? Solar is cheaper. Wind too.")).toBeNull();
  });

  it("the first sentence is in full ink when it asks, and the pieces put together are the title, to the letter", () => {
    const ink = titleInkOf(TWO)!;
    expect(ink.before).toBe("");
    expect(ink.lead).toBe("Should a small public library with a fixed staffing budget open on Sundays by closing on Mondays instead? ");
    expect(ink.after).toBe("How could it test the change fairly over eight weeks, and what would count as a success?");
    expect(whole(ink)).toBe(TWO);
    expect(ink.parts).toBe(1);
  });

  it("the sentence that asks is in full ink when the person gave the background first", () => {
    const ink = titleInkOf(BACKGROUND)!;
    expect(ink.lead).toBe("Should I raise prices now, cut opening hours, or take a loan to get through the winter?");
    expect(ink.before).toBe("I run a bakery with six employees in Cluj. Rent went up 30% this year and flour prices keep changing. Two of my staff have asked for a raise. ");
    expect(ink.after).toBe("");
    expect(whole(ink)).toBe(BACKGROUND);
    // Three sentences stand before it, counted as two: a stop after a short capitalised word ("Cluj.") is read as a title's
    // ("Prof."), so the sentences around it stay together (the sentence rule's careful side).
    expect(ink.parts).toBe(2);
  });

  it("takes the first sentence that asks, not a later one", () => {
    const text = "We are a village of four hundred people with one shop left. Should the council buy the shop to keep it open? "
      + "Or would a weekly market do the same for less money? Nobody here has run a shop before.";
    const ink = titleInkOf(text)!;
    expect(ink.lead).toBe("Should the council buy the shop to keep it open? ");
    expect(whole(ink)).toBe(text);
    expect(ink.parts).toBe(3);
  });

  it("the first sentence is in full ink when no sentence asks", () => {
    const text = "Explain how a heat pump works in a cold climate. I live in northern Sweden and winters reach minus thirty. "
      + "My house is poorly insulated and I heat with wood today.";
    const ink = titleInkOf(text)!;
    expect(ink.before).toBe("");
    expect(ink.lead).toBe("Explain how a heat pump works in a cold climate. ");
    expect(whole(ink)).toBe(text);
  });

  it("a sentence longer than 140 characters is cut at its last comma before 110, never inside a word", () => {
    const ink = titleInkOf(ONE)!;
    expect(ink.lead).toBe("Should my city build a new metro line or spend the same money on buses, ");
    expect(ink.after.startsWith("given that the metro would take twelve years to open, ")).toBe(true);
    expect(whole(ink)).toBe(ONE);
    expect(ink.parts).toBe(1);
  });

  it("a long sentence is also cut at a semicolon, a colon or a dash", () => {
    const colon = "Here is what I cannot decide about my mother's flat in the old town: whether to sell it now while prices are high, "
      + "or rent it out for ten years and sell it then, when the tram line reaches the street?";
    expect(titleInkOf(colon)!.lead).toBe("Here is what I cannot decide about my mother's flat in the old town: ");
    const dash = "Should the school move its start from eight to nine in the morning for the older pupils — as two studies from Norway "
      + "and one from Minnesota suggest it should, at least for those above fourteen years of age?";
    const ink = titleInkOf(dash)!;
    expect(ink.lead).toBe("Should the school move its start from eight to nine in the morning for the older pupils ");
    expect(ink.after.startsWith("— as two studies")).toBe(true);
  });

  it("does not cut a long sentence so early that a few words would be its title", () => {
    const text = "Honestly, should a country of five million people with no coast and no oil of its own try to build a national airline "
      + "when three of its neighbours have closed theirs within the last ten years?";
    expect(titleInkOf(text)).toBeNull();
  });

  it("a long sentence with nowhere to cut stays whole, all in full ink", () => {
    const text = "Should a small public library with a fixed staffing budget open on Sundays by closing on Mondays instead "
      + "and then test the change fairly over eight weeks before the council decides what would count as a success?";
    expect(titleInkOf(text)).toBeNull();
  });

  it("leaves the title whole when what would stand lighter is shorter than a line", () => {
    const text = "Should a small public library with a fixed staffing budget open on Sundays by closing on Mondays instead? Thank you.";
    expect(titleInkOf(text)).toBeNull();
  });

  it("a question of a few letters takes the sentence before it", () => {
    const text = "Our town closed its only library last year and the mayor says there is no money to reopen it before the next election. Why? "
      + "The budget grew by a tenth in the same year, and a new car park was built behind the town hall.";
    const ink = titleInkOf(text)!;
    expect(ink.before).toBe("");
    expect(ink.lead).toBe("Our town closed its only library last year and the mayor says there is no money to reopen it before the next election. Why? ");
    expect(whole(ink)).toBe(text);
  });

  it("reads a title typed on several lines as one line", () => {
    const text = "Should a small public library with a fixed staffing budget open on Sundays by closing on Mondays instead?\n\n"
      + "How could it test the change fairly over eight weeks,\nand what would count as a success?";
    expect(whole(titleInkOf(text)!)).toBe(TWO);
  });

  it("knows the question marks of other writing: Spanish, Chinese, Arabic", () => {
    const spanish = "Vivo en un pueblo de cuatrocientos habitantes donde solo queda una tienda abierta. "
      + "¿Debe el ayuntamiento comprar la tienda para mantenerla abierta? Nadie aquí ha llevado nunca un comercio.";
    expect(titleInkOf(spanish)!.lead).toBe("¿Debe el ayuntamiento comprar la tienda para mantenerla abierta? ");
    const chinese = "我们村有四百人，只剩下一家商店，店主明年就要退休了。村委会应该买下这家商店来保持它继续营业吗？"
      + "这里没有人经营过商店，而且最近的超市在三十公里以外的镇上。村里的老人大多不会开车。";
    expect(titleInkOf(chinese)!.lead).toBe("村委会应该买下这家商店来保持它继续营业吗？");
    const arabic = "نحن قرية من أربعمئة شخص ولم يبق فيها سوى متجر واحد مفتوح. "
      + "هل يجب أن يشتري المجلس المتجر لإبقائه مفتوحا؟ "
      + "لم يسبق لأحد هنا أن أدار متجرا من قبل وأقرب سوق يبعد ثلاثين كيلومترا.";
    expect(titleInkOf(arabic)!.lead).toBe("هل يجب أن يشتري المجلس المتجر لإبقائه مفتوحا؟ ");
  });
});

describe("the Greek question mark, which is written as a semicolon", () => {
  const GREEK = "Ζούμε σε ένα χωριό τετρακοσίων κατοίκων όπου έχει μείνει μόνο ένα μαγαζί ανοιχτό. "
    + "Πρέπει η κοινότητα να αγοράσει το μαγαζί για να μείνει ανοιχτό; "
    + "Κανείς εδώ δεν έχει διαχειριστεί ποτέ κατάστημα και η κοντινότερη αγορά απέχει τριάντα χιλιόμετρα.";

  it("ends a sentence that asks, in a title written in Greek", () => {
    const ink = titleInkOf(GREEK)!;
    expect(ink.lead).toBe("Πρέπει η κοινότητα να αγοράσει το μαγαζί για να μείνει ανοιχτό; ");
    expect(ink.before + ink.lead + ink.after).toBe(GREEK);
  });

  it("is still a semicolon after Latin letters: no sentence ends there", () => {
    const text = "We tried buses for a year; they were late every morning and the drivers left for better pay in the city. "
      + "The council now wants a tram instead, which would cost eleven times as much to build and take six years.";
    const cut = teaserOf(text)!;
    expect(cut.first).toBe("We tried buses for a year; they were late every morning and the drivers left for better pay in the city. ");
  });

  it("cuts a paragraph of an answer written in Greek after it, as after any other stop", () => {
    const cut = teaserOf(GREEK)!;
    expect(cut.rest).toHaveLength(2);
    expect(cut.first + cut.rest.join("")).toBe(GREEK);
  });

  it("ends the last sentence of a title written in Greek, when the question comes after the background", () => {
    const text = "Ζούμε σε ένα χωριό τετρακοσίων κατοίκων όπου έχει μείνει μόνο ένα μαγαζί ανοιχτό. "
      + "Κανείς εδώ δεν έχει διαχειριστεί ποτέ κατάστημα και η κοντινότερη αγορά απέχει τριάντα χιλιόμετρα. "
      + "Πρέπει η κοινότητα να αγοράσει το μαγαζί;";
    const ink = titleInkOf(text)!;
    expect(ink.lead).toBe("Πρέπει η κοινότητα να αγοράσει το μαγαζί;");
    expect(ink.before + ink.lead + ink.after).toBe(text);
  });

  it("after a Greek letter in text that is not Greek (a symbol: \"the value of μ\") it is a semicolon: the real question stays the title's sentence", () => {
    const text = "We measure the value of μ; then we compare it with what the older instruments found over the last eleven years. "
      + "Is that enough for a paper in a good journal?";
    const ink = titleInkOf(text)!;
    expect(ink.lead).toBe("Is that enough for a paper in a good journal?");
    expect(ink.before).toBe("We measure the value of μ; then we compare it with what the older instruments found over the last eleven years. ");
    expect(ink.before + ink.lead + ink.after).toBe(text);
  });

  it("a title that is not Greek and ends in a Greek letter and a semicolon does not ask there", () => {
    const text = "Explain how the drag on a small sphere in our wind tunnel changes with the speed of the air over eleven weeks of runs. "
      + "In our notes, and in the two older papers we follow, the viscosity of the air is written as μ;";
    const ink = titleInkOf(text)!;
    expect(ink.before).toBe("");
    expect(ink.lead).toBe("Explain how the drag on a small sphere in our wind tunnel changes with the speed of the air over eleven weeks of runs. ");
  });
});
