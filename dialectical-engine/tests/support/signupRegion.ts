// The root test typecheck has no React resolution; the render runner supplies React.
// @ts-expect-error -- React resolves in the UI render test project.
import { act } from "react";
import { REGION_COUNTRY_CODES } from "@debateai/kernel";

async function click(selector: string): Promise<void> {
  const button = document.querySelector<HTMLButtonElement>(selector);
  if (button === null) throw new Error(`Missing region control: ${selector}`);
  await act(async () => button.click());
}

export async function pickRegion(code: string, usState?: string): Promise<void> {
  if (!REGION_COUNTRY_CODES.includes(code)) throw new Error(`Unknown region code: ${code}`);
  // The picker opens on one searchable list of every country; with nothing typed, every country is in it.
  await click("#signup-region-trigger");
  await click(`.regionCountry[data-code="${code}"]`);
  if (code === "US" && usState !== undefined) {
    const select = document.querySelector<HTMLSelectElement>("#signup-region-state");
    if (select === null) throw new Error("Missing US state select");
    await act(async () => {
      select.value = usState;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
}
