# Provider contract facts for the Model providers page

Read on 2026-11-17 from each vendor's own pages and contract documents. These are the sources behind
the DeepInfra and Perplexity rows in `apps/ui/lib/legal/pages.ts`. The Anthropic and Google facts of
`2026-10-10-preview-provider-facts.md` still stand; this note adds to them.

It continues `2026-11-16-deepinfra-perplexity-facts.md`, which read the vendors' public pages a day
earlier. The two agree on DeepInfra; this note adds the text of its agreement. On Perplexity they
differ in one place: the earlier note found no terms specific to the Search API and so recorded "no
training" from the general API Terms. The Search Addendum below is those terms, and the row follows
it. Where Perplexity processes and how to contact it come from the earlier note.

These notes are not legal advice; the owner (and counsel, before the public site) confirms them.

## Is a data processing agreement in place?

Each of these is accepted together with the vendor's terms. None needs a signature or a request.

| Vendor | How the agreement is accepted | Source |
| --- | --- | --- |
| DeepInfra | Its Terms section 5(a) incorporate the agreement by reference; the agreement says it "is accepted by Customer upon Customer's acceptance of the Agreement, without the need for a separate signature" | https://deepinfra.com/terms (last modified 15 October 2026); the agreement, file dated 2026-10-05, from https://trust.deepinfra.com |
| Perplexity | Its API Terms section 6.1 incorporate the Data Processing Addendum by reference | https://www.perplexity.ai/hub/legal/perplexity-api-terms-of-service (updated 23 January 2026); https://www.perplexity.ai/hub/legal/dpa (updated 13 August 2026) |
| Anthropic | Its Commercial Terms incorporate the Data Processing Addendum by reference | https://www.anthropic.com/legal/data-processing-addendum |

NanoGPT (added 28 November 2026) is the exception: its terms carry no such agreement, and one exists only
after asking for it. See its section at the end.

## DeepInfra

| Fact | Value on the page | Source |
| --- | --- | --- |
| Where it processes | United States. "Serverless API and dedicated deployments both run in the US only. There is no EU or other non-US region" | Trust centre FAQ, https://trust.deepinfra.com |
| How long it keeps data | Not stored. Terms 7(b): it "will not retain, store, or log any Customer Data ... beyond the period strictly necessary to process and return the applicable request". The exceptions are data kept at the customer's written request for a support case (deleted within 30 days), metadata that holds no content, and records the law requires | https://deepinfra.com/terms, section 7(b) |
| Zero data retention | Yes, for the models DeepInfra hosts. We use neither its batch API nor longer cache retention, which are the two features with their own storage | Terms 7(b); trust centre FAQ |
| May it train on your data? | No. Agreement 3(g): it "will not use the Personal Information to train, fine-tune, develop, validate, or improve any artificial intelligence or machine learning model" | The agreement, section 3(g) |
| Transfer basis | EU standard contractual clauses, Modules 1 to 3, Irish law (agreement, Exhibit B). DeepInfra is not on the EU–US Data Privacy Framework list (searched 2026-11-17, no result), and its own FAQ says it is not certified | The agreement, section 7 and Exhibit B; https://www.dataprivacyframework.gov/list |
| Sub-processors | AWS and Google Cloud (infrastructure) and Stripe (payments), all in the United States | https://trust.deepinfra.com |
| Contact | policy@deepinfra.com; the agreement names dpo@deepinfra.com as the contact for people whose data it holds | https://deepinfra.com/privacy; the agreement, Exhibit A |

### Open: "Partner" models

The facts above cover only the models DeepInfra hosts itself. Its FAQ says models tagged "Partner" on
their model page "run on the partner's infrastructure, and the partner's data policy applies", and
names Qwen3.8-Flash as one of them. Its Terms 7(b) say the same: zero data retention "applies to
models hosted by Provider", and a third-party model is governed by "the applicable third party's
terms". The agreement, section 3(g), adds that by choosing such a model the customer instructs
DeepInfra to send the text to that third party.

`https://deepinfra.com/Qwen/Qwen3.8-Flash` carries the "Partner" tag (read 2026-11-17), and
Qwen3.8-Flash is in the line-up. DeepInfra does not say which company the partner is, where it
processes, or how long it keeps text. The owner asks DeepInfra. Until the answer is in, the partner
has a row of its own on the page (`DEEPINFRA_PARTNER_PROVIDER`), with every fact "[to confirm]".
(24 November 2026: Qwen3.8-Flash left the line-up and the row went; see `2026-11-24-partner-model-out.md`.)

## Perplexity (web search)

We call `POST https://api.perplexity.ai/search`. Perplexity's Search Addendum overrides its API Terms
for that endpoint, so the general API promises (no training, zero retention) do not apply to it.

| Fact | Value on the page | Source |
| --- | --- | --- |
| Company | Perplexity AI, Inc., United States | https://www.perplexity.ai/hub/legal/perplexity-api-terms-of-service |
| How long it keeps data | No period stated. Addendum 2.2: Perplexity "may retain, copy, distribute and otherwise use Search Data for its lawful business purposes, including the improvement and development of products and services". Search Data is the questions sent and the results returned | https://www.perplexity.ai/hub/legal/perplexity-api-terms-of-service-search (updated 22 September 2025), sections 1.1.1 and 2.2 |
| Zero data retention | No. Addendum 1.2.2: obligations for its other products, "e.g., ... zero data retention obligations", "do not apply to the Search Services" | Same page, section 1.2.2 |
| May it train on your data? | Yes, in the sense of the page's question: section 2.2 allows use to improve and develop its products. The Data Processing Addendum, section 5, says personal data "will not be used for training of Perplexity's large language models" | Same page, section 2.2; https://www.perplexity.ai/hub/legal/dpa, section 5 |
| Transfer basis | EU standard contractual clauses, Modules 2 and 3, Irish law (Data Processing Addendum, section 11). Perplexity is not on the EU–US Data Privacy Framework list (searched 2026-11-17, no result) | https://www.perplexity.ai/hub/legal/dpa; https://www.dataprivacyframework.gov/list |
| Where it processes | No region is named. The page says the United States, where Perplexity and every company its trust centre lists as working for it are | `2026-11-16-deepinfra-perplexity-facts.md` |
| Contact | legal-notices@perplexity.ai, the address the API Terms give for notices (section 11.6). Its privacy notice says it does not cover the API | `2026-11-16-deepinfra-perplexity-facts.md`; https://www.perplexity.ai/hub/legal/privacy-notice (updated 23 October 2026) |

### What a search carries

The models write each search themselves: 6 to 12 plain words that name the thing to find, "such as a
report, a statistic, a law, a study or an event", and the instruction ends "never put anything about
the person asking into a search" (`packages/judgement/src/web-prompts.ts`). The search adapter then
holds back any search that carries an email, phone, bank, card or ID number, or a web address with a
query string (`packages/providers/src/perplexity-search.ts`). So Perplexity receives a short phrase
about the topic, which can contain words from the person's question, and nothing that says who asked.

### Applied: the English texts say what web search is

The English Terms (the summary and section 8) and Privacy Policy (the summary, section 4 and section
5) said that the terms of DeepInfra, Anthropic and Perplexity do not allow training on your content.
That was not true of web search. They now say it of DeepInfra and Anthropic, and say of web search
what it receives (the short search phrases the models write) and what Perplexity's terms let it do
(keep them and the results, and use them for its own business, such as improving its search). The
register's intro and the Perplexity row say the same. English only: the version numbers stay 2.18 and
3.12. The other 34 languages still name Perplexity in the no-training sentences, and their Perplexity
row still gives the 30 days of the earlier note; they follow before release.

### Open: names of people in a search

Addendum 2.3: "Customer shall not submit Personal Data ... to the Search Services unless explicitly
authorized by Perplexity in writing". A person's name is personal data, and nothing holds a name back:
a debate about a politician's record produces searches that name the politician. Either Perplexity
authorises that in writing (the owner asks), or the adapter holds such searches back, which would
leave debates about public figures without web evidence.

## Google (kept for later)

Google LLC is listed as active under the EU–US Data Privacy Framework, covering non-HR data
(https://www.dataprivacyframework.gov/list, searched 2026-11-17). The Google row's transfer basis can
be filled from this when a build offers a Google model; today no row for Google is shown.

## Amazon Bedrock, for OpenAI's GPT Luna (the gate and the Register entry are built)

Read in full on 2026-11-17: the AWS Service Terms (last updated 5 November 2026), sections 1.14, 1.23,
1.24 and 50; the AWS Data Processing Addendum and its Supplementary Addendum; the OpenAI Services
Agreement - Amazon Bedrock (version June 2026); the Bedrock pages on data protection, data retention
and abuse detection; the model cards of GPT-5.6 Luna and GPT-6 Luna; the AWS sub-processor list; the
EU–US Data Privacy Framework list. The Register entry was added with the gate (see the end of this
section), from the table below.

### Two contracts, both accepted without a signature

| Contract | With whom | How it is accepted | Source |
| --- | --- | --- | --- |
| AWS Customer Agreement, with the Service Terms and the Data Processing Addendum | Amazon Web Services EMEA SARL, Luxembourg, for an account in Romania; the addendum also binds Amazon Web Services, Inc. | Service Terms 1.14.1: they "incorporate the AWS Data Processing Addendum ... when you use AWS Services to process Customer Data". 1.14.2 adds the Supplementary Addendum, 1.14.3 the EU standard contractual clauses | https://aws.amazon.com/service-terms/; https://aws.amazon.com/agreement/; https://aws.amazon.com/legal/aws-emea-countries |
| OpenAI Services Agreement - Amazon Bedrock | OpenAI Ireland Ltd., for a customer in the EEA | Effective "when Customer first accesses or uses the Services through Amazon Bedrock". Service Terms 50.12.1: "By using a third-party model, you agree to the applicable terms" | https://aws.amazon.com/legal/bedrock/third-party-models/ |

The OpenAI agreement carries no data processing addendum and no sentence on training. It does not need
one for our text, because OpenAI does not receive it (next table): Amazon is the only company that
processes what we send. The OpenAI agreement does bind us to OpenAI's usage policies and to its list of
supported countries, and its section 2.3 forbids, without written approval, a product that gives
third parties "general access to OpenAI models on a pass-through basis". A debate is not that, but a
feature that let a person chat freely with the model would come close.

### Facts for the row

| Fact | Value for the page | Source |
| --- | --- | --- |
| Company | Amazon Web Services EMEA SARL, Luxembourg | AWS Customer Agreement, section 12; AWS EMEA countries page (lists Romania) |
| Does OpenAI see the text? | No. "Users' inputs and model outputs are not shared with any model providers". The data retention page: "Amazon Bedrock does not share your content with model providers for any current mode". The data protection page: model providers "don't have access to Amazon Bedrock logs or to customer prompts and completions" | https://aws.amazon.com/bedrock/faqs/; https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html; https://docs.aws.amazon.com/bedrock/latest/userguide/data-protection.html |
| May it train on your data? | No. "AWS and the third-party model providers will not use any inputs to or outputs from Amazon Bedrock to train Amazon Nova, Amazon Titan, or any third-party models". Bedrock is also absent from Service Terms 50.3, the list of AI services whose content Amazon may use to improve them. Addendum section 3: AWS "will not access or use, or disclose to any third party, any Customer Data, except ... as necessary to maintain or provide the Services" or to comply with the law | https://aws.amazon.com/bedrock/faqs/; Service Terms 50.3; the addendum, section 3 |
| How long it keeps data | Up to 30 days, and only for requests an automatic filter flags: "For all OpenAI models other than [the open-weight ones], classifier-flagged traffic will be retained for up to 30 days for automated offline abuse detection". Service Terms 50.12.2 add that, on a suspected violation, Amazon "may review the Service inputs and outputs". Kept by Amazon, in the Region that answered the request, not passed to OpenAI | https://docs.aws.amazon.com/bedrock/latest/userguide/abuse-detection.html; Service Terms 50.12.2 |
| Zero data retention | No. For these models it exists only on request: "Eligible customers may request full ZDR through their AWS account team" | Same abuse detection page |
| Where it processes | Outside the EEA, whichever way we call it. Neither Luna model has an EU Region or an EU routing profile. In-Region exists only in the United States (GPT-5.6 Luna: N. Virginia, Ohio, Oregon; GPT-6 Luna: N. Virginia). The `us.` profile routes within the United States (and Canada when called from there). From an EU Region only the `global.` profile works, and it sends each request to any commercial AWS Region in the world | https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-56-luna.html; https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-6-luna.html; https://docs.aws.amazon.com/bedrock/latest/userguide/global-cross-region-inference.html |
| Transfer basis | For the United States: Amazon Web Services, Inc. is an active participant in the EU–US Data Privacy Framework, non-HR data, as a covered entity of Amazon.com, Inc. (list searched 2026-11-17). For any other country outside the EEA: the EU standard contractual clauses, which Service Terms 1.14.3 and the addendum's section 12.2 apply automatically | https://www.dataprivacyframework.gov/list; Service Terms 1.14.3; the addendum, section 12 |
| Sub-processors | Amazon's own companies that run each Region, listed per country. OpenAI is not on the list. A new one is announced 30 days ahead | https://aws.amazon.com/compliance/sub-processors/; the addendum, section 6.1 |
| Contact | aws-EU-privacy@amazon.com | https://aws.amazon.com/privacy/ (updated 17 November 2026) |

### Three settings the facts above depend on

1. Which way we call the model decides the "where" cell. With the United States only (in-Region, or the
   `us.` profile) the row can say "United States" and rest on the Data Privacy Framework. With the
   `global.` profile it has to say "any AWS Region in the world", on standard contractual clauses.
2. The retention mode stays `default` (or `inherit`, which falls back to it). The modes `aws_review`
   and `provider_data_share` allow more than the table says. Under `none` Bedrock blocks any model that
   requires retention, and the abuse detection page lists these models among them. Not tried on an
   account: the model's `allowed_modes`, read from `GET /v1/models/<model>`, settles it.
3. On the Responses API, `store` defaults to `true` under the `default` mode, which keeps every answer
   at Amazon so it can be fetched again. Each request sends `store: false`. The data retention page
   warns that this alone "does not guarantee zero data retention": the 30-day abuse copy of flagged
   requests still applies.

Also to know: Amazon writes to the email address of the AWS account when its abuse detection finds
something, and "may suspend your access" if nobody answers. That address has to be one somebody reads.

### How the build calls the model (20 November 2026)

The Amazon Bedrock gate (`deploy/preview-gate/v3/README-bedrock.md`) settles the three settings above this way:

1. The route is the United States one: the model id `us.openai.gpt-6-luna`, called from the Region `us-east-1`. The
   gate and the app refuse any other id, the worldwide route's included. The model card, read again that day: in-Region
   is "Not supported" in every European Region and there is no `eu.` route; from a European Region only the worldwide
   route can be called. So the row says "United States".
2. Nothing in the build touches the retention mode: it stays what the account has (`default`).
3. The gate calls the Chat Completions API, not the Responses API. Chat Completions has no stored answers, so the
   `store` setting does not exist there and nothing is kept for fetching again. The data retention page ties `store`
   to the Responses API throughout. The 30-day abuse copy of flagged requests applies either way.

The Register entry (`AMAZON_BEDROCK_PROVIDER` in `apps/ui/lib/legal/pages.ts`) carries the wording the owner approved on
20 November 2026; the page shows it once the API's targets reach Bedrock's address. The paragraphs of the Privacy Policy
and the Terms that name Amazon, approved the same day, follow in their own change.

## NanoGPT, for OpenAI's GPT Luna (a second way to reach the model; the gate is built, the wording is not approved yet)

Read on 2026-11-28: NanoGPT's Terms of Service (last updated 27 November 2026), its Privacy Policy (last updated
28 November 2026), its privacy page, its support page, the model's page, its public model list, and the account's own
settings pages. Measured the same day with the account's key: some thirty small calls, their replies and their cost.

NanoGPT does not run the model. It is a reseller: it receives the request and passes it to another company that runs
the model. That makes it different from every other row on the page, and weaker in three places (company behind it,
country, agreement), each marked "Open" below.

### The agreement

There is one contract, NanoGPT's Terms of Service, accepted by using the service. It is with NanoGPT LLC, "a U.S.
limited liability company"; the Terms are under the law of the State of California and give no postal address.

A data processing agreement is NOT part of those Terms. They say: "If your use requires a data-processing agreement,
business associate agreement, data-residency commitment, or other specific contractual protection, contact us before
submitting information that requires it. Using the Services or selecting a privacy feature does not by itself establish
such an agreement". So, unlike DeepInfra, Perplexity, Anthropic and Amazon, an agreement exists only once we have asked
for it and received it. **Open: ask support@nano-gpt.com for the agreement.**

The Terms also bind us to the maker's rules: "If you use OpenAI models, you agree to abide by the applicable OpenAI
Services Agreement and OpenAI Usage Policies".

### Facts for the row

| Fact | Value for the page | Source |
| --- | --- | --- |
| Company | NanoGPT LLC, United States | Terms of Service, first paragraph and the section on sanctions |
| Who runs the model? | Not stated. "We choose which provider serves each request, and if that provider is unavailable or returns an error, we may retry with another provider of the same model." "Some routes go through a gateway, which either runs the model itself or passes your request on to another company that does. OpenRouter, Amazon Bedrock and Microsoft Azure are some examples of the gateways we use; this is not a complete list." The model's page offers only "Auto" routing and says "Explicit provider selection is not available". No reply names the company. **Open: ask** | Privacy Policy, "Routing and fallbacks"; https://nano-gpt.com/models/text/openai/gpt-6-luna; the measured replies |
| Does OpenAI see the text? | Not known; it may. The row must not say that it does not | Same |
| May it train on your data? | NanoGPT itself: no. "We do not train on your Input or Output, and we do not sell your Content." The company behind it: not stated for this model; on a route classified as keeping nothing there is nothing kept to train on, but that is our reading, not their sentence | Terms of Service, "Uploaded Data" |
| How long it keeps data | NanoGPT itself: "NanoGPT does not log or retain prompt and response content as part of normal inference"; it keeps "limited non-content metadata ... for billing, reliability, and abuse prevention", and "if a model provider returns an error, its message can quote part of your text request; we keep it briefly in our operational logs". Storing requests is an option of the key that is off | https://nano-gpt.com/privacy, "Zero Data Retention is best effort" |
| Zero data retention | Declared, not verified. Our key is set to "ZDR only": "Requests use only routes whose provider states it keeps no prompts or outputs. If none can serve a request, it fails instead of going elsewhere." The classification covers "both the gateway and the company behind it". NanoGPT adds: "We cannot inspect or independently audit those providers' internal servers and infrastructure, so we ultimately rely on them to honor their claims", and "some providers and intermediaries, including OpenRouter, screen every request for child sexual abuse material, ZDR routes included, and may keep flagged content for human review and for reporting and preservation where the law requires it". A call with the key set this way was answered on 2026-11-28, so such a route exists for this model | https://nano-gpt.com/privacy; Privacy Policy, "Routing and fallbacks"; the key's settings page; the measured call |
| Where it processes | Not stated. "NanoGPT is a U.S. company, and our Services and providers may process information in the United States and other countries. Processing locations depend on the feature and provider route." The European Union is ruled out: the "EU only" setting lists as unavailable "GPT models (their required moderation check runs outside the EU)". **Open: ask** | Privacy Policy, "Processing locations"; the account's settings page, "EU inference for API keys" |
| Transfer basis | Not stated. "International transfers are subject to applicable legal requirements. Contact support@nano-gpt.com for information about the relevant processing locations and applicable transfer safeguards." **Open: ask** | Privacy Policy, "Processing locations" |
| What says who we are | Nothing about a person who uses our site: the request carries the debate text and no email, account, session or address of theirs. About our own NanoGPT account: "most routes [for OpenAI models] send a stable hashed account or session identifier to the model provider or the intermediary serving your request", and "Anonymized or Zero Data Retention routing ... do not disable it". It marks all our calls as coming from one customer of NanoGPT, not which person asked | Privacy Policy, "Stable identifiers sent to model providers" |
| Sub-processors | No list is published | Privacy Policy read in full |
| Contact | support@nano-gpt.com | Privacy Policy; https://nano-gpt.com/support |

### Two settings the facts above depend on

1. The key's "Data retention routing" stays on "ZDR only" (the key's row on NanoGPT's API page shows a "ZDR only"
   badge). On the other choice, "Anonymized", the request may go to a route that keeps the text under its own terms.
   The gate cannot see this setting; the gate's guide has the owner check it before the key goes in.
2. The key's "Request logging" stays off. Switched on, NanoGPT itself would store requests and answers for 1 to 30 days.

Also to know: NanoGPT's "API key masking" is on for the account. It swaps anything in a text that looks like an API key
for a placeholder before the model sees it and puts it back in the reply. It changes nothing a debate needs.

### What we asked NanoGPT, and what is still open

The owner's decision of 28 November 2026: the model may be seated through NanoGPT now, with the row saying that NanoGPT
is based in the United States and that we have written to it to confirm where the model runs. A private support ticket
went to NanoGPT from the account that day (28 November 2026, 21:42 UTC, on https://nano-gpt.com/support, where the
answer will also appear) with the questions that decide the rest of the row, the Privacy Policy and the Terms:

1. Which company runs this model for a "ZDR only" request, and in which country.
2. A data processing agreement, and the transfer safeguard it rests on.
3. Whether a list of the companies that receive request content exists.
4. What the company running the model keeps on a "ZDR only" route, if anything, and for how long.

So the row's sentences "we have written to NanoGPT" and "we have asked NanoGPT" are true. Until NanoGPT answers, zero
retention and training read "[to confirm]".

### NanoGPT takes Amazon's place in the texts (29 November 2026)

Amazon refuses OpenAI's models for the account (its "additional account-level access", granted only by AWS Sales), so
the model is not served by Amazon. The owner's decision of 29 November 2026: the texts name NanoGPT as the company the
model reaches us through, and say nothing of Amazon serving it; if Amazon serves it one day, the texts are changed again
first.

- **Privacy Policy 1.5 and Terms 1.3 (English).** The paragraph "A debate model through NanoGPT" replaces "A debate
  model through Amazon" in section 5 of the Privacy Policy and section 8 of the Terms. The sentences that listed
  "DeepInfra, Anthropic and Amazon" for training now list DeepInfra and Anthropic, and say that for NanoGPT the company
  behind it is not confirmed. The transfers paragraph says no mechanism is confirmed for NanoGPT. One sentence at the
  start of each regional annex says NanoGPT is the exception to "bound by a contract", for now. With Amazon's paragraph
  the sentence "OpenAI does not receive your text" goes; the new paragraph says the company may be OpenAI itself.
- **Amazon stays** where it sends account e-mails (Amazon Simple Email Service): another service, another paragraph.
- **The Register.** The page lists NanoGPT and no longer "Amazon (OpenAI models)". The server keeps every reviewed model
  address, Amazon's included (the app demands the whole reviewed list), so the app itself now holds the rule: Amazon's
  row is marked as not served, no new settings version may seat it, and a company whose only row is marked so is not
  answered for the page. The Amazon entry and its sentences stay in the code for the day Amazon opens; taking the mark
  off needs the Privacy Policy, the Terms and the Register to name Amazon again first.
- **The Amazon section above** ("Amazon Bedrock, for OpenAI's GPT Luna") keeps its facts for the day Amazon opens; they
  were true when read and are not what the site uses now.

## OpenAI, for its own GPT Luna (the gate and the Register entry are built; NanoGPT's route is replaced)

Read on 2026-12-15: OpenAI's Data Processing Addendum, its Services Agreement and its API guide "Your data". The site
calls GPT-6 Luna at OpenAI's own API (`api.openai.com`), so the company that receives the text is the company that makes
and runs the model, with nobody in between. This route replaces NanoGPT's: the app no longer seats NanoGPT's row in a new
settings version, and the Register no longer lists NanoGPT. NanoGPT's section above keeps its facts; they were true when
read and are not what the site uses now.

### Facts for the row

| Fact | Value for the page | Source |
| --- | --- | --- |
| Company | OpenAI Ireland Ltd, Ireland, for a customer in the European Economic Area | https://openai.com/policies/data-processing-addendum/ |
| Where it processes | In the United States and wherever OpenAI and its subprocessors work. No routing that keeps the text inside the European Union is in use | https://openai.com/policies/data-processing-addendum/; https://developers.openai.com/api/docs/guides/your-data |
| How long it keeps data | API requests and answers are kept for up to 30 days to detect abuse, longer only where the law requires it | https://developers.openai.com/api/docs/guides/your-data |
| Zero data retention | Not active for our account | https://developers.openai.com/api/docs/guides/your-data |
| May it train on your data? | No: the Services Agreement, section 4.2; data sharing with OpenAI is also off in our account | https://openai.com/policies/services-agreement/ |
| Transfer basis | What OpenAI Ireland passes to other OpenAI companies rests on the EU standard contractual clauses or an adequacy decision (the addendum, section 4.1) | https://openai.com/policies/data-processing-addendum/ |
| Contact | privacy@openai.com | https://openai.com/policies/eu-privacy-policy/ (section 13); the addendum names the same address |

### Two settings the facts above depend on

1. Every request carries `store: false`. Left out, the request follows the OpenAI project's own setting, which could keep
   the request and its answer.
2. Every request carries `service_tier: "default"`. Left out, the request follows the project's setting, which could bill
   the call at a dearer tier. The gate understands only a reply that says the default tier was used.
