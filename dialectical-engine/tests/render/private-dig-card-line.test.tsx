/**
 * A private dig's card on the map (migration 0197): while its rewrite is kept for a later try or another attempt (`retry: "DELAYED"`)
 * the card says the rewrite is late, not lost; once no attempt can come (NOT_FINISHED), or for a rewrite served before 0197, it says
 * the path was not rewritten, as before. Every reference here is made up.
 */
import { describe, expect, it } from "vitest";
import { digNote } from "../../apps/ui/components/v4/V4MapTree.js";
import { rewriteDelayed } from "../../apps/ui/lib/v4/mapModel.js";
import english from "../../apps/ui/messages/en/v4.json" with { type: "json" };

const DIG = "01970000-0000-4000-8000-000000000009";
const rewrite = (over: Record<string, unknown>) => ({ rewrite_id: "01970000-0000-4000-8000-000000000003", dig_run_id: DIG, dig_level: 1,
  dig_finished_at: "2026-11-29T11:00:00.000Z", state: "FAILED", failed_at: "2026-11-29T11:30:00.000Z", ...over });
const card = (over: Record<string, unknown>) => digNote({ state: "DONE", rewrite: rewrite(over) } as never, english);

describe("the dig's card on the private map", () => {
  it("says the rewrite is late, not lost, while it is DELAYED; that it was not rewritten once NOT_FINISHED or before 0197", () => {
    expect(card({ retry: "DELAYED" })).toBe(english["v4.rewrite.digCard.DELAYED"]);
    expect(card({ state: "WRITING", failed_at: undefined, retry: "DELAYED" })).toBe(english["v4.rewrite.digCard.DELAYED"]);
    expect(card({ retry: "NOT_FINISHED" })).toBe(english["v4.rewrite.digCard.REWRITE_FAILED"]);
    expect(card({})).toBe(english["v4.rewrite.digCard.REWRITE_FAILED"]);
    expect(rewriteDelayed(rewrite({ retry: "DELAYED" }) as never)).toBe(true);
    expect(rewriteDelayed(rewrite({ state: "READY", retry: "DELAYED" }) as never)).toBe(false);
  });
});
