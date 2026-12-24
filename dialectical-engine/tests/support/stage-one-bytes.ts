// The two debates whose bytes stage 1 itself sent (tests/integration/stage-one-bytes.test.ts, which says how to measure them again), and what it
// sent. A debate that began under stage 1 goes on in these very bytes (tests/integration/continued-debate-words.test.ts).
/** The commit of stage 1 they were measured at. If a repair of stage 1 changes what is sent there, measure again. */
export const STAGE_ONE_COMMIT = "af1c649a40";
/**
 * `legs`: the place and the fingerprint of each of the 66 calls that argue, sorted by place. This hash holds no other call. `judged`: the AI and
 * the fingerprint of the 264 checks and grades and the 2 gap calls, in the order of their own words: a check's place is its point's random id.
 */
export const STAGE_ONE_BYTES = Object.freeze({
  stopped: Object.freeze({ label: "stage-one", runNo: 20,
    legs: "a60d062673704e8bffaf872c2eb86fcc74b994d4c57007e5387217789ebe3609",
    judged: "ed0d4dedb588eecf1ed1973d98a38aa0f571d23393a3255723a4743b28f211f5" }),
  wayBack: Object.freeze({ label: "way-back", runNo: 21,
    legs: "386fd396d69eef98fe3ab9accee753ac997975c2dbfaa767e4d090d61b80fca5",
    judged: "4c21f9e1fdabc25282e4c33ac1ecb8e753789d25717c9a785a5a3a4076156700" })
});
