/**
 * Lines of an answer, and whether each reads as a name and an amount ("Butter: 180 g"). Two readers follow the one rule and cannot share
 * code: the page's `resultRowOf` (apps/ui/lib/v4/endGameModel.ts) and the runner's `itemOf` (apps/runner/src/end-game-checks.ts). Each of
 * their tests runs over this list, so the two cannot drift. Made-up lines.
 */
export const ROW_SAMPLES: readonly (readonly [text: string, isRow: boolean])[] = [
  // A leader of dots, a tab, or "name: tail" with a short tail that starts as an amount.
  ["Strong flour ........ 500 g", true],
  ["Butter: 180 g", true],
  ["Starter\t120 g", true],
  ["Sugar … 90 g", true],
  // A sentence with numbers, a long tail, a line with no digit.
  ["Bake at 180 °C for 45 minutes", false],
  ["Note: rest the dough overnight before shaping it into the mould", false],
  ["Fold in the candied peel", false],
  ["Salt: a pinch", false],
  // A leader with nothing on one side.
  ["........ 500 g", false],
  ["Strong flour ........", false],
  // A leader needs an amount after it, and a dot before a digit is the amount's.
  ["Mix well… then rest", false],
  ["Knead ........ until smooth", false],
  ["Yeast ..... .5 g", true],
  ["Yeast ..... 0.5 g", true],
  // The amount side starts as an amount does and is at most 32 characters.
  ["Mix well… then rest 2 hours", false],
  ["Knead ........ about 10 minutes", false],
  ["Eggs ..... 2 large ones, at room temperature, beaten", false],
  ["Eggs ..... 2 large, beaten", true],
  [`Flour ..... 5${"0".repeat(32)}`, false],
  [`Flour ..... 5${"0".repeat(31)}`, true],
  // The colon's tail follows the same rule.
  ["Step 2: bake 20 min", false],
  ["Autumn term: older pupils start at 9:30", false],
  ["Note: rest 2 hours", false],
  ["הערה: לאפות 20 דקות", false],
  ["Flour: 500 g", true],
  ["Butter: ~200 g", true],
  ["Eggs: 3", true],
  ["Yeast: .5 g", true],
  ["Weeks 1 and 2: 15 minutes a day", true],
  ["Butter ..... ~200 g", true],
  // Only a vulgar fraction starts an amount alone.
  ["Note: ¹ see below", false],
  ["Note: ② see below", false],
  ["Milk: ½ cup", true],
  ["חלב: ⅓ כוס", true],
  // Ranges, times, fractions and decimals, in a right-to-left line.
  ["חלב: 20-25 דקות", true],
  ["חלב: 20–25 דקות", true],
  ["חלב: 1½ כוס", true],
  ["חלב: 1/2 כוס", true],
  ["חלב: ½ כוס", true],
  ["חלב: 9:30 בבוקר", true],
  ["חלב: .5 קג", true],
  ["חלב: 1,5 ק״ג", true],
  ["חלב: ~200 גרם", true],
  ["Sugar: .5 kg", true],
  ["Proof: <2 hours", true],
  // The full-width colon of Chinese and Japanese, usually with no space after it; between two digits it is a time or a ratio.
  ["黄油：180克", true],
  ["高筋面粉： 500 g", true],
  ["バター：約180g", false],
  ["牛乳：½カップ", true],
  ["烘烤时间：18：00", true],
  ["盐：少许", false],
  ["提示：静置2小时", false],
  ["18：00 开始烘烤", false],
  ["水和面粉按 1：2 混合", false],
  // A list marker before the line has no say in whether it is a row.
  ["- Butter: 180 g", true],
  ["• Butter ..... 180 g", true],
  ["1. Butter: 180 g", true],
  ["1.Butter: 180 g", true],
  ["2) Eggs: 3", true],
  ["24. Dezember: 3 Stunden", true],
  ["1. Bake at 180 °C for 45 minutes", false],
  ["- Salt: a pinch", false],
  ["3. Mix well… then rest 2 hours", false]
];
