import { describe, expect, it } from "vitest";
import {
  DEBATE_WORK, debatesADay, debatesAMonth, hundredthsOfPlus, monthTotal, workTimesFreeMonth
} from "../../apps/ui/lib/billing/planWork.js";

describe("the plans page's debate counts", () => {
  it("reads a plan's size as the plans answer writes it, and nothing else", () => {
    expect(hundredthsOfPlus("0.04")).toBe(4);
    expect(hundredthsOfPlus("0.5")).toBe(50);
    expect(hundredthsOfPlus("1")).toBe(100);
    expect(hundredthsOfPlus("15")).toBe(1500);
    for (const other of ["", "1.", ".5", "0.045", "-1", "1e3", "three"]) expect(hundredthsOfPlus(other), other).toBeNull();
  });

  it("names Free's own count, and a paid size's by its multiple of Plus", () => {
    expect(debatesAMonth("FREE", "0.04")).toBe(DEBATE_WORK.free.debatesAMonth);
    expect(debatesAMonth("PLUS", "1")).toBe(12);
    expect(debatesAMonth("PRO", "3")).toBe(36);
    expect(debatesAMonth("MAX", "15")).toBe(180);
    expect(debatesAMonth("PRO", "2.5")).toBe(30);
    expect(debatesAMonth("PRO", "0")).toBeNull();
    expect(debatesAMonth("PRO", "x")).toBeNull();
  });

  it("counts a day's debates rounded down, and names none when not one fits", () => {
    expect(debatesADay("1")).toBe(2);
    expect(debatesADay("3")).toBe(6);
    expect(debatesADay("1.75")).toBe(3);
    expect(debatesADay("0.49")).toBeNull();
    expect(debatesADay("x")).toBeNull();
  });

  it("never names a larger multiple of a Free month than is sure", () => {
    // "0.04" is rounded down: Free may be nearly 0.05 of Plus, so the multiple is taken against 0.05.
    expect(workTimesFreeMonth("1", "0.04")).toBe(20);
    expect(workTimesFreeMonth("3", "0.04")).toBe(60);
    expect(workTimesFreeMonth("15", "0.04")).toBe(300);
    expect(workTimesFreeMonth("1", "0.05")).toBe(16);
    // Under twice a Free month there is nothing to boast of; with no Free plan there is nothing to compare with.
    expect(workTimesFreeMonth("1", "0.6")).toBeNull();
    expect(workTimesFreeMonth("1", null)).toBeNull();
    expect(workTimesFreeMonth("1", "x")).toBeNull();
  });

  it("rounds a month's total down to two leading digits", () => {
    expect(monthTotal(5, 45)).toBe(220);
    expect(monthTotal(12, 200)).toBe(2400);
    expect(monthTotal(12, 10)).toBe(120);
    expect(monthTotal(12, 25)).toBe(300);
    expect(monthTotal(36, 200)).toBe(7200);
    expect(monthTotal(3, 9)).toBe(27);
  });
});
