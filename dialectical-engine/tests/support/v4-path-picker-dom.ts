/** What a page test presses and reads on the ticked list, by a path's key; the pressing itself is each test's own. */
const need = (selector: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`nothing on the page for ${selector}`);
  return found;
};

export const pickBoxes = (): HTMLInputElement[] => [...document.querySelectorAll<HTMLInputElement>("[data-pick-box]")];
/** Every path on the list, ticked or not, linked or not, in the order on screen. */
export const listedKeys = (): string[] => pickBoxes().map((box) => box.dataset.pickBox!);
export const tickedKeys = (): string[] => pickBoxes().filter((box) => box.checked).map((box) => box.dataset.pickBox!);
/** How many paths Start would look into: every ticked row has its number, and a linked path has one for all of them. */
export const pathCount = (): number => document.querySelectorAll(".pk-num").length;
export const pickBox = (key: string): HTMLElement => need(`[data-pick-box="${key}"]`);
export const linkButton = (key: string): HTMLElement => need(`[data-pick-row="${key}"] [data-pick-act="link"]`);
/** While a path is being linked: the press on the one that goes with it. */
export const linkTarget = (key: string): HTMLElement => need(`[data-pick-target="${key}"]`);
/** A linked path, found by one of the paths in it. */
export const linkedGroup = (key: string): HTMLElement => {
  const group = need(`[data-pick-row="${key}"]`).closest<HTMLElement>("[data-pick-group]");
  if (group === null) throw new Error(`${key} is not linked`);
  return group;
};
export const groupButton = (key: string, act: "write" | "more" | "apart"): HTMLElement => {
  const button = linkedGroup(key).querySelector<HTMLElement>(`[data-pick-act="${act}"]`);
  if (button === null) throw new Error(`no ${act} on the linked path with ${key}`);
  return button;
};
export const joinedField = (key: string, field: "TITLE" | "QUESTION"): HTMLTextAreaElement | HTMLInputElement =>
  linkedGroup(key).querySelector<HTMLTextAreaElement | HTMLInputElement>(`[data-pick-field="${field}"]`)!;
/** The words of every path's row, and the titles in the joined words' boxes. */
export const rowTexts = (): string[] => [...document.querySelectorAll("[data-pick-row]")].map((row) => row.textContent ?? "");
export const joinedTitles = (): string[] => [...document.querySelectorAll<HTMLTextAreaElement>('[data-pick-field="TITLE"]')].map((field) => field.value);
