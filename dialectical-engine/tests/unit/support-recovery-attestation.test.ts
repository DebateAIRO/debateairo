import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  createHelpCorpusSnapshotLookup,
  loadHelpCorpus,
} from "../../packages/support-kb/src/index.js";

const sha256 = (value: string | Buffer): string =>
  createHash("sha256").update(value).digest("hex");

const corpusDirectory = fileURLToPath(
  new URL("../../packages/support-kb/content/", import.meta.url),
);
const componentPath = fileURLToPath(
  new URL("../../packages/support-kb/recovery/components.json", import.meta.url),
);
const manifestPath = fileURLToPath(
  new URL("../../packages/support-kb/reviews/manifest.json", import.meta.url),
);

// SYNC3 (DL6-F4, the owner's standing rule): the review manifest's evidence
// locators are repository-relative — a path into one contributor's home
// directory may not ride a file the API loads at boot. The reviews, reviewers,
// sessions, dates and every article/projection/fallback hash are unchanged.
const REVIEW = Object.freeze({
  reviewedBy: "SOL",
  reviewerSession: "01a09ef7-e096-7c31-9b35-806840028cf0",
  reviewedOn: "2026-09-15",
  evidence:
    "docs/missions/support-conversation-20260914/reviews/EDITORIAL-RECOVERY-p2.md",
  ratifiedBy: "",
  ratifiedOn: "",
});

// DebateFirst (31 December 2026): the product's name changed on the owner's order. A record names the owner only where the
// owner had already signed the text and the name is the one thing that moved (the catalog, the privacy-consent pair, the
// Romanian product-identity pair); every other renamed text stays SOL and says the owner has not read it.
// docs/missions/debatefirst-rename/OWNER-SIGNOFF-support-kb.md holds the bytes and the earlier signatures.
const BRAND_NAME_EVIDENCE = "docs/missions/debatefirst-rename/OWNER-SIGNOFF-support-kb.md";
const BRAND_NAME_SOL_SESSION = "debatefirst-rename-2026-12-31 (the product's name became DebateFirst on the owner's order of 2026-12-31; nothing else changed, no separate editor read it and the owner has not read this text)";
const BRAND_NAME_OWNER_REVIEW = Object.freeze({
  reviewedBy: "OWNER",
  reviewerSession: "debatefirst-rename-2026-12-31 (Claude Code desktop; the owner ordered on 2026-12-31 that the product's name become DebateFirst everywhere; the name is the only change since the owner's earlier signature of this text, and the owner was not shown the text again)",
  reviewedOn: "2026-12-31",
  evidence: BRAND_NAME_EVIDENCE,
  ratifiedBy: "V",
  ratifiedOn: "2026-12-31",
});
// The English product-identity pair: SOL since 17 September 2026, never signed by the owner.
const IDENTITY_REVIEW = Object.freeze({
  reviewedBy: "SOL",
  reviewerSession: BRAND_NAME_SOL_SESSION,
  reviewedOn: "2026-12-31",
  evidence: BRAND_NAME_EVIDENCE,
  ratifiedBy: "",
  ratifiedOn: "",
});

const GUIDE_REVIEW = Object.freeze({
  reviewedBy: "SOL",
  reviewerSession: "01a09ef7-e096-7c31-9b35-806840028cf0",
  reviewedOn: "2026-09-17",
  evidence:
    "docs/missions/support-conversation-20260914/reviews/GUIDE_EDITORIAL_RECHECK.md",
  ratifiedBy: "",
  ratifiedOn: "",
});

// 2026-09-24: the owner read the /ai-transparency article pair (EN + RO) in chat and
// signed it; the review manifest records it as an OWNER review (reviewedBy "OWNER",
// ratifiedBy "V") with a committed sign-off note as evidence. The catalogue as a whole
// carries the same signature, its only change since the Sol review being that entry.
const OWNER_REVIEW = Object.freeze({
  reviewedBy: "OWNER",
  reviewerSession: "64e6601d-82f1-4fa9-b44d-7ba92d6346ae (coordinator session; the owner read the EN and RO texts in chat and answered 'signed')",
  reviewedOn: "2026-09-24",
  evidence: "docs/missions/support-conversation-20260914/reviews/OWNER-SIGNOFF-ai-transparency.md",
  ratifiedBy: "V",
  ratifiedOn: "2026-09-24",
});

// The merged catalogue (paid plans P24, 2026-10-02): #62's signed catalogue plus the nine paid-plan pages under #62's
// per-locale names. The owner read the nine entries (EN + RO labels) and the merged fingerprint in chat and signed it
// (docs/missions/paid-plans/OWNER-SIGNOFF-billing-pages-catalog.md, "Merge with origin/dev"); #62's articles and recovery rows keep S02's and S05's signatures below.
const CATALOG_REVIEW = Object.freeze({"reviewedBy": "SOL", "reviewerSession": "/root/dev_auth_integration_recovery", "reviewedOn": "2026-10-06", "evidence": "docs/missions/account-onboarding/dev-integration-kb-editorial.md"});
const ACCOUNT_FLOW_REVIEW = Object.freeze({...CATALOG_REVIEW, ratifiedBy:"", ratifiedOn:""});
// cookie-compliance S02 (SPEC-v2 R10): the owner's V0 signature of the catalogue, the 8 rewritten articles and
// their 8 recovery rows. The orchestrator writes reviewerSession, reviewedOn and ratifiedOn at V0
// (probes/ARCH-CC-S02/s02-sign.py); until then this case is RED on the branch by design. The session is
// blank on purpose: the loader refuses a blank session, so no manifest can match this pin before V0
// writes V's (REV-S02 p1 SD-N1 — a placeholder string here was itself a loader-valid OWNER record).
const S02_OWNER_REVIEW = Object.freeze({
  reviewedBy: "OWNER",
  reviewerSession: "6f8863c5-3b17-4860-99d7-b3543f7474c7 (Claude Code desktop, cookie-compliance orchestrator chat, V answered the V0-1 question on 2026-10-01)",
  reviewedOn: "2026-10-01",
  evidence: "docs/missions/cookie-compliance/OWNER-SIGNOFF-S02-support-kb.md",
  ratifiedBy: "V",
  ratifiedOn: "2026-10-01",
});
// cookie-compliance S05 (SPEC-v4 R08): the owner's V1 signature of 12 article files and 13 recovery rows. The
// orchestrator writes reviewerSession, reviewedOn and ratifiedOn at V1 (probes/ARCH-CC-S05/s05-sign.py); until then
// this case is RED on the branch by design (blank session: the loader refuses it, so no manifest can match early).
const S05_OWNER_REVIEW = Object.freeze({
  reviewedBy: "OWNER",
  reviewerSession: "6f8863c5-3b17-4860-99d7-b3543f7474c7 (Claude Code desktop, cookie-compliance orchestrator chat, V answered the V1 question on 2026-10-01)",
  reviewedOn: "2026-10-01",
  evidence: "docs/missions/cookie-compliance/OWNER-SIGNOFF-S05-support-kb.md",
  ratifiedBy: "V",
  ratifiedOn: "2026-10-01",
});
const S05_R2_OWNER_REVIEW = Object.freeze({"reviewedBy": "OWNER", "reviewerSession": "f43657c1-25f1-4ea5-94dd-fd90bc3b599f", "reviewedOn": "2026-10-23", "evidence": "docs/missions/synthesis-flag/OWNER-SIGNOFF-S05-support-kb.md", "ratifiedBy": "V", "ratifiedOn": "2026-10-23"});
const S05_KEYS = new Set(["account-access.en", "account-access.ro", "ai-transparency.ro", "budget-tier-choice.ro",
  "debate-topic-and-description.ro", "debate-workspace-menus.ro", "getting-started-debate.ro", "guide-how-it-works.ro",
  "risk-tier-choice.ro", "support-cases.ro", "support-status-limits.en", "support-status-limits.ro", "unsupported-capabilities.ro"]);
// The privacy-consent pair (13 cookies and 9 storage items, signed by the owner on 24 December 2026,
// docs/missions/debate-languages/OWNER-SIGNOFF-support-kb-9-storage-items.md) carries BRAND_NAME_OWNER_REVIEW since the rename.
// 22 December 2026: the Romanian texts of these two articles say „IA" instead of "AI", signed by the owner
// (docs/missions/translation/OWNER-SIGNOFF-support-kb-ro-ia.md). The English texts keep their records.
const RO_IA_OWNER_REVIEW = Object.freeze({
  reviewedBy: "OWNER",
  reviewerSession: "97b94779-c86f-4bf5-992f-13f1bfb7ba34 (Claude Code desktop, Pending work before dezbatere.ro upload; the owner answered the help-article question on 2026-12-22)",
  reviewedOn: "2026-12-22",
  evidence: "docs/missions/translation/OWNER-SIGNOFF-support-kb-ro-ia.md",
  ratifiedBy: "V",
  ratifiedOn: "2026-12-22",
});
// The Romanian product-identity pair, signed with them on 22 December 2026, carries BRAND_NAME_OWNER_REVIEW since the rename.
const S02_IDS = new Set(["privacy-consent", "settings-help-menus", "app-navigation", "account-settings"]);

const QUALITY_REVIEW = Object.freeze({
  reviewedBy: "SOL",
  reviewerSession: "01a09ef7-e096-7c31-9b35-806840028cf0",
  reviewedOn: "2026-09-20",
  evidence:
    "docs/missions/support-conversation-20260914/reviews/GUIDE_QUALITY_REVIEW.md",
  ratifiedBy: "",
  ratifiedOn: "",
});

const QUALITY_SUPPLEMENT_REVIEW = Object.freeze({
  ...QUALITY_REVIEW,
  evidence:
    ".hermes/reports/support-conversation-20260914/evidence/GUIDE_QUALITY_REVIEW-wording-supplement.json",
});

// R22 (2026-11-01): the owner read and approved the four public-debate articles on a question card. That reading covers
// the English article bodies, so the article records are OWNER; the Romanian records say the card showed English only.
// The card did not show the chat texts, so these recovery rows are not the owner's: three keep the lane's record, and
// the fourth pair names its later changes. The fourth article changed after that reading, so its records are SOL until the owner reads it.
const R22_SIGNOFF = "docs/missions/support-conversation-20260914/reviews/OWNER-SIGNOFF-r22-public-articles.md";
const R22_OWNER_SESSION = "254b8d87-040e-44fc-bef6-c5c6150a7428 (coordinator session, the owner's second public card on 2026-11-01;";
const R22_CHAT_REVIEW = Object.freeze({
  reviewedBy: "SOL",
  reviewerSession: "r22-public-lane-2026-11-01",
  reviewedOn: "2026-11-01",
  evidence: "docs/superpowers/plans/2026-10-31-r22-owner-changes.md decision 13",
  ratifiedBy: "",
  ratifiedOn: "",
});
const R22_UNPUBLISH_CHAT_REVIEW = Object.freeze({
  reviewedBy: "SOL",
  reviewerSession: "r22-report-button-2026-11-01 (the Report link became the Report button, decision 35 of 2026-11-01; no separate editor read it and the owner has not read this chat text)",
  reviewedOn: "2026-11-01",
  evidence: R22_SIGNOFF,
  ratifiedBy: "",
  ratifiedOn: "",
});
const R22_CHAT_IDS = new Set(["publish-a-debate", "delete-a-private-debate", "public-answer-disclosure"]);
// The navigation article and its chat texts changed after the owner read them: the landing no longer links to a
// sample transcript, and its button says Ask a question. Until the owner reads the new text, its records are SOL.
const APP_NAVIGATION_EVIDENCE = "docs/missions/synthesis-flag/OWNER-SIGNOFF-S05-support-kb.md";
const APP_NAVIGATION_CHAT_REVIEW = Object.freeze({
  reviewedBy: "SOL",
  reviewerSession: "release-wording-2026-11-19 (the landing's Transcripts link was removed and Start a round became Ask a question; no separate editor read it and the owner has not read this chat text)",
  reviewedOn: "2026-11-19",
  evidence: APP_NAVIGATION_EVIDENCE,
  ratifiedBy: "",
  ratifiedOn: "",
});

// The support-cases and settings-help-menus articles, English and Romanian, now say the help chat saves each conversation
// for 12 months; the owner signed the older text, so these four records are SOL until the owner reads the new one.
const HELP_CHAT_SAVES_CHAT_REVIEW = Object.freeze({
  reviewedBy: "SOL",
  reviewerSession: "help-chat-saves-2026-12-11 (the help chat saves each conversation for 12 months; no separate editor read it and the owner has not read this chat text)",
  reviewedOn: "2026-12-11",
  evidence: "docs/missions/synthesis-flag/OWNER-SIGNOFF-S05-support-kb.md",
  ratifiedBy: "",
  ratifiedOn: "",
});
const HELP_CHAT_SAVES_KEYS = new Set(["support-cases.en", "settings-help-menus.en", "support-cases.ro", "settings-help-menus.ro"]);

const GUIDE_IDS = new Set([
  "app-navigation",
  "settings-help-menus",
  "support-status-limits",
]);

const EXPECTED = [
  ["account-access", "en", "819d4fe7ce40b241a28f26122c4ba81e9b2b05071604c47358fc0c5ef0af6498", "57f2565e54ea4bde4fbf624dcc8ccddfc1c2e7d67eac18052470dd511962975c", "57f2565e54ea4bde4fbf624dcc8ccddfc1c2e7d67eac18052470dd511962975c"],
  ["account-access", "ro", "a0f08ec4f5862b24350a6a8e750d688be0e45337a3d0fab055ecd541f35f1f72", "73af487d0a2fbd1f4824f678bf78cd756deee6ab4190d467f26a777d4e5e331a", "73af487d0a2fbd1f4824f678bf78cd756deee6ab4190d467f26a777d4e5e331a"],
  ["account-settings", "en", "41e826b5d3c07aa6b2f9651072aa4902babb66dd2a5f4f5e41dd5e15106433b2", "bf677b042f9ecf290defa774541729c00faa3fb276864c07f464a126516171de", "bf677b042f9ecf290defa774541729c00faa3fb276864c07f464a126516171de"],
  ["account-settings", "ro", "f887ccbfcc05fb99a095a451e6b2b872cdc3d85135a3e3eadd0496d80d10b21c", "5b8a424ec1749c7578a92aa44165d41f4d100a743375395dd201ad4a82ba8958", "5b8a424ec1749c7578a92aa44165d41f4d100a743375395dd201ad4a82ba8958"],
  ["ai-transparency", "en", "b2d3c4dc1ee4d40d46a30861aede89faf2bf092e2800e6b978cdf0c66acc6388", "a84af8cfaea76ce84a29bd9f8d8fffbcd37457c61ffdca349af0dfaf18f1ae9e", "a116a35102a2208d4713e6df95e77148543f90cc5128e7374c869c4a2d2e32bd"],
  ["ai-transparency", "ro", "266457a205f0364d138e4654ca4bdee07a9b0962edda657d1545c052e97ac184", "c8f4e1805a200f593e528e18866f506712c8d4ce57fe9d5a0feee5d7d3ae61ad", "1ed5b299185d47f438cc1eddf41b3f3838a2abc9ac9bb907d1460844d3520b0f"],
  ["app-navigation", "en", "b00e373cc32d65cf5030284ceb2b26944d6b59e804cdeb133b837b7e8b1a9110", "b01d868a22a45b301634464e927371f41dd3856ebe6f943d3c39df9e34ca5c30", "5f72d0d447cb61481951585f2bc42d3a0c5450ab504c1c8204a0c1a78505360a"],
  ["app-navigation", "ro", "d961c01e8e5af0af35ffa7c0df8fddbb617998fe6b31b34cc65ca457ae5fcb47", "1b38d0bba1e67870e7fcb1862b6cc3dc7731f4ffc338f897115e78b14c9b906e", "ce9355e41bd2e02b7197e69b09391bc44c4e3f5dfd57859ae54aca289df630c1"],
  ["browse-public-debates", "en", "8059a2e46af231765a80f61854752aa5a9ec49e60c95dc715eb3e82a39618fad", "c5c6d262a33abda6c4cf76024cfaa5f42c2b51f2e3242ae3ed3d3bf157ba1034", "c5294a4cae6fc88b300ec64634fbbb2531e7eef783bed814f387834804f21bb6"],
  ["browse-public-debates", "ro", "0fb2aa501c0980af4afb52520c10e51ca0814266bd2258b1f727fa52d16e0241", "87cb63222b2a74f1c75e4d25c28e69e35de0673049d4be055f7de201459e0897", "37bd679ea02946cbdcf7948c7d1345376592335f4e8bde3b2e78adf339e0f40d"],
  ["budget-tier-choice", "en", "a49d563ef7bfec75ed179a70adb54c25947aa9cbe4db557698eacc84d1d3c683", "e6d5adf85f44c3fd1aaa2c70d095f6f2474723a5b72393d4a006f0206fa64104", "cb920483c56311f42b1adf89c581320a4a5344dcc90028fa458ad6028867d601"],
  ["budget-tier-choice", "ro", "cf06b479e61a00510082943d904c7999e2375fba942c6fd2670894e34b20b89a", "b593d7c0ed2d166849df568cb76bf3873a04d4fca4604908ccf6cd626d67e892", "c32cf5a845ad6fa8d51cef9952430b27c8579ca9f4d42e8dfcb2e1ef58d10690"],
  ["debate-topic-and-description", "en", "695b7b405e599260acd7c5a51f897f46b52b238f2860a20168cd14cfdc176bad", "290097ca24858424c4bc2a6845182a9c1cbcd0214c6a3109e2b32cf7e0bd0f56", "7234ce24457ad97fe943e93b1caf0e28a8d74e30aa1748f1d29b158cdcba67b7"],
  ["debate-topic-and-description", "ro", "1a07bb0133eca4b8039984945b3f58137f1b6c1d77d74b59b30c37cb2aec2a64", "0dfb64e716c3c402ff62538e682d8b2ca04edfc45d840a140f20e4120585db32", "7b8d200c8c31b60c633111556f4957847a0194069c4596be88600383d554cc6c"],
  ["debate-workspace-menus", "en", "e3f92be13a7d880e259c331e2c5dc3881abd9693e1846b90fcddafeda151170d", "d4da3f54b348b1c78dad80b67cbe1db12d196f396e6385c2dc0d2fd0ef5d0f34", "28525e3135cc7b623a00f52d7f9aa520579959f4238bb51117866ad3ba89bcce"],
  ["debate-workspace-menus", "ro", "8ad990c00886c52fb547cac2d5f4d3351d5c0fc48b937d36ec8e3459fedbf6b1", "b9a0bf0de664fcb0b6548121e532e4bcbf27861d68614fef9cbb00563f3f87ec", "5e558ff25dda284435df41eca3e9de5f6b1f940f95cb0b8a3126801bba415e97"],
  ["delete-a-private-debate", "en", "ecb340c8a317b82fbaa060c1d1b8840ef03b57f28fd2d78864bfd348371afce0", "233cc1a4385cb709cbb5c23b345c3d2c215aec3507fae93b7bd9c8d9a7c5969e", "a3ef34c66ac4cd438be2d1ca36bd551aeaa8062e66f3a19641f184368f5ca2b6"],
  ["delete-a-private-debate", "ro", "77a76700d6e7dddc43505d46d1eb292f84621e8b9f70306fc108dfe1061adfc8", "48a79bb15437ff9aee066e2d7bc43d50ffa1e0a3ddf846e22c19fdd949825212", "982b1328852aa5e134c264786a6134de1b4d5d4166c2aad6569bf4f07b38bdaa"],
  ["export-json", "en", "c31c5bd3a2eb80e1352f27431e459f8272ae37605a9988210cff2aa82d6b7ea5", "690569195ed4098fd00b5bf102658f9bd26b2610897ca816163f8abb2a47946d", "6abec339af9fc96715c8964a17341461db4042701acb1f54e1e9deea37421afb"],
  ["export-json", "ro", "5016b1370fbbd83ed2e647cfdeb8a2c10b4052ef8861807abed2ee4b0ae8f02b", "70c63bd09f0577e45c6c20ab542013cf6caba0e2f0290782f4d6589ef868720f", "78dc48a23f8a2de1e4af205d26f1d743a9000ed2c375437b0cfe2acb66d82cd3"],
  ["getting-started-debate", "en", "a438b7c7a91342dee7c5edb2efe48e586be2cc33d9a2eafabaadad2882f6f9e8", "059900a11c6ec871145ee61e4aaca7214c76c02e8dab61dbec67eb08e6a3017e", "c844161c3430edcfb0a195df7ffff6bcf82c0826ab454bf817631933649bed48"],
  ["getting-started-debate", "ro", "1edec9fe3ae21b3f1f4ea59e6be3e4124be7b5332bf5b29e1e2d31977cd4deca", "33a8fc6a0bd1dd38de5e0bdea12600a422f00d7d0d4819c7bc182554e0d9d734", "a5d2d9f051896716213aabe9f48c97257778ded6cb054dec0d7b32d615549c4a"],
  ["guide-how-it-works", "en", "05316f05e559cd866948ab7f464a681d6875fe8aad5143e956eeb20077bc46c5", "758085d81051393bd3520c43c84a23689a652c5dc6b15e0154a46a1fcf7cd528", "c1ed3a89b00d46ac7f1710280ef768f9d66adec20d20aaa18815596e6a5c2265"],
  ["guide-how-it-works", "ro", "c396a00502bb96aaf7e981d20482a4068ba14f4d796fb1f8079162d3aa5b0568", "f34118491cc1fdfd73f1a810c00e6acd298928a51cb906710179ec8e644599b7", "cbf7d875d34bbb3a6a9ae338cb47a622340ddb3de3f6c1278336b1515d52a872"],
  ["privacy-consent", "en", "ef7789c77b0d1c8a93a69072f391ca79ef3274e6d5c84417d8b8cd8af507790d", "84049e4db4f1404b4a1e265522fcf1aa7d77c4cb2d99fd51e5bd0ea158944e73", "7dec4e531a38f501f7703d13c8b42a2cf502c97b5a1d8a2daae52d73bcdd5a59"],
  ["privacy-consent", "ro", "f8cf35d1d4434295e82d0b8206bed4aed4ea86ce6a77bb4d66278a0c6356b490", "cd2a0a382aa2d9dc6052fb2ec648535410adb08e5e792be6976ef9092fa056b0", "56493b72dcf62a722e7e80bf4ce1ad647b01e28d9d74e505f659b38fc8045057"],
  ["product-identity", "en", "9052fe5d14c37f5507667bc3ec524837455722d8ae440d0c0bb20b49684dd022", "45ef3286815bc6b42a91a89125851a2a84cd8a8e19515473799ff37b4999b4fe", "9f6e1021574fe6d27116b437573019f1ec68f14a50873b10f1c10567ad106513"],
  ["product-identity", "ro", "034c2442a4480f0a4262f06397441070c0fd1fe508efccc22d9494774f4d18ae", "599cd894098a207d776519c6eb23749b22c45a52020520671c925ebe66366752", "cc4d1252dea2679fa791ba8f9f2cb8b2a56de634875e4172fa1598f9cdcd6698"],
  ["public-answer-disclosure", "en", "61d56f01ff035362e1f914c60421fe1c782a3056ade12614b149f05ee76a13af", "60a27bba95e78ac17fc1216c033643bbe1d72f65165b52c11e648dbdc269edf5", "97aacd2bedecdd8d85d11d40e5d50f19133b40f208c19fe5596a275310ed2449"],
  ["public-answer-disclosure", "ro", "30008ba74a9957ef8ae51bd1fdf9c9e42b556dfd3d6ef21e0fbf02326304cca4", "1383cecd46eeada55d783e65e39f8d8d2717e7c46de79165153fc04a81e9ae64", "4963b641418c33acf975d910260a45c20ae29efed8d802ea7a02ff767501f02d"],
  ["publish-a-debate", "en", "de9b228a97db85a2d698261244fd673b59f901e528353e48b3d7f517b20cec72", "7b5a96bd61e669dc0251d91c0c34bd7dbe1913b33f0cec72ca35eabd1c2eb39a", "e4a1f1ff700c9ed6fe6ddb8351ede30de6e8d8b6f0e9145a9a0ccd30e3aecc1a"],
  ["publish-a-debate", "ro", "f84f19deb5e5465871020b36370ed37b4c932ff6e896eec6354d5e13748bad28", "2e4c0469601c8391568029df044c634eef61de4e9997b656efb869e41bdcbae7", "d147192e989cdda9b24a145e67d7ba59529ab910f059596696a36eeca7d2802b"],
  ["risk-tier-choice", "en", "3ca67a93a3b159c0b284b2bd75093fd9bc70e20d03c357f4ac1fdcb3df522715", "37a5e399d53e5c284febfd79f40fe36bfc611eddb254ccb9a758469e66557929", "7908d0b36c5c62a863ee064095bc3f528792d9588fba9f88c523ea978dffb7f2"],
  ["risk-tier-choice", "ro", "00cffb0532c7f79072da508618c3f2f0b5d93fac02dc5c574b662f3355032173", "cbdf51987dff98813c12728216ba81b88559869d2e165018698ed286dcb928a5", "3d938be89e4673f9958381aa1e652ce2ee377d38cb5701c689701391f8774874"],
  ["settings-help-menus", "en", "cd0617f306e5f245fe245dee53ca2a582f486b93d2fcda57b70c136b22b7d11d", "022b625b96e3ee87a83fbfe30a374f6dee48eebed9cad33087640af70d4c6396", "022b625b96e3ee87a83fbfe30a374f6dee48eebed9cad33087640af70d4c6396"],
  ["settings-help-menus", "ro", "7088f050584604c629210e1f82a5c6ec0f4c50e8897d01e0ecd70a12ebdb3a41", "a61978797da260bc155d808bd01b15f1cfbf239319332527286fcb03ce062b46", "a61978797da260bc155d808bd01b15f1cfbf239319332527286fcb03ce062b46"],
  ["support-cases", "en", "1173d1ef4fd1892f548f90a8f923e9d8eddf22e798ed2424f9e0fb2230b0480d", "133ade4c5d3f92e75dbb1cf715007378e07b4f196ac9de82a95db8c13d8fada4", "bdf8886d520d0cda4866eb8beca0733c34903556a9f5a93fa8ab660564afddf7"],
  ["support-cases", "ro", "9debda584b199463252dc00f44cbfeddb5e64000a49c2218bd655fc5912bced6", "100f5c760f8f94d7aaee1a0b37042b4d85b42db69771e9ab911dfb8588eb4e37", "dd8cd00a0ad5ce0fef5351c6fdc300aaaec5d511e61ea0eafe91715f311e2c6d"],
  ["support-status-limits", "en", "f5344e3c0e5f0bec3bb3b5b10dff77b12a85d90233a6d7a7cf8a31f38cc7bfe7", "932f33969c279c6e7db4dc9d0d47fee7eb535b0d1cb593f9b9e9ccc743913385", "875854ecea195464759705f8035052bd5389c71a1acc439713326784bb5e2981"],
  ["support-status-limits", "ro", "ca0b2c95cbce0f684867a92c6f2551829b89c0c18e83b9c1af921a9f8af3d2be", "6976ed6a37edafff50ea7d0e82d31cc2fc82a6ee4f194cc1e13aa911904a093e", "f4a18f49bb1010aa86579a2eac64761a0ac85f6fbbe2afeba8495acbe2e084da"],
  ["unpublish-a-debate", "en", "5d66f53b182dd9831fe2668fe79220e27983465e9562cfbf95f121a971eb2882", "451eb3cecc223c356acfbfc69ce9075913f2228a6695e96808151cd871fbf1f5", "0f43b448db4c3cfa56ca26a07c752b3669d6045560b4f4799068f82a945a4529"],
  ["unpublish-a-debate", "ro", "d1024fe5f2fcc05831717b25c8506ecf00bf894454055a18fbd3ea990ab16e70", "015f8508669556550f4d6a8396c46902687594680103a67c22bfba369396a29b", "2a5b85d4046495d06e8a958716d711611f1b7ec339fcf83b627375aa86376db8"],
  ["unsupported-capabilities", "en", "6e7f19d6d7c00fe4d10660e4dff7ad52e16ae8ff3d85cea13717780af586ec6f", "784bf45291c975c87dd6bb1a11f5b1812ecbefc7f0f52ee5cfb66dbdb4f6e9bd", "4feec8aa3b78a1d52916a3484adce247fb94a68b2107c1d5816fdc9c29e7f41f"],
  ["unsupported-capabilities", "ro", "b2ebdc765ec96488ec564c1b5cd00d9d3f9e390abaf17cd5868ec7b505197f85", "b8d3adac101ca1f2814fa32e3b7cd307ed497f3158881dc834ea7cd2d5136da4", "b223418e6d366bd25ac2d36bfc64b43c40206776c1fc298839327349e721b8d0"],
  ["view-public-debate", "en", "995068c814cec3ba1dd0f0ecf320bea04fc8c66acc9703b8cd70cec72cfca053", "c0185e375681e9d609b041f1e7fbbc1e33bd4c4c6489a3ea715fd52797ba35ab", "6d06676fd87b3c96b5194ea459eec98846f322ef28a7890a1261667a37f71ac5"],
  ["view-public-debate", "ro", "9faf157365acb8b560208eb822cda7cd42c83e845d2a551853ea5c97ccf9c260", "b084890fbed2cc9e663966f07ddeff0be6c3bef33bbfb9edfb6b8f38d579df40", "a69efa62f629372892e35d12f5d258c93409e4ca585205c7616bb637e01e7de6"],
] as const;

describe("production Support recovery attestation", () => {
  it("admits the exact separately reviewed 46-record corpus as a deterministic immutable snapshot", () => {
    const componentBytes = readFileSync(componentPath);
    const components = JSON.parse(componentBytes.toString("utf8")) as {
      components: Array<{
        id: string;
        lang: "en" | "ro";
        articleSha256: string;
        modelProjection: string;
        fallback: string;
      }>;
    };
    const reviewManifest = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;

    const corpus = loadHelpCorpus(corpusDirectory, {
      reviewManifest,
      recoveryComponents: componentBytes,
      requireReviewedRecovery: true,
    });

    const expectedRows = EXPECTED.map(
      ([id, lang, articleSha256, modelProjectionSha256, fallbackSha256]) => ({
        id,
        lang,
        articleSha256,
        modelProjectionSha256,
        fallbackSha256,
        ...(HELP_CHAT_SAVES_KEYS.has(`${id}.${lang}`) ? HELP_CHAT_SAVES_CHAT_REVIEW : id === "ai-transparency" && lang === "ro" ? RO_IA_OWNER_REVIEW : id === "product-identity" && lang === "ro" ? BRAND_NAME_OWNER_REVIEW : id === "unpublish-a-debate" ? R22_UNPUBLISH_CHAT_REVIEW : id === "app-navigation" ? APP_NAVIGATION_CHAT_REVIEW : R22_CHAT_IDS.has(id) ? R22_CHAT_REVIEW : ["support-cases","settings-help-menus","ai-transparency"].includes(id) ? S05_R2_OWNER_REVIEW : ["account-access","account-settings"].includes(id) ? ACCOUNT_FLOW_REVIEW : S05_KEYS.has(`${id}.${lang}`)
          ? S05_OWNER_REVIEW
          : id === "privacy-consent"
          ? BRAND_NAME_OWNER_REVIEW
          : S02_IDS.has(id)
          ? S02_OWNER_REVIEW
          : id === "ai-transparency"
          ? OWNER_REVIEW
          : id === "debate-workspace-menus"
          ? QUALITY_REVIEW
          : id === "support-cases"
            ? QUALITY_SUPPLEMENT_REVIEW
            : GUIDE_IDS.has(id)
          ? GUIDE_REVIEW
          : id === "product-identity"
            ? IDENTITY_REVIEW
            : REVIEW),
      }),
    );
    expect(corpus.reviewManifest).toMatchObject({
      schemaVersion: 2,
      catalog: {
        sha256:
          "8fe28e75468bef55334d4328b40339d0d7ef72a85b9553db702e1d9fc96a009a",
        // The owner signed the catalog on 23 October 2026; the product-identity area's label is the only change since.
        ...BRAND_NAME_OWNER_REVIEW,
      },
      recovery: {
        componentFileSha256:
          "63ca3558810eb4ca4337ac8dcdcdcd95278d6c906aa1ab18779871d820c46847",
        components: expectedRows,
      },
    });
    expect(corpus.reviewManifest.articles).toHaveLength(42);
    // The owner read unpublish-a-debate WITHOUT the sentence restored on the owner's ruling of 2026-11-01 and without the Report button. Its records must not claim that reading until the owner reads this text.
    for (const lang of ["en", "ro"] as const) {
      const record = corpus.reviewManifest.articles.find((article) => article.id === "unpublish-a-debate" && article.lang === lang);
      expect(record).toEqual({
        id: "unpublish-a-debate",
        lang,
        sha256: sha256(readFileSync(join(corpusDirectory, `unpublish-a-debate.${lang}.md`))),
        reviewedBy: "SOL",
        reviewerSession: "r22-report-button-2026-11-01 (the Report link became the Report button, decision 35 of 2026-11-01; the owner has not read this text)",
        reviewedOn: "2026-11-01",
        evidence: R22_SIGNOFF,
      });
    }
    // The owner read app-navigation before the landing changed. Its records must not claim that reading for this text.
    for (const lang of ["en", "ro"] as const) {
      const record = corpus.reviewManifest.articles.find((article) => article.id === "app-navigation" && article.lang === lang);
      expect(record).toEqual({
        id: "app-navigation",
        lang,
        sha256: sha256(readFileSync(join(corpusDirectory, `app-navigation.${lang}.md`))),
        reviewedBy: "SOL",
        reviewerSession: BRAND_NAME_SOL_SESSION,
        reviewedOn: "2026-12-31",
        evidence: BRAND_NAME_EVIDENCE,
      });
    }
    for (const id of R22_CHAT_IDS) {
      for (const lang of ["en", "ro"] as const) {
        const record = corpus.reviewManifest.articles.find((article) => article.id === id && article.lang === lang);
        expect(record).toMatchObject({
          sha256: sha256(readFileSync(join(corpusDirectory, `${id}.${lang}.md`))),
          reviewedBy: "OWNER",
          reviewedOn: "2026-11-01",
          evidence: R22_SIGNOFF,
          ratifiedBy: "V",
          ratifiedOn: "2026-11-01",
        });
        expect(record?.reviewerSession.startsWith(R22_OWNER_SESSION)).toBe(true);
        expect(record?.reviewerSession).toContain(lang === "en"
          ? "the owner read this article's English body on the card"
          : "the card showed the English body only, so the owner approved the article without reading this Romanian text");
      }
    }
    expect(corpus.entries.map(({ id, lang }) => `${id}.${lang}`)).toEqual(
      EXPECTED.map(([id, lang]) => `${id}.${lang}`),
    );
    expect(corpus).toMatchObject({
      shippedCount: 23,
      ignoredCount: 0,
      // These two count front matter and the review file: the four R22 articles are signed in the review file, their front matter stays blank.
      previewReviewedCount: 21,
      ownerRatifiedCount: 2,
      recoveryReviewedCount: 23,
      // app-navigation's chat texts are SOL until the owner reads them, so one owner-ratified pair fewer; the English
      // support-cases and settings-help-menus chat texts changed after the owner signed them, so two fewer again.
      recoveryOwnerRatifiedCount: 3,
    });

    for (const [index, expected] of EXPECTED.entries()) {
      const [id, lang, articleSha256, modelProjectionSha256, fallbackSha256] = expected;
      const component = components.components[index];
      const entry = corpus.entries[index];
      expect(component).toMatchObject({ id, lang, articleSha256 });
      expect(entry).toMatchObject({
        id,
        lang,
        modelProjection: component?.modelProjection,
        fallback: component?.fallback,
        recoveryReview: expectedRows[index],
      });
      expect(sha256(readFileSync(join(corpusDirectory, `${id}.${lang}.md`)))).toBe(articleSha256);
      expect(sha256(component?.modelProjection ?? "")).toBe(modelProjectionSha256);
      expect(sha256(component?.fallback ?? "")).toBe(fallbackSha256);
      expect(Object.isFrozen(entry)).toBe(true);
      expect(Object.isFrozen(entry?.recoveryReview)).toBe(true);
    }

    const repeated = loadHelpCorpus(corpusDirectory, {
      reviewManifest,
      recoveryComponents: componentBytes,
      requireReviewedRecovery: true,
    });
    const lookup = createHelpCorpusSnapshotLookup(corpus);
    expect(repeated.kbVersion).toBe(corpus.kbVersion);
    expect(repeated.manifest).toBe(corpus.manifest);
    expect(lookup.currentVersion).toBe(corpus.kbVersion);
    expect(lookup.get(corpus.kbVersion)).toBe(corpus);
    expect(lookup.get("0".repeat(64))).toBeUndefined();
    expect(Object.isFrozen(corpus)).toBe(true);
    expect(Object.isFrozen(corpus.entries)).toBe(true);
    expect(Object.isFrozen(corpus.reviewManifest)).toBe(true);
    expect(Object.isFrozen(corpus.reviewManifest.recovery)).toBe(true);
    expect(Object.isFrozen(corpus.reviewManifest.recovery?.components)).toBe(true);
  });
});
