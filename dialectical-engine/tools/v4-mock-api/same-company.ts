import {
  oneCompanyMainTrustWordOf, oneCompanyTrustWord, publicTrustCounts, type PublicTrustSource, type TrustWord
} from "../../packages/contract/src/index.js";

/*
 * `samecompany=`: one-company debates whose points were checked by an AI of the same company (README "The same company's AI checks the
 * points"). Every reply is rewritten just before it is sent, so every seeded debate, public page, private copy and report shows it:
 *  - ONE_MODEL: one model wrote every point and checked it; TWO_MODELS: a second model of the same company checked it.
 *  - MIXED: as TWO_MODELS, but every third checked point was checked by an AI of another company, which had come back, and the debate's
 *    reads say so (`other_company_checked`).
 * A point agreed with by the same company carries the grey mark in place of its word, as the real reads serve it; the word of a path and of
 * the answer is withheld where it would be a sure one.
 */
export const SAME_COMPANY_MODES = ["OFF", "ONE_MODEL", "TWO_MODELS", "MIXED"] as const;
export type SameCompanyMode = (typeof SAME_COMPANY_MODES)[number];

type Loose = Record<string, unknown>;
const isLoose = (value: unknown): value is Loose => typeof value === "object" && value !== null && !Array.isArray(value);
const SURE_WORDS: ReadonlySet<unknown> = new Set(["SURE", "SURE_FOR_CASE"]);
const MARK = "SAME_COMPANY_AGREED" as const;
const WRITER = Object.freeze({ maker: "OpenAI", model_id: "gpt-5.6-luna" });
const SECOND = Object.freeze({ maker: "OpenAI", model_id: "gpt-5.6-sol" });
const OTHER = Object.freeze({ maker: "Anthropic", model_id: "claude-opus-5-5" });

/** `mode` MIXED: whether another company checked this point, by its name alone, so every read of it says the same. */
function checkedElsewhere(mode: SameCompanyMode, name: string): boolean {
  if (mode !== "MIXED") return false;
  let sum = 0;
  for (const letter of name.toLowerCase()) sum = (sum + letter.charCodeAt(0)) % 3;
  return sum === 0;
}

const lineage = (was: unknown, now: Readonly<{ maker: string; model_id: string }>): unknown => (isLoose(was) ? { ...was, ...now } : was);

/** One body as a debate of one company would be served; `pageOf`: a public page's own body by its reference, for the list row's counts. */
export function sameCompanyBody(mode: SameCompanyMode, body: unknown, pageOf: (ref: string) => unknown): unknown {
  if (mode === "OFF") return body;
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (!isLoose(value)) return value;
    const out: Loose = Object.fromEntries(Object.entries(value).map(([key, inside]) => [key, walk(inside)]));
    // A debate's own read, or its public page.
    if (mode === "MIXED" && out.one_company === true && (typeof out.run_ref === "string" || (typeof out.public_ref === "string" && "answer" in out))) {
      out.other_company_checked = "SOME";
    }
    // A point of an answer or of a public page.
    if (typeof out.node_id === "string" && "maker_lineage" in out && "review" in out) {
      out.maker_lineage = lineage(out.maker_lineage, WRITER);
      const checker = checkedElsewhere(mode, out.node_id) ? OTHER : mode === "ONE_MODEL" ? WRITER : SECOND;
      if (isLoose(out.review)) out.review = { ...out.review, reviewer_lineage: lineage(out.review.reviewer_lineage, checker) };
      return out;
    }
    // A point a rewritten path counts.
    if (typeof out.node_id === "string" && SURE_WORDS.has(out.word) && !checkedElsewhere(mode, out.node_id)) return { ...out, word: null, mark: MARK };
    // A point a report keeps.
    if (typeof out.text === "string" && "side" in out && SURE_WORDS.has(out.trust) && !checkedElsewhere(mode, out.text)) return { ...out, trust: null, mark: MARK };
    // A running path's findings.
    if (typeof out.path_id === "string" && Array.isArray(out.findings) && out.findings.length > 0) {
      const findings = out.findings as { node_ref: string; text: string; trust: TrustWord }[];
      const agreed = findings.filter((finding) => SURE_WORDS.has(finding.trust) && !checkedElsewhere(mode, finding.node_ref));
      return { ...out, findings: findings.filter((finding) => !agreed.includes(finding)),
        ...(agreed.length === 0 ? {} : { same_company_agreed: agreed.map(({ node_ref, text }) => ({ node_ref, text })) }) };
    }
    // A chosen path's answer so far; the answer's own word from its paths'.
    if ("rests_on" in out && "what_changed" in out && "trust" in out) return { ...out, trust: oneCompanyTrustWord(out.trust as TrustWord | null, true) };
    if ("main_trust" in out && Array.isArray(out.paths)) {
      out.main_trust = oneCompanyMainTrustWordOf((out.paths as { outcome: Parameters<typeof oneCompanyMainTrustWordOf>[0][number] }[]).map((path) => path.outcome), true);
    }
    // A path of a report: its own word, withheld.
    if (typeof out.line === "string" && "level" in out && "trust" in out) out.trust = oneCompanyTrustWord(out.trust as TrustWord | null, true);
    if (typeof out.public_ref === "string" && out.trust_counts !== undefined) {
      const page = pageOf(out.public_ref);
      const counted = page === undefined ? null : publicTrustCounts({ ...(walk(page) as PublicTrustSource), one_company: true });
      if (counted !== null) out.trust_counts = counted;
    }
    return out;
  };
  return walk(body);
}
