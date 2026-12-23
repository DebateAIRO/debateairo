import { describe, expect, it } from "vitest";
import * as providers from "@debateai/providers";
import { evaluateAskAdmission, type RunCreationSettings } from "@debateai/api";
import { PLAN_TIER_ROSTERS, type AskRequest } from "@debateai/contract";
import { createRunnerProviderTopology } from "../../apps/runner/src/provider-topology.js";
import { framedFixturePacket } from "../support/framed-packet.js";
import { testReleaseKey } from "../support/releaseKey.js";
import { NEW_GRADING_RUN_SETTINGS } from "../support/newGradingSettings.js";

const MODEL="zai-org/GLM-5.3-Flash";
const REF="preview:fixture-a";
const CONFIG={deployment:"v3-preview",free_model_ids:[MODEL],requested_thinking_level:"high",budget_socket:"/run/debateai-v3-preview/provider-budget.sock",scope_id:"preview-synthetic-debate-20261004"};
const configured=[{providerRef:REF,maker:"Z.AI"}];
const row={provider_ref:REF,base_url:"https://api.deepinfra.com/v1/openai",model:MODEL,input_price_micros_per_million:150000,output_price_micros_per_million:500000,thinking_parameter:"reasoning_effort",thinking_levels:["high"],context_window_tokens:1048576};
const decoded=(init?:RequestInit)=>JSON.parse(String(init?.body));
const success=(content="{}")=>JSON.stringify({id:"fixture",model:MODEL,choices:[{message:{content},finish_reason:"stop"}],usage:{prompt_tokens:100,completion_tokens:200}});
function feature(name:string){expect(name in providers,`missing provider integration: ${name}`).toBe(true);return (providers as unknown as Record<string,any>)[name];}
function nativeGateway(fetchImplementation:typeof fetch){const target=providers.parseProviderDiscoveryTargets(JSON.stringify([row]),configured)[0]!;return new providers.OpenAICompatibleProviderGateway({endpoint:target.baseUrl,model:target.model,maker:target.maker,...providers.providerTargetGatewayControls(target),fetchImplementation,persistRawArtifact:async a=>a.artifactId,appendLedgerEntry:async e=>e.attemptId,assertNoOpenWriteTransaction:()=>undefined,sleepImplementation:async()=>undefined});}
const request={runId:"run:synthetic",subjectItemId:"node:test",callSiteKey:"fixture:judge",role:"JUDGE" as const,lane:"served" as const,bound:{maxAttempts:3,tokenCeiling:2048,deadlineMs:5000},contractHash:"contract:test",providerRef:REF,packet:framedFixturePacket("Synthetic school phone policy; no personal data.")};
const ask={question:"Ce regulă proporțională ar trebui aplicată telefoanelor în școli?",plan_tier:"free",risk_tier:"standard",tier_source:"ASKER",tier_provenance_ref:"synthetic:test",depth_params:{depth:1},composition_budget_tier:"low",decision_scope:"synthetic school policy",as_of:"2026-10-04T00:00:00Z",steering_presets:[],steering_annotations:[]} as unknown as AskRequest;
/** The estimate's register-derived settings: no story, debate calls at the preview floor, no ask-time checks. */
const GATE_SHAPE = { storyRounds: 0, callOutputTokens: { debate: 8192, storyteller: 0, storytellerRetry: 0, storyChecker: 0 }, askProbeModelIds: [] };
function settings(extra:Partial<RunCreationSettings>={}):RunCreationSettings{return {strangerSampleRate:0,releaseKey:testReleaseKey(5),registerVersion:5,batteryVersion:"fixture",settlementWatchHandle:"fixture",previewBudgetGate:{remaining:{deepinfra:async()=>({state:"active",windowOpen:true,remainingNanoUsd:1_000_000_000_000n,remainingCalls:100_000,maxConcurrentCalls:4,largestReservationNanoUsd:72_499_200n,enabledModels:[MODEL,"deepseek-ai/DeepSeek-V4.1-Flash-1017"]})},roleModels:{answerWriter:MODEL,answerChecker:MODEL,storyteller:null,storyChecker:null},...GATE_SHAPE,roleProviderRefs:[],maxCooldownHoldsPerRun:0,readUnfinishedRuns:async()=>[],termsForVersion:async()=>{throw new Error("FIXTURE_HAS_NO_UNFINISHED_DEBATES");}},resolveDiscoveredPanel:async()=>[{provider_ref:REF,maker:"Z.AI",model_id:MODEL,probe_evidence_ref:"fixture:probe",probed_at:"2026-10-04T00:00:00Z"}],resolveEnvelopeBasis:async input=>({panel_size:input.panelSize,max_model_attempts:8}),...NEW_GRADING_RUN_SETTINGS,resolveRisk:(effectiveRiskTier,tierSource,tierProvenanceRef)=>({effectiveRiskTier,tierSource,tierProvenanceRef}),...extra};}
/** The same preview with a second company's model on its rosters and its panel. */
const SECOND_MODEL="deepseek-ai/DeepSeek-V4.1-Flash-1017";
const twoMakers=():Partial<RunCreationSettings>=>({previewProviderTestConfig:feature("parsePreviewProviderTestConfig")(JSON.stringify({...CONFIG,free_model_ids:[MODEL,SECOND_MODEL],premium_model_ids:[MODEL,SECOND_MODEL]})),resolveDiscoveredPanel:async()=>[{provider_ref:REF,maker:"Z.AI",model_id:MODEL,probe_evidence_ref:"fixture:probe",probed_at:"2026-10-04T00:00:00Z"},{provider_ref:"preview:deepseek-v4-1-flash-1017",maker:"DeepSeek",model_id:SECOND_MODEL,probe_evidence_ref:"fixture:probe",probed_at:"2026-10-04T00:00:00Z"}]});

describe("preview provider readiness uses native seams",()=>{
 it("refuses a preview Free roster of the exact real GLM alone (one maker, no start step) and admits it beside a second maker",async()=>{const config=feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG));const rosters=feature("previewPlanTierRosters")(config,PLAN_TIER_ROSTERS);await expect(evaluateAskAdmission(settings({previewProviderTestConfig:config}),ask)).rejects.toMatchObject({code:"ASK_PLAN_TIER_MODEL_UNAVAILABLE"});const result=await evaluateAskAdmission(settings(twoMakers()),ask);expect(result.discoveredPanel.map(x=>x.model_id)).toEqual([MODEL,SECOND_MODEL]);expect(result.criticUnavailableCap).toMatchObject({serves:true,conditionMarks:[]});expect(PLAN_TIER_ROSTERS.free).toEqual(["gpt-5.6-luna","claude-sonnet-5"]);expect(rosters.premium).toEqual([MODEL]);});
 it("keeps production default admission and refuses unapproved model/configuration",async()=>{await expect(evaluateAskAdmission(settings(),ask)).rejects.toMatchObject({code:"ASK_PLAN_TIER_MODEL_UNAVAILABLE"});const parse=feature("parsePreviewProviderTestConfig");expect(parse(undefined)).toBeUndefined();for(const bad of [{...CONFIG,deployment:"production"},{...CONFIG,free_model_ids:["other/model"]},{...CONFIG,requested_thinking_level:"medium"},{...CONFIG,budget_socket:"https://remote"}])expect(()=>parse(JSON.stringify(bad))).toThrow();});
 it("keeps a target's typed capability fields and prices when it parses the declared targets",()=>{const target=providers.parseProviderDiscoveryTargets(JSON.stringify([{...row,authorization_file:"/root/fixture/runner.header"}]),configured)[0]!;expect(providers.providerTargetGatewayControls(target)).toEqual({thinking:{parameter:"reasoning_effort",levels:["high"]},contextWindowTokens:1048576,supportsJsonObjectResponse:true});expect(providers.providerTargetPrice(target)).toEqual({inputMicrosPerMillionTokens:150000,outputMicrosPerMillionTokens:500000});});
 it("real native gateway sends requested high with one attempt and the approved deadline",async()=>{const calls:any[]=[];const gateway=feature("withPreviewProviderCallPolicy")(nativeGateway(async(_input,init)=>{calls.push(init);return new Response(success());}),feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG)),{model:MODEL});const result=await gateway.call(request);expect(calls).toHaveLength(1);expect(decoded(calls[0])).toMatchObject({model:MODEL,reasoning_effort:"high",max_tokens:8192});expect(result.model).toBe(MODEL);
  // One POST per call although the step's bound allows three: a billed failure is not resent here.
  const failed:any[]=[];const failing=feature("withPreviewProviderCallPolicy")(nativeGateway(async(_input,init)=>{failed.push(init);return new Response("{}",{status:503});}),feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG)),{model:MODEL});await expect(failing.call(request)).rejects.toMatchObject({code:"PROVIDER_CALL_FAILED"});expect(failed).toHaveLength(1);});
 it("the shared guarded fetch covers native discovery probe and full gateway call",async()=>{const executeCalls:any[]=[];const fetcher=feature("createPreviewGuardedFetch")({execute:async(input:any)=>{executeCalls.push(input);return {status:200,body:success(executeCalls.length===1?"OK":"{}")};}});const target=providers.parseProviderDiscoveryTargets(JSON.stringify([row]),configured)[0]!;const probe=await providers.observeProviderTarget({target,thinkingLevel:"high",tokenCeiling:8192,timeoutMs:600000,fetchImplementation:fetcher,clock:()=>new Date()});expect(probe.state).toBe("HEALTHY");await feature("withPreviewProviderCallPolicy")(nativeGateway(fetcher),feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG)),{model:MODEL}).call(request);expect(executeCalls).toHaveLength(2);for(const call of executeCalls){expect(call.reservedUsd).toMatch(/^0\.01/);expect(call.requestSha256).toMatch(/^[0-9a-f]{64}$/);expect(call.requestBody).not.toContain("authorization");}expect(executeCalls.map(c=>JSON.parse(c.requestBody).max_tokens)).toEqual([8192,8192]);});
 it("no unknown-charge or unauthorized endpoint is retried inside the native gateway",async()=>{let count=0;const fetcher=feature("createPreviewGuardedFetch")({execute:async()=>{count++;throw new Error("PREVIEW_TEST_BUDGET_UNCERTAIN");}});await expect(feature("withPreviewProviderCallPolicy")(nativeGateway(fetcher),feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG)),{model:MODEL}).call(request)).rejects.toThrow();expect(count).toBe(1);await expect(fetcher("https://other.example/v1/chat/completions",{method:"POST",body:JSON.stringify({model:MODEL,max_tokens:8,messages:[]})})).rejects.toThrow();expect(count).toBe(1);});
});

describe("a gate target carries no application credential",()=>{
 it("parses a declared target without any credential, and the preview's target check refuses one with a credential file",()=>{
  const target=providers.parseProviderDiscoveryTargets(JSON.stringify([row]),configured)[0]!;
  expect(target.authorizationFile).toBeUndefined();expect(target.authorizationHeader).toBeUndefined();
  const refs=[...providers.PREVIEW_REVIEWED_PROVIDER_REFS];
  const declared=(change:Record<string,unknown>)=>providers.parseProviderDiscoveryTargets(JSON.stringify(refs.map((ref,index)=>({...providers.previewTargetJsonRow(ref),...(index===0?change:{})}))),refs.map(ref=>({providerRef:ref,maker:providers.previewModelRowForRef(ref)!.maker,adapterKind:providers.previewModelRowForRef(ref)!.adapterKind})));
  expect(()=>providers.assertPreviewTargetSet(declared({}))).not.toThrow();
  expect(()=>providers.assertPreviewTargetSet(declared({authorization_file:"/root/fixture/api.header"}))).toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
  expect(()=>providers.assertPreviewTargetSet(declared({model:"other/model"}))).toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
 });
});

it("refuses an already canceled native deadline before reserving or dispatching",async()=>{
 let calls=0;const fetcher=feature("createPreviewGuardedFetch")({execute:async()=>{calls++;return {status:200,body:success()};}});
 await expect(fetcher("https://api.deepinfra.com/v1/openai/chat/completions",{method:"POST",body:JSON.stringify({model:MODEL,reasoning_effort:"high",max_tokens:8192,messages:[{role:"user",content:"synthetic"}]}),signal:AbortSignal.abort()})).rejects.toThrow();expect(calls).toBe(0);
});

 it("preserves both sealed logical job refs while using one real GLM model and maker",()=>{
  const config=feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG));
  const refs=["preview:fixture-a","preview:fixture-b"];
  const targets=providers.parseProviderDiscoveryTargets(JSON.stringify(refs.map(provider_ref=>({...row,provider_ref}))),refs.map(providerRef=>({providerRef,maker:"Z.AI"})));
  feature("assertPreviewProviderTargets")(config,targets);
  const topology=createRunnerProviderTopology(targets,()=>nativeGateway(async()=>new Response(success())));
  expect(topology.primary.providerRef).toBe("preview:fixture-a");expect(topology.critique!.providerRef).toBe("preview:fixture-b");
  expect(new Set(targets.map(x=>x.model))).toEqual(new Set([MODEL]));expect(new Set(targets.map(x=>x.maker))).toEqual(new Set(["Z.AI"]));
 });

it("estimates the actual one-model preview Free roster while keeping default estimates",async()=>{
 const {runSettingsClassOfAsk}=await import("../../apps/api/src/ask-room.js");
 expect(runSettingsClassOfAsk(ask,feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG)))).toMatchObject({makerCount:1});
 expect(runSettingsClassOfAsk(ask)).toMatchObject({makerCount:2});
});

it("effective preview deadlines satisfy the real cooldown-aware lease guard and task timeout",async()=>{
 const {assertClaimCoversCall}=await import("@debateai/battery");
 const {declareHatchetWalkingSkeletonTask}=await import("../../apps/runner/src/index.js");
 const config=feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG));
 const bound={maxAttempts:3,tokenCeiling:2048,deadlineMs:180000};
 const policy=feature("previewRunnerPolicy")({bounds:{JUDGE:bound,COMPOSER:bound,CONFORMANCE:bound},synthesisRolePolicy:{synthesizerBound:bound,evaluatorBound:bound}},config);
 // Preview retry fix, option B (spec 2026-10-11 §1.1): the sealed lifetime allowance is kept; one POST per call is maxAttemptsThisCall.
 expect(policy.bounds.JUDGE).toEqual({maxAttempts:3,tokenCeiling:8192,deadlineMs:1260000});
 expect(policy.synthesisRolePolicy.evaluatorBound).toEqual(policy.bounds.JUDGE);
 // Slow-answer ruling 2026-10-12: the app waits 1,260 s for the gate, so a claim must cover 2 x (600 + 1,260) + 1,260 + 30 = 5,010 s; the old 3,600 s claim no longer does.
 expect(()=>assertClaimCoversCall({claimMs:5100000,deadlineMs:policy.bounds.JUDGE.deadlineMs,marginMs:30000,cooldownMs:600000,maxCooldownHoldsPerRun:2})).not.toThrow();
 expect(()=>assertClaimCoversCall({claimMs:3600000,deadlineMs:policy.bounds.JUDGE.deadlineMs,marginMs:30000,cooldownMs:600000,maxCooldownHoldsPerRun:2})).toThrow(/CLAIM_BOUND_MISMATCH/);
 let declared:any;declareHatchetWalkingSkeletonTask({client:{task:(options:any)=>{declared=options;return options;}} as any,runner:{} as any,failures:{} as any,workflowName:"fixture",engineRetries:0,previewExecutionTimeout:"3600s"});
 expect(declared.executionTimeout).toBe("3600s");expect(declared.retries).toBe(0);
});

it("idle status reads and constructing discovery do not send paid probes",async()=>{
 const {createProviderDiscoveryResolver}=await import("../../apps/api/src/provider-discovery.js");
 const {PostgresAskApplication}=await import("../../apps/api/src/index.js");
 let paid=0;const fetcher=feature("createPreviewGuardedFetch")({execute:async()=>{paid++;return {status:200,body:success("OK")};}});
 const targets=providers.parseProviderDiscoveryTargets(JSON.stringify([row]),configured);
 const resolve=createProviderDiscoveryResolver({configuredProviders:configured,targets,probes:{readLatest:async()=>[],record:async()=>undefined},probeFreshnessMs:60000,probeTimeoutMs:600000,thinkingLevel:"high",probeTokenCeiling:8192,fetchImplementation:fetcher});
 const queries:string[]=[];const pool={query:async(sql:string)=>{queries.push(sql);return {rows:[]};}};
 const app={pool,settings:settings({resolveDiscoveredPanel:resolve})};
 await PostgresAskApplication.prototype.readDeployment.call(app as any,{session_id:"fixture-session",asker_id:"fixture-user",caller_scope:"ASKER",ownership_provenance:"server_session",provisional_identity_model:false} as any);
 expect(queries.length).toBeGreaterThan(0);expect(queries.every(q=>q.trimStart().startsWith("SELECT"))).toBe(true);expect(paid).toBe(0);
 await resolve();expect(paid).toBe(1); // only the explicit ask/claim discovery invocation spends.
});

// The old operator-only publisher assertion is deferred to Task3 actual native publication/selection.

it('refuses malformed explicit preview config and a VALID scorecard before discovery or probing',async()=>{
 let discoveries=0;const resolveDiscoveredPanel=async()=>{discoveries++;return [];};
 await expect(evaluateAskAdmission(settings({resolveDiscoveredPanel,previewProviderTestConfig:{...CONFIG,free_model_ids:['other/model']} as never}),ask)).rejects.toThrow('PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID');
 await expect(evaluateAskAdmission(settings({resolveDiscoveredPanel,previewProviderTestConfig:feature('parsePreviewProviderTestConfig')(JSON.stringify(CONFIG)),modelPicker:{scorecard:{state:'VALID'}} as never}),ask)).rejects.toMatchObject({code:'PREVIEW_SCORECARD_CONFLICT'});
 expect(discoveries).toBe(0);
});
it.each([0,-1,163841,1.5,Number.MAX_SAFE_INTEGER+1])('refuses an invalid optional probe ceiling %s before fetch',async tokenCeiling=>{
 let calls=0;const target={providerRef:REF,maker:'Z.AI',baseUrl:'https://api.deepinfra.com/v1/openai',model:MODEL,thinkingParameter:'reasoning_effort' as const,thinkingLevels:['high']};
 const result=await providers.observeProviderTarget({target,tokenCeiling,timeoutMs:600000,clock:()=>new Date(),fetchImplementation:async()=>{calls++;return new Response(success('OK'));}});
 expect(result.state).toBe('ABSENT');expect(calls).toBe(0);
});
it('refuses unrecognized thinking before a probe fetch and retains absent-config defaults',async()=>{
 let calls=0;const target={providerRef:REF,maker:'Z.AI',baseUrl:'https://api.deepinfra.com/v1/openai',model:MODEL,thinkingParameter:'reasoning_effort' as const,thinkingLevels:['high']};
 const result=await providers.observeProviderTarget({target,thinkingLevel:'medium',timeoutMs:5000,clock:()=>new Date(),fetchImplementation:async()=>{calls++;return new Response(success('OK'));}});expect(result.state).toBe('ABSENT');expect(calls).toBe(0);
 expect(feature('previewPlanTierRosters')(undefined,PLAN_TIER_ROSTERS)).toBe(PLAN_TIER_ROSTERS);
});

describe("Step 1: Premium runs on the same single GLM on the private preview",()=>{
 const premiumAsk={...ask,plan_tier:"premium"} as unknown as AskRequest;
 it("the preview Premium roster is exactly one GLM id, never a duplicate, and the contract is untouched",()=>{
  const rosters=feature("previewPlanTierRosters")(feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG)),PLAN_TIER_ROSTERS);
  expect(rosters.premium).toEqual(["zai-org/GLM-5.3-Flash"]);
  expect(rosters.free).toEqual(["zai-org/GLM-5.3-Flash"]);
  expect(Object.isFrozen(rosters.premium)).toBe(true);
  expect(PLAN_TIER_ROSTERS.premium).toEqual(["gpt-5.6-sol","claude-opus-5","grok-4.7-build"]);
 });
 it("a Premium ask on the preview of ONE GLM is refused, beside a second maker it is admitted, off the preview it still needs the Premium roster",async()=>{
  const config=feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG));
  await expect(evaluateAskAdmission(settings({previewProviderTestConfig:config}),premiumAsk)).rejects.toMatchObject({code:"ASK_PLAN_TIER_MODEL_UNAVAILABLE"});
  const result=await evaluateAskAdmission(settings(twoMakers()),premiumAsk);
  expect(result.discoveredPanel.map(x=>x.model_id)).toEqual(["zai-org/GLM-5.3-Flash",SECOND_MODEL]);
  await expect(evaluateAskAdmission(settings(),premiumAsk)).rejects.toMatchObject({code:"ASK_PLAN_TIER_MODEL_UNAVAILABLE"});
 });
 it("the room estimates a preview Premium ask with one maker and keeps three off the preview",async()=>{
  const {runSettingsClassOfAsk}=await import("../../apps/api/src/ask-room.js");
  expect(runSettingsClassOfAsk(premiumAsk,feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG)))).toMatchObject({makerCount:1});
  expect(runSettingsClassOfAsk(premiumAsk)).toMatchObject({makerCount:3});
 });
});

describe("Step 1: the Premium coarse fit estimates the roster the preview really runs",()=>{
 const premiumAsk={...ask,plan_tier:"premium",composition_budget_tier:"medium",depth_params:{depth:2}} as unknown as AskRequest;
 function billing(estimated:unknown[]){
  const now=new Date("2026-10-08T10:00:00Z");
  return {
   plans:{} as never,entitlements:{current:async()=>({planId:"PREMIUM",eventId:"fixture"})} as never,clock:()=>now,
   coarseFit:{
    personAllowance:{read:async()=>[{periodStart:new Date("2026-10-08T00:00:00Z"),resetsAt:new Date("2026-10-09T00:00:00Z"),limitMicros:1_000_000,scope:"DAY"}]} as never,
    spend:{readOwnerSpentMicros:async()=>0,readOwnerCountedHoldsMicros:async()=>0},
    estimator:{estimateMicros:async(input:unknown)=>{estimated.push(input);return 10;}} as never
   }
  };
 }
 it("asks the estimator for ONE maker on the preview and for the three-maker Premium roster elsewhere",async()=>{
  const {coarseFitFor}=await import("../../apps/api/src/ask-billing.js");
  const config=feature("parsePreviewProviderTestConfig")(JSON.stringify(CONFIG));
  const onPreview:any[]=[];const offPreview:any[]=[];
  expect(await coarseFitFor(premiumAsk,"owner-fixture",billing(onPreview) as never,new Date("2026-10-08T10:00:00Z"),config)).toBe("AS_ASKED");
  expect(await coarseFitFor(premiumAsk,"owner-fixture",billing(offPreview) as never,new Date("2026-10-08T10:00:00Z"))).toBe("AS_ASKED");
  expect(onPreview).toEqual([{planTier:"premium",compositionBudgetTier:"medium",makerCount:1,depth:2}]);
  expect(offPreview).toEqual([{planTier:"premium",compositionBudgetTier:"medium",makerCount:3,depth:2}]);
 });
});

describe("multi-model (contract A §6): a two-maker preview roster is a real two-maker debate",()=>{
 const DEEPSEEK="deepseek-ai/DeepSeek-V4.1-Flash-1017";const MIMO="XiaomiMiMo/MiMo-V2.6-Pro";const QWEN="Qwen/Qwen3.8-Flash";
 const MULTI={...CONFIG,free_model_ids:[MODEL,DEEPSEEK],premium_model_ids:[MODEL,DEEPSEEK,MIMO,QWEN]};
 const member=(provider_ref:string,maker:string,model_id:string)=>({provider_ref,maker,model_id,probe_evidence_ref:`fixture:${provider_ref}`,probed_at:"2026-10-10T00:00:00Z"});
 const discovered=[member("preview:fixture-a","Z.AI",MODEL),member("preview:fixture-b","Z.AI",MODEL),member("preview:deepseek-v4-1-flash-1017","DeepSeek",DEEPSEEK),member("preview:mimo-v2-6-pro","Xiaomi",MIMO),member("preview:qwen-3-8-flash","Alibaba",QWEN)];
 const gate={remaining:{deepinfra:async()=>({state:"active" as const,windowOpen:true,remainingNanoUsd:1_000_000_000_000n,remainingCalls:100_000,maxConcurrentCalls:4,largestReservationNanoUsd:142_110_720n,enabledModels:[MODEL,DEEPSEEK,MIMO,QWEN]})},roleModels:{answerWriter:MODEL,answerChecker:DEEPSEEK,storyteller:null,storyChecker:null},...GATE_SHAPE,roleProviderRefs:[],maxCooldownHoldsPerRun:0,readUnfinishedRuns:async()=>[],termsForVersion:async()=>{throw new Error("FIXTURE_HAS_NO_UNFINISHED_DEBATES");}};
 it.each([["free",[MODEL,DEEPSEEK]],["premium",[MODEL,DEEPSEEK,MIMO,QWEN]]] as const)("the %s roster maps to a panel of distinct makers: CAPABLE, no SINGLE-LINEAGE or CRITIQUE-UNAVAILABLE",async(tier,models)=>{
  const config=feature("parsePreviewProviderTestConfig")(JSON.stringify(MULTI));
  const result=await evaluateAskAdmission(settings({previewProviderTestConfig:config,previewBudgetGate:gate,resolveDiscoveredPanel:async()=>discovered}),{...ask,plan_tier:tier} as unknown as AskRequest);
  expect(result.discoveredPanel.map(x=>x.model_id)).toEqual(models);
  expect(new Set(result.discoveredPanel.map(x=>x.maker)).size).toBe(models.length);
  expect(result.discoveredPanel[0]!.provider_ref).toBe("preview:fixture-a");
  expect(result.criticUnavailableCap).toEqual({serves:true,conditionMarks:[],confidenceBandCapRequired:false,liftCondition:null});
 });
 it("a roster model that was not discovered refuses at start, never mid-way",async()=>{
  const config=feature("parsePreviewProviderTestConfig")(JSON.stringify(MULTI));
  await expect(evaluateAskAdmission(settings({previewProviderTestConfig:config,previewBudgetGate:gate,resolveDiscoveredPanel:async()=>discovered.slice(0,2)}),ask)).rejects.toMatchObject({code:"ASK_PLAN_TIER_MODEL_UNAVAILABLE"});
 });
});
