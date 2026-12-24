// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { act,useState } from "react";
import { createRoot,type Root } from "react-dom/client";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { PublicationControl as AppPublicationControl } from "../../apps/ui/components/PublicationControl.js";
import { AccountErasureControls as AppAccountErasureControls } from "../../apps/ui/components/AccountErasureControls.js";
import settingsEnglish from "../../apps/ui/messages/en/settings.json" with { type: "json" };
import { holdSessionCookies } from "../support/sessionCookie.js";

// These pages are only shown to a signed-in person: each test starts in a browser that holds a session's cookies.
beforeEach(() => holdSessionCookies().drop);

const RUN_ID="11111111-1111-4111-8111-111111111111";
const CANCELLATION_REF="55555555-5555-4555-8555-555555555555";
const PRIVATE_SENTINEL="S10_PRIVATE_PAGE_PLAINTEXT_78241";

let dom:JSDOM;
let root:Root|null=null;

beforeEach(()=>{
  dom={window} as unknown as JSDOM;
  document.body.innerHTML="<div id='root'></div>";
  window.history.replaceState({},"","/debate/"+RUN_ID);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
});

afterEach(async ()=>{
  if (root!==null) await act(async ()=>{ root?.unmount(); });
  root=null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function button(label:string):HTMLButtonElement {
  const match=[...document.querySelectorAll("button")].find((candidate)=>
    candidate.textContent?.includes(label)
  );
  if (!(match instanceof dom.window.HTMLButtonElement)) throw new Error(`BUTTON_NOT_FOUND:${label}`);
  return match;
}

// The toggle "Delete private debate…" and the form's "Delete private debate" share their words, so each is found by its whole label.
function buttonLabelled(label:string):HTMLButtonElement {
  const match=[...document.querySelectorAll("button")].find((candidate)=>candidate.textContent?.trim()===label);
  if (!(match instanceof dom.window.HTMLButtonElement)) throw new Error(`BUTTON_NOT_FOUND:${label}`);
  return match;
}

async function flush():Promise<void> {
  await act(async ()=>{ await Promise.resolve(); });
}

async function confirmCurrentSecurityAction():Promise<void> {
  await flush();
  // The delete dialog offers the ways as radios (the redesign, 15-classic ClassicDelete): the password-and-code one.
  const way=[...document.querySelectorAll("label.rad")].find((candidate)=>candidate.textContent?.startsWith("Password"))?.querySelector("input");
  if (!(way instanceof dom.window.HTMLInputElement)) throw new Error("RADIO_NOT_FOUND:Password");
  await act(async()=>way.click());await flush();
  const password=document.querySelector<HTMLInputElement>('[name="security-password"]')!,code=document.querySelector<HTMLInputElement>('[name="security-code"]')!;
  await act(async()=>{password.value="correct horse battery staple";code.value="123456";password.form!.dispatchEvent(new dom.window.Event("submit",{bubbles:true,cancelable:true}));});
  await flush();
}

describe("S10 rendered erasure boundaries",()=>{
  for (const [name,Control] of [
    ["apps/ui",AppPublicationControl]
  ] as const) {
    for (const outcome of ["PENDING","CLEANED"] as const) {
      it(`${name} purges every mounted private plaintext view on ${outcome}`,async ()=>{
        const client={
          authMethods:vi.fn(async()=>({methods:[],recovery_codes_remaining:0,available_step_up_methods:['password_totp' as const],step_up_providers:[]})),
          readRunVisibility:vi.fn(async ()=>({ state:"PRIVATE" as const,public_ref:null })),
          readPublicationReview:vi.fn(async ()=>({ flagged: false, state: "NONE", categories: [], asks_used: 0, may_ask: false, refusal: null })),
          stepUp:vi.fn(async ()=>({
            status:"step_up_complete" as const,csrf_token:"c".repeat(43),
            step_up_grant:{ token:"g".repeat(43),action:"DELETE_PRIVATE_DEBATE" as const,
              target_run_id:RUN_ID,expires_at:new Date(Date.now()+300000).toISOString() }
          })),
          publishRun:vi.fn(),
          deletePrivateDebate:vi.fn(async ()=>({ status:outcome })),
          readDebateDeletion:vi.fn(async ()=>({ state:"MARKING" as const,asked_at:"2026-12-24T09:00:00.000Z" }))
        };
        function Page(){
          const [deleted,setDeleted]=useState<"PENDING"|"CLEANED"|null>(null);
          return deleted===null ? <main><p>{PRIVATE_SENTINEL}</p><Control
            runId={RUN_ID} client={client} onPrivateDeletion={setDeleted}
          /></main> : <main><p role="status">{deleted}</p></main>;
        }
        root=createRoot(document.getElementById("root")!);
        await act(async ()=>{ root!.render(<Page />); });
        await flush();
        await act(async ()=>{ buttonLabelled("Delete private debate…").click(); });
        const checkbox=document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
        await act(async ()=>{ checkbox.click(); });
        const form=buttonLabelled("Delete private debate").closest("form")!;
        await act(async ()=>{ form.dispatchEvent(new dom.window.Event(
          "submit",{ bubbles:true,cancelable:true }
        )); });
        await confirmCurrentSecurityAction();
        expect(client.stepUp).toHaveBeenCalledWith("correct horse battery staple","123456",{action:"DELETE_PRIVATE_DEBATE",target_run_id:RUN_ID});
        expect(client.deletePrivateDebate).toHaveBeenCalledWith(RUN_ID,"g".repeat(43));
        expect(document.body.textContent).not.toContain(PRIVATE_SENTINEL);
        expect(document.querySelector('[role="status"]')?.textContent).toBe(outcome);
      });
    }

    it(`${name} retains the mounted plaintext when deletion fails`,async ()=>{
      const client={
        authMethods:vi.fn(async()=>({methods:[],recovery_codes_remaining:0,available_step_up_methods:['password_totp' as const],step_up_providers:[]})),
        readRunVisibility:vi.fn(async ()=>({ state:"PRIVATE" as const,public_ref:null })),
          readPublicationReview:vi.fn(async ()=>({ flagged: false, state: "NONE", categories: [], asks_used: 0, may_ask: false, refusal: null })),
        stepUp:vi.fn(async ()=>({
          status:"step_up_complete" as const,csrf_token:"c".repeat(43),
          step_up_grant:{ token:"g".repeat(43),action:"DELETE_PRIVATE_DEBATE" as const,
            target_run_id:RUN_ID,expires_at:new Date(Date.now()+300000).toISOString() }
        })),
        publishRun:vi.fn(),
        deletePrivateDebate:vi.fn(async ()=>{ throw new ContractHttpError("HTTP_ERROR" as never,401,"x","SESSION_REQUIRED"); }),
        readDebateDeletion:vi.fn(async ()=>{ throw new ContractHttpError("HTTP_ERROR" as never,404,"x","NOT_FOUND"); })
      };
      function Page(){
        const [deleted,setDeleted]=useState<"PENDING"|"CLEANED"|null>(null);
        return deleted===null ? <main><p>{PRIVATE_SENTINEL}</p><Control
          runId={RUN_ID} client={client} onPrivateDeletion={setDeleted}
        /></main> : <main><p role="status">{deleted}</p></main>;
      }
      root=createRoot(document.getElementById("root")!);
      await act(async ()=>{ root!.render(<Page />); });
      await flush();
      await act(async ()=>{ buttonLabelled("Delete private debate…").click(); });
      await act(async ()=>{ document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
      const form=buttonLabelled("Delete private debate").closest("form")!;
      await act(async ()=>{ form.dispatchEvent(new dom.window.Event(
        "submit",{ bubbles:true,cancelable:true }
      )); });
      await confirmCurrentSecurityAction();
      expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
      expect(document.body.textContent).toContain(PRIVATE_SENTINEL);
      expect(document.body.textContent).toContain("not authorized");
    });
  }

  for (const [name,Control] of [
    ["apps/ui",AppAccountErasureControls]
  ] as const) {
    it(`${name} polls a scheduled request into irreversible PROCESSING`,async ()=>{
      vi.useFakeTimers();
      const readAccountErasure=vi.fn()
        .mockResolvedValueOnce({
          status:"SCHEDULED",execute_at:"2026-08-31T00:00:00.000Z",
          cancellation_ref:CANCELLATION_REF
        })
        .mockResolvedValue({
          status:"PROCESSING",execute_at:"2026-08-31T00:00:00.000Z",
          cancellation_ref:CANCELLATION_REF
        });
      const client={
        readAccountErasure,
        stepUp:vi.fn(),scheduleAccountErasure:vi.fn(),cancelAccountErasure:vi.fn()
      };
      root=createRoot(document.getElementById("root")!);
      await act(async ()=>{ root!.render(<Control client={client} />); });
      await flush();
      expect(document.body.textContent).toContain("Cancel account deletion");
      await act(async ()=>{ await vi.advanceTimersByTimeAsync(5_000); });
      expect(document.body.textContent).toContain("Irreversible deletion is processing");
      expect(document.body.textContent).not.toContain("Cancel account deletion");
      expect(document.body.textContent).not.toContain(settingsEnglish["settings.erasure.schedule"]);
    });

    it(`${name} says right after the notice-channel sentence that closing the account ends the contract`,async ()=>{
      const line=settingsEnglish["settings.erasure.endsContract"];
      expect(line).toBe("Closing your account ends your contract with us.");
      const client=erasureClient(async ()=>({subscription:null}));
      root=createRoot(document.getElementById("root")!);
      await act(async ()=>{ root!.render(<Control client={client as never} />); });
      await flush();
      // The design's Delete account: the explanation is the first line of its words (40-settings deleteSec).
      const hint=document.querySelector("#delete .stack.t2 > p:first-child");
      expect(hint?.textContent).toBe(`${settingsEnglish["settings.erasure.hint"]} ${line}`);
      expect(document.body.textContent?.split(line).length).toBe(2);
    });

    // W7 (P2-I10): while a paid plan is live, one sentence says what scheduling does to it.
    const PAID_PLAN_SENTENCE=settingsEnglish["settings.erasure.paidPlan"];
    const liveSubscription=(status:string)=>({ subscription:{
      plan_id:"MAX",status,cancel_requested:false,current_period_end:"2026-10-29T10:00:00.000Z",
      renews_on:"2026-10-29T10:00:00.000Z",renewal_total:"242.00",scheduled_downgrade_plan_id:null,
      withdrawal_open_until:"2026-10-13T21:00:00.000Z",withdrawal_last_day:"2026-10-13",
      can_upgrade:false,can_change_card:true,can_revoke_cancel:false
    } });
    const erasureClient=(getBillingSubscription:()=>Promise<unknown>,scheduled=false)=>({
      readAccountErasure:vi.fn(async ()=>scheduled
        ? { status:"SCHEDULED" as const,execute_at:"2026-08-31T00:00:00.000Z",cancellation_ref:CANCELLATION_REF }
        : { status:"NONE" as const }),
      stepUp:vi.fn(),scheduleAccountErasure:vi.fn(),cancelAccountErasure:vi.fn(),
      getBillingSubscription:vi.fn(getBillingSubscription)
    });

    it(`${name} says what deletion does to a live paid plan, before and after scheduling`,async ()=>{
      expect(PAID_PLAN_SENTENCE).toContain("renew");
      for (const scheduled of [false,true]) {
        const client=erasureClient(async ()=>liveSubscription("ACTIVE"),scheduled);
        root=createRoot(document.getElementById("root")!);
        await act(async ()=>{ root!.render(<Control client={client as never} />); });
        await flush();
        expect(client.getBillingSubscription).toHaveBeenCalledTimes(1);
        expect(document.body.textContent).toContain(PAID_PLAN_SENTENCE);
        await act(async ()=>{ root?.unmount(); });
        root=null;
      }
    });

    it(`${name} says nothing about a plan with billing off, without a plan, or once the plan has ended`,async ()=>{
      for (const answer of [
        async ()=>{ throw new ContractHttpError("NOT_FOUND",404,"Not found"); },
        async ()=>({ subscription:null }),
        async ()=>liveSubscription("ENDED"),
        async ()=>liveSubscription("SUSPENDED")
      ]) {
        const client=erasureClient(answer);
        root=createRoot(document.getElementById("root")!);
        await act(async ()=>{ root!.render(<Control client={client as never} />); });
        await flush();
        // The form is there (the read settled), and still no sentence about a plan.
        expect(document.body.textContent).toContain(settingsEnglish["settings.erasure.schedule"]);
        expect(client.getBillingSubscription).toHaveBeenCalledTimes(1);
        expect(document.body.textContent).not.toContain(PAID_PLAN_SENTENCE);
        await act(async ()=>{ root?.unmount(); });
        root=null;
      }
    });
  }
});
