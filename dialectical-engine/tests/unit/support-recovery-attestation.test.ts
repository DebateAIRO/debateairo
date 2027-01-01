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

// The product's name became DebateFirst. A record names the owner only where the owner had already signed the text and the name is the
// one thing that moved (the catalog, the privacy-consent pair); docs/missions/debatefirst-rename/OWNER-SIGNOFF-support-kb.md holds the
// bytes and the earlier signatures. The app-navigation pair does not hold the name, so its records stay.
const BRAND_NAME_EVIDENCE = "docs/missions/debatefirst-rename/OWNER-SIGNOFF-support-kb.md";
const BRAND_NAME_OWNER_REVIEW = Object.freeze({
  reviewedBy: "OWNER",
  reviewerSession: "debatefirst-rename-2026-12-31 (Claude Code desktop; the owner ordered on 2026-12-31 that the product's name become DebateFirst everywhere; the name is the only change since the owner's earlier signature of this text, and the owner was not shown the text again)",
  reviewedOn: "2026-12-31",
  evidence: BRAND_NAME_EVIDENCE,
  ratifiedBy: "V",
  ratifiedOn: "2026-12-31",
});
// The product-identity pair: the owner signed it with the product's earlier name and has not been shown it with the new one, so its
// records are SOL and say so until the owner signs this text.
const RENAMED_IDENTITY_REVIEW = Object.freeze({
  reviewedBy: "SOL",
  reviewerSession: "renamed-signed-text-2026-12-31 (the owner signed this text on 25 December 2026 with the product's earlier name; the product's name became DebateFirst on 31 December 2026 (docs/missions/debatefirst-rename/OWNER-SIGNOFF-support-kb.md), and the name is the one thing that changed since; no separate editor read it and the owner has not been shown this text with the new name)",
  reviewedOn: "2026-12-31",
  evidence: "docs/missions/debate-languages/OWNER-SIGNOFF-support-kb-provider-names.md",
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
const S05_KEYS = new Set(["account-access.en", "account-access.ro", "budget-tier-choice.ro",
  "debate-topic-and-description.ro", "getting-started-debate.ro",
  "risk-tier-choice.ro", "support-cases.ro", "support-status-limits.en", "support-status-limits.ro"]);
// The privacy-consent pair (13 cookies and 9 storage items, signed by the owner on 24 December 2026,
// docs/missions/debate-languages/OWNER-SIGNOFF-support-kb-9-storage-items.md) carries BRAND_NAME_OWNER_REVIEW since the rename.
// 25 December 2026: six articles, English and Romanian, signed by the owner (docs/missions/debate-languages/OWNER-SIGNOFF-support-kb-provider-names.md):
// product-identity says who runs the assistant and who receives a person's text; the other five describe today's debate page and data export.
const PROVIDER_NAMES_OWNER_REVIEW = Object.freeze({
  reviewedBy: "OWNER",
  reviewerSession: "97b94779-c86f-4bf5-992f-13f1bfb7ba34 (Claude Code desktop, Pending work before dezbatere.ro upload; the owner signed the six texts in the chat, 25 December 2026)",
  reviewedOn: "2026-12-25",
  evidence: "docs/missions/debate-languages/OWNER-SIGNOFF-support-kb-provider-names.md",
  ratifiedBy: "V",
  ratifiedOn: "2026-12-25",
});
const PROVIDER_NAMES_IDS = new Set(["ai-transparency", "debate-workspace-menus", "export-json", "guide-how-it-works", "product-identity", "unsupported-capabilities"]);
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
// The owner read the articles app-navigation, settings-help-menus and support-cases, English and Romanian, and chose three wordings
// for app-navigation. Their chat texts stood behind a line to open, and it is not known whether he opened it, so the chat texts'
// records are SOL and say so. The sign-off file holds his answer and the texts.
const NAVIGATION_SETTINGS_HUMAN_IDS = new Set(["app-navigation", "settings-help-menus", "support-cases"]);
const NAVIGATION_SETTINGS_HUMAN_EVIDENCE = "docs/missions/debate-languages/OWNER-SIGNOFF-support-kb-navigation-settings-human.md";
const NAVIGATION_SETTINGS_HUMAN_CHAT_REVIEW = Object.freeze({
  reviewedBy: "SOL",
  reviewerSession: "three-help-articles-2026-12-27 (a builder joined the owner's approved wordings into this chat text and a second AI compared it with them; on 27 December 2026 the owner answered yes on the article's card, where this text stood behind a line to open; it is not known whether he opened it)",
  reviewedOn: "2026-12-27",
  evidence: NAVIGATION_SETTINGS_HUMAN_EVIDENCE,
  ratifiedBy: "",
  ratifiedOn: "",
});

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
  ["ai-transparency", "en", "7ab54b1b9ba7c6216c04f1aae7e3837176018ba45246fd0f6087015581110763", "cf0d62be4be209e0f613b5ed866f6e4e8b3bcd8d90dae440000023f5790be5fa", "a116a35102a2208d4713e6df95e77148543f90cc5128e7374c869c4a2d2e32bd"],
  ["ai-transparency", "ro", "6a6f3f0cd43682e4a3f2e2c175ec5d69f11987df2f922e13255e54d2d669436d", "9a5714a2cc093dfcc7c6d0f7b12d7a34b8353fa01201502c3b6b2dc23a06518a", "1ed5b299185d47f438cc1eddf41b3f3838a2abc9ac9bb907d1460844d3520b0f"],
  ["app-navigation", "en", "6686b4183623c60bd4823efc4faa4c8699aaddb52f0c33c754169e3b924387e3", "b15932d1e5a1c923ac4700141ec5846a1c0e69133446813d8adb6cc108d59375", "a209a9b290d382ae6c45582a8d075f3da581fa5cc80c2c98cc05730eebed96f1"],
  ["app-navigation", "ro", "2845fafc2f50f7c505cfa17020b24685bc7f5e26338f5db6002770c9845e3463", "b2a54fc33097e802cce1bdd225d070ad9a758574a56869e5681d56dae8e6ecdb", "20bf1d4ee3354add660f595545958fef995caf8d7fadfceaf85dcaf37d9663ed"],
  ["browse-public-debates", "en", "8059a2e46af231765a80f61854752aa5a9ec49e60c95dc715eb3e82a39618fad", "c5c6d262a33abda6c4cf76024cfaa5f42c2b51f2e3242ae3ed3d3bf157ba1034", "c5294a4cae6fc88b300ec64634fbbb2531e7eef783bed814f387834804f21bb6"],
  ["browse-public-debates", "ro", "0fb2aa501c0980af4afb52520c10e51ca0814266bd2258b1f727fa52d16e0241", "87cb63222b2a74f1c75e4d25c28e69e35de0673049d4be055f7de201459e0897", "37bd679ea02946cbdcf7948c7d1345376592335f4e8bde3b2e78adf339e0f40d"],
  ["budget-tier-choice", "en", "a49d563ef7bfec75ed179a70adb54c25947aa9cbe4db557698eacc84d1d3c683", "e6d5adf85f44c3fd1aaa2c70d095f6f2474723a5b72393d4a006f0206fa64104", "cb920483c56311f42b1adf89c581320a4a5344dcc90028fa458ad6028867d601"],
  ["budget-tier-choice", "ro", "cf06b479e61a00510082943d904c7999e2375fba942c6fd2670894e34b20b89a", "b593d7c0ed2d166849df568cb76bf3873a04d4fca4604908ccf6cd626d67e892", "c32cf5a845ad6fa8d51cef9952430b27c8579ca9f4d42e8dfcb2e1ef58d10690"],
  ["debate-topic-and-description", "en", "695b7b405e599260acd7c5a51f897f46b52b238f2860a20168cd14cfdc176bad", "290097ca24858424c4bc2a6845182a9c1cbcd0214c6a3109e2b32cf7e0bd0f56", "7234ce24457ad97fe943e93b1caf0e28a8d74e30aa1748f1d29b158cdcba67b7"],
  ["debate-topic-and-description", "ro", "1a07bb0133eca4b8039984945b3f58137f1b6c1d77d74b59b30c37cb2aec2a64", "0dfb64e716c3c402ff62538e682d8b2ca04edfc45d840a140f20e4120585db32", "7b8d200c8c31b60c633111556f4957847a0194069c4596be88600383d554cc6c"],
  ["debate-workspace-menus", "en", "bb3ee13eeb174d6265a980c3838b45e5ed33285910757f59666827e2139a6d42", "fff8d05f79a2ba1171ed9b5bf025f65346d663eea0605ddb44fdc6099029c703", "fff8d05f79a2ba1171ed9b5bf025f65346d663eea0605ddb44fdc6099029c703"],
  ["debate-workspace-menus", "ro", "3b19182a3d9646b90acadae76592ba2c4e6b9fce307ca7f44fb3aa276752c242", "904d48caf0fbaee29769c6c46ca308cde837914a8bb476751adb2340aac10ab4", "904d48caf0fbaee29769c6c46ca308cde837914a8bb476751adb2340aac10ab4"],
  ["delete-a-private-debate", "en", "ecb340c8a317b82fbaa060c1d1b8840ef03b57f28fd2d78864bfd348371afce0", "233cc1a4385cb709cbb5c23b345c3d2c215aec3507fae93b7bd9c8d9a7c5969e", "a3ef34c66ac4cd438be2d1ca36bd551aeaa8062e66f3a19641f184368f5ca2b6"],
  ["delete-a-private-debate", "ro", "77a76700d6e7dddc43505d46d1eb292f84621e8b9f70306fc108dfe1061adfc8", "48a79bb15437ff9aee066e2d7bc43d50ffa1e0a3ddf846e22c19fdd949825212", "982b1328852aa5e134c264786a6134de1b4d5d4166c2aad6569bf4f07b38bdaa"],
  ["export-json", "en", "9a6b58bf8dd0b9392204b8f8af06b33ed85e5b5cb3b30c3bcfffb1f44f406785", "0a5168606dddf239aa991b83097a6a8ebacd1671926f1cd6ff16c8ff50635981", "0a5168606dddf239aa991b83097a6a8ebacd1671926f1cd6ff16c8ff50635981"],
  ["export-json", "ro", "cb362d7bec80e82093155bbb85661e4288d631b08249097b38cfdff010221997", "98041aec52406f111c997ff39eba6af8642b3172e22dba18f04be246202bf82a", "98041aec52406f111c997ff39eba6af8642b3172e22dba18f04be246202bf82a"],
  ["getting-started-debate", "en", "a438b7c7a91342dee7c5edb2efe48e586be2cc33d9a2eafabaadad2882f6f9e8", "059900a11c6ec871145ee61e4aaca7214c76c02e8dab61dbec67eb08e6a3017e", "c844161c3430edcfb0a195df7ffff6bcf82c0826ab454bf817631933649bed48"],
  ["getting-started-debate", "ro", "1edec9fe3ae21b3f1f4ea59e6be3e4124be7b5332bf5b29e1e2d31977cd4deca", "33a8fc6a0bd1dd38de5e0bdea12600a422f00d7d0d4819c7bc182554e0d9d734", "a5d2d9f051896716213aabe9f48c97257778ded6cb054dec0d7b32d615549c4a"],
  ["guide-how-it-works", "en", "0763e06b1cec669b6c318d18aad960b8d555cf9ced0bd8c2eb66d3f005127155", "d5f3870b5ee2390cfe21d3988162ada00eca9372935222af869f1856d3269a79", "d5f3870b5ee2390cfe21d3988162ada00eca9372935222af869f1856d3269a79"],
  ["guide-how-it-works", "ro", "b0e1c84aa3d0a6d9e572bea7f5ccb941dde9afa6b7b36d5df22ebb9cb3ccde2e", "20d5b6394536c15c6ad21c2abc2ec1b10cc19efc2849e1f3ebf528b1f014ae88", "20d5b6394536c15c6ad21c2abc2ec1b10cc19efc2849e1f3ebf528b1f014ae88"],
  ["privacy-consent", "en", "ef7789c77b0d1c8a93a69072f391ca79ef3274e6d5c84417d8b8cd8af507790d", "84049e4db4f1404b4a1e265522fcf1aa7d77c4cb2d99fd51e5bd0ea158944e73", "7dec4e531a38f501f7703d13c8b42a2cf502c97b5a1d8a2daae52d73bcdd5a59"],
  ["privacy-consent", "ro", "f8cf35d1d4434295e82d0b8206bed4aed4ea86ce6a77bb4d66278a0c6356b490", "cd2a0a382aa2d9dc6052fb2ec648535410adb08e5e792be6976ef9092fa056b0", "56493b72dcf62a722e7e80bf4ce1ad647b01e28d9d74e505f659b38fc8045057"],
  ["product-identity", "en", "51e3f8692d9253be698e5f9e2bc8d2a9170e4d56c3b8c90ae243b269aee9a4e5", "7f00b02840c4bbfa7c22af4d5027d7fc9fc503a38b0a1ee5f0187a8b709bd93c", "57d7dcfd84611b57b1fccdbc3c3f9bbfd558f77169c6e9c8543794778cf44831"],
  ["product-identity", "ro", "4729924e70694c5f497596e01f66b0ad699f6e8db30986bfb4d89eada9b16ebb", "890bcecd77c5ad6d4a105f2e91cb82424f2fcd75fdc1bbf17f90da31d5817863", "d763b5a6ffed3673d025648a28f243768a8e9e219d0659b7d47c63c4ef86c134"],
  ["public-answer-disclosure", "en", "61d56f01ff035362e1f914c60421fe1c782a3056ade12614b149f05ee76a13af", "60a27bba95e78ac17fc1216c033643bbe1d72f65165b52c11e648dbdc269edf5", "97aacd2bedecdd8d85d11d40e5d50f19133b40f208c19fe5596a275310ed2449"],
  ["public-answer-disclosure", "ro", "30008ba74a9957ef8ae51bd1fdf9c9e42b556dfd3d6ef21e0fbf02326304cca4", "1383cecd46eeada55d783e65e39f8d8d2717e7c46de79165153fc04a81e9ae64", "4963b641418c33acf975d910260a45c20ae29efed8d802ea7a02ff767501f02d"],
  ["publish-a-debate", "en", "de9b228a97db85a2d698261244fd673b59f901e528353e48b3d7f517b20cec72", "7b5a96bd61e669dc0251d91c0c34bd7dbe1913b33f0cec72ca35eabd1c2eb39a", "e4a1f1ff700c9ed6fe6ddb8351ede30de6e8d8b6f0e9145a9a0ccd30e3aecc1a"],
  ["publish-a-debate", "ro", "f84f19deb5e5465871020b36370ed37b4c932ff6e896eec6354d5e13748bad28", "2e4c0469601c8391568029df044c634eef61de4e9997b656efb869e41bdcbae7", "d147192e989cdda9b24a145e67d7ba59529ab910f059596696a36eeca7d2802b"],
  ["risk-tier-choice", "en", "3ca67a93a3b159c0b284b2bd75093fd9bc70e20d03c357f4ac1fdcb3df522715", "37a5e399d53e5c284febfd79f40fe36bfc611eddb254ccb9a758469e66557929", "7908d0b36c5c62a863ee064095bc3f528792d9588fba9f88c523ea978dffb7f2"],
  ["risk-tier-choice", "ro", "00cffb0532c7f79072da508618c3f2f0b5d93fac02dc5c574b662f3355032173", "cbdf51987dff98813c12728216ba81b88559869d2e165018698ed286dcb928a5", "3d938be89e4673f9958381aa1e652ce2ee377d38cb5701c689701391f8774874"],
  ["settings-help-menus", "en", "1f9d1e49c9ca519c8748b9068273bf7318f50dd93fbedcb0d807f212cb3aaba6", "36febaeabab1733866bd2216f55c1c643212264fa3157d37530bffd32ab723e4", "36febaeabab1733866bd2216f55c1c643212264fa3157d37530bffd32ab723e4"],
  ["settings-help-menus", "ro", "a1ba216e37d0fa78a48bf44859aa4dac6aba06d0f56a71892ac6572782ae879e", "078d7287216557c614cefcfed58b3a3946a0ac60e6e83d8c5cc78a19ba48d5dd", "078d7287216557c614cefcfed58b3a3946a0ac60e6e83d8c5cc78a19ba48d5dd"],
  ["support-cases", "en", "106b1a9b14bfac54ea5d2530cc0b8d7c08ebac6b91c4ad6756216c216134ec6f", "932f1191173a71cb233df4da26a761a6c142305e718c2481d4d42c0861f7fccb", "0ac79543a64caf13785b581605ec1aa9c02c96789f4c64d9b52371bd65c8a876"],
  ["support-cases", "ro", "d2ab7023e4662b6ef1aba0593e04fcb3d49045d22108a7547340351dd0ef817d", "dd3cb1671f072bb1bf8f5d7de595f3c47020de80366cd2c6ea00857d16739199", "432133985c6c51d1b5fad878dcdb24412b3cf590feb94ec598cc7cd574c8e2b3"],
  ["support-status-limits", "en", "f5344e3c0e5f0bec3bb3b5b10dff77b12a85d90233a6d7a7cf8a31f38cc7bfe7", "932f33969c279c6e7db4dc9d0d47fee7eb535b0d1cb593f9b9e9ccc743913385", "875854ecea195464759705f8035052bd5389c71a1acc439713326784bb5e2981"],
  ["support-status-limits", "ro", "ca0b2c95cbce0f684867a92c6f2551829b89c0c18e83b9c1af921a9f8af3d2be", "6976ed6a37edafff50ea7d0e82d31cc2fc82a6ee4f194cc1e13aa911904a093e", "f4a18f49bb1010aa86579a2eac64761a0ac85f6fbbe2afeba8495acbe2e084da"],
  ["unpublish-a-debate", "en", "5d66f53b182dd9831fe2668fe79220e27983465e9562cfbf95f121a971eb2882", "451eb3cecc223c356acfbfc69ce9075913f2228a6695e96808151cd871fbf1f5", "0f43b448db4c3cfa56ca26a07c752b3669d6045560b4f4799068f82a945a4529"],
  ["unpublish-a-debate", "ro", "d1024fe5f2fcc05831717b25c8506ecf00bf894454055a18fbd3ea990ab16e70", "015f8508669556550f4d6a8396c46902687594680103a67c22bfba369396a29b", "2a5b85d4046495d06e8a958716d711611f1b7ec339fcf83b627375aa86376db8"],
  ["unsupported-capabilities", "en", "dcf8cc22bbedf487308cf362bbe27ababe0f63d94e0fd92275e647905f3578a3", "97f075f426c8cbb8f276cded23264bf2acdf6505322a07a546090d220e7b6911", "97f075f426c8cbb8f276cded23264bf2acdf6505322a07a546090d220e7b6911"],
  ["unsupported-capabilities", "ro", "32adfeb80d29ebbc481300955594df8ce902f6370f54e40c02a847560af8fb53", "b55b204c18422a9ea3725b577928d318ab7e154391974814135996e452aa52c1", "b55b204c18422a9ea3725b577928d318ab7e154391974814135996e452aa52c1"],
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
        ...(id === "product-identity" ? RENAMED_IDENTITY_REVIEW : PROVIDER_NAMES_IDS.has(id) ? PROVIDER_NAMES_OWNER_REVIEW : NAVIGATION_SETTINGS_HUMAN_IDS.has(id) ? NAVIGATION_SETTINGS_HUMAN_CHAT_REVIEW : id === "unpublish-a-debate" ? R22_UNPUBLISH_CHAT_REVIEW : R22_CHAT_IDS.has(id) ? R22_CHAT_REVIEW : ["support-cases","settings-help-menus"].includes(id) ? S05_R2_OWNER_REVIEW : ["account-access","account-settings"].includes(id) ? ACCOUNT_FLOW_REVIEW : S05_KEYS.has(`${id}.${lang}`)
          ? S05_OWNER_REVIEW
          : id === "privacy-consent"
          ? BRAND_NAME_OWNER_REVIEW
          : S02_IDS.has(id)
          ? S02_OWNER_REVIEW
          : id === "support-cases"
            ? QUALITY_SUPPLEMENT_REVIEW
            : GUIDE_IDS.has(id)
          ? GUIDE_REVIEW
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
          "fb74cdf2d4e8404881a4c25b39aeccc81c95a0181a24c5b43b9140486a0bcb0a",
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
    // The owner read these three articles and answered yes to each. app-navigation's record also says that he did not see it once
    // more with the three wordings he chose.
    for (const id of NAVIGATION_SETTINGS_HUMAN_IDS) for (const lang of ["en", "ro"] as const) {
      const record = corpus.reviewManifest.articles.find((article) => article.id === id && article.lang === lang);
      expect(record).toEqual({
        id,
        lang,
        sha256: sha256(readFileSync(join(corpusDirectory, `${id}.${lang}.md`))),
        reviewedBy: "OWNER",
        reviewerSession: id === "app-navigation"
          ? "97b94779-c86f-4bf5-992f-13f1bfb7ba34 (Claude Code desktop, Pending work before dezbatere.ro upload; the owner read the article on a page and chose there three wordings that now stand in it; he did not see it once more with them; he answered in the chat, 27 December 2026)"
          : "97b94779-c86f-4bf5-992f-13f1bfb7ba34 (Claude Code desktop, Pending work before dezbatere.ro upload; the owner read this article on a page and answered yes in the chat, 27 December 2026)",
        reviewedOn: "2026-12-27",
        evidence: NAVIGATION_SETTINGS_HUMAN_EVIDENCE,
        ratifiedBy: "V",
        ratifiedOn: "2026-12-27",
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
      // The chat texts of app-navigation, settings-help-menus and support-cases are not among them: it is not known whether the owner read them.
      recoveryOwnerRatifiedCount: 7,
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
