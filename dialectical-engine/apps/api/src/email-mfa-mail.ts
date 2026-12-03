import type { RecoveryMailWork } from "./registration.js";
import{authorizeOutboundMail,isOutboundMailAuthorizer}from"./mail-channel.js";import type{OutboundMailAuthorizer}from"./outbound-mail-gate.js";import{spawn}from"node:child_process";import{decrypt,type ReadableUserDekStore}from"@debateai/crypto";import type{AuthPolicy}from"@debateai/register";import type{EmailRecoveryNotice}from"../../../packages/db/src/email-mfa-recovery.js";import{isSingleDeliverableRecipient,MailDeliveryError}from"./mail-channel.js";import{emailRecoveryNoticeAad,type EmailRecoveryFlow}from"./email-mfa-recovery.js";
import type { FrameBlock } from "@debateai/mail-templates";
import { buildSecurityMailMessage, mailMoment, securityMailCopy } from "./security-mail-message.js";
import { catalogLocaleOf, MAIL_LOCALE_VALUES } from "./mail-locale.js";
export type EmailRecoveryMail=Readonly<{flow:EmailRecoveryFlow;messageId:string;event:"PROOF"|"VERIFIED"|"STARTED"|"WAITING"|"FINISH"|"COMPLETED"|"CANCELLED"|"REFUSED";recipient:string;expiresAt:Date;token?:string;cancelToken?:string;notBefore?:Date;finishToken?:string;mailLocale?:string}>;
export interface EmailRecoveryMailSender{send(mail:EmailRecoveryMail):Promise<void>;}
const bearer=/^[A-Za-z0-9_-]{43}$/;
export function renderEmailRecoveryMail(mail:EmailRecoveryMail,options:Readonly<{from:string;publicAppUrl:string}>):string{
 // The copy is the catalogue of the language stored on the row; a mail that carries none is English.
 const locale=mail.mailLocale??"en",catalogue=catalogLocaleOf(locale);
 // The lost authenticator app's mails and the team-help mails carry the same fields: a cancel link beside the proof link and in the notice of the wait, and a finish link.
 const linked=mail.flow!=="backup_email";
 const origin=new URL(options.publicAppUrl),allowed=["flow","messageId","event","recipient","expiresAt","mailLocale",...(mail.event==="PROOF"?["token",...(linked?["cancelToken"]:[])]:mail.flow==="mfa_recovery"&&mail.event==="STARTED"?["cancelToken"]:linked&&mail.event==="WAITING"?["notBefore","cancelToken"]:linked&&mail.event==="FINISH"?["finishToken"]:[])];
 if(Object.keys(mail).some(k=>!allowed.includes(k))||!['backup_email','mfa_recovery','recovery_permit'].includes(mail.flow)||!MAIL_LOCALE_VALUES.includes(locale)||origin.protocol!=="https:"||origin.username||origin.password||!/^noreply@[^@\s,;<>]+$/u.test(options.from)||!isSingleDeliverableRecipient(mail.recipient)||!/^[0-9a-f-]{36}$/i.test(mail.messageId)||!(mail.expiresAt instanceof Date)||!Number.isFinite(mail.expiresAt.getTime()))throw new MailDeliveryError("EMAIL_RECOVERY_MAIL_INPUT_INVALID");
 const link=(kind:"token"|"cancel"|"finish",value:string)=>{if(!bearer.test(value))throw new MailDeliveryError("EMAIL_RECOVERY_MAIL_INPUT_INVALID");const u=new URL(mail.flow==="backup_email"?"/verify-backup-email":mail.flow==="recovery_permit"?"/recover/help":"/recover-authenticator",origin.origin);u.hash=`${kind}=${value}`;return u.toString();};
 const words=securityMailCopy(catalogue),expiry=mailMoment(mail.expiresAt,catalogue);
 const invalid=():never=>{throw new MailDeliveryError("EMAIL_RECOVERY_MAIL_INPUT_INVALID");};
 const family=mail.flow==="backup_email"?"backup":mail.flow==="recovery_permit"?"permit":"mfa";
 const key=(event:string,slot:string)=>`auth.emr.${family}.${event}.${slot}`;
 // The moment the mail prints, if any: the end of a link, or the end of a safety wait.
 let instant:Date|null=null,name:string,blocks:FrameBlock[];
 // A safety wait is announced to every address of the account so that its real owner can stop it: the one button
 // cancels. An address that may not cancel gets the same notice with the other way to stop it and no button.
 const waiting=():FrameBlock[]=>{
  if(!(mail.notBefore instanceof Date)||!Number.isFinite(mail.notBefore.getTime()))return invalid();
  instant=mail.notBefore;const notBefore=mailMoment(mail.notBefore,catalogue);
  return[words.paragraph(key("waiting","body")),words.paragraph(key("waiting","safe"),{notBefore}),...(family==="permit"?[words.paragraph(key("waiting","after"))]:[]),
   ...(mail.cancelToken?[words.aside("mail.common.notYou",key("waiting","aside")),words.button(key("waiting","action"),link("cancel",mail.cancelToken))]:[words.aside("mail.common.notYou",key("waiting","asideNoLink"))])];
 };
 const finish=():FrameBlock[]=>{
  if(!mail.finishToken)return invalid();
  instant=mail.expiresAt;
  return[words.paragraph(key("finish","body")),words.button(key("finish","action"),link("finish",mail.finishToken)),words.small(key("finish","validity"),{expiry}),words.aside("mail.common.notYou",key("finish","aside"))];
 };
 if(mail.flow==="backup_email"){
  if(mail.event==="PROOF"){
   if(!mail.token)return invalid();
   name="proof";instant=mail.expiresAt;
   blocks=[words.paragraph(key("proof","body")),words.button(key("proof","action"),link("token",mail.token)),words.small(key("proof","validity"),{expiry}),words.aside("mail.common.notAsked",key("proof","aside"))];
  }else if(mail.event==="VERIFIED"){name="verified";blocks=[words.paragraph(key("verified","body"))];}
  else return invalid();
 }else if(mail.flow==="recovery_permit"){
  // Help from the team: the mailbox link, the notice of the 72 hours, the finish link, and the two short endings.
  if(mail.event==="PROOF"){
   if(!mail.token||!mail.cancelToken)return invalid();
   name="proof";instant=mail.expiresAt;
   blocks=[words.paragraph(key("proof","body")),words.paragraph(key("proof","yes")),words.button(key("proof","action"),link("token",mail.token)),words.small(key("proof","validity"),{expiry}),
    words.aside("mail.common.notYou",key("proof","aside")),words.link(key("proof","cancel"),link("cancel",mail.cancelToken))];
  }else if(mail.event==="WAITING"){name="waiting";blocks=waiting();}
  else if(mail.event==="FINISH"){name="finish";blocks=finish();}
  else if(mail.event==="REFUSED"){name="refused";blocks=[words.paragraph(key("refused","body")),words.paragraph(key("refused","again"))];}
  else if(mail.event==="CANCELLED"){name="cancelled";blocks=[words.paragraph(key("cancelled","body"))];}
  else return invalid();
 }else if(mail.event==="PROOF"){
  if(!mail.token||!mail.cancelToken)return invalid();
  name="proof";instant=mail.expiresAt;
  blocks=[words.paragraph(key("proof","body")),words.button(key("proof","action"),link("token",mail.token)),words.small(key("proof","validity"),{expiry}),
   words.aside("mail.common.notAsked",key("proof","aside")),words.link(key("proof","cancel"),link("cancel",mail.cancelToken))];
 }else if(mail.event==="WAITING"){name="waiting";blocks=waiting();}
 else if(mail.event==="FINISH"){name="finish";blocks=finish();}
 else if(mail.event==="STARTED"){
  name="started";
  blocks=[words.paragraph(key("started","body")),...(mail.cancelToken?[words.aside("mail.common.notYou",key("started","aside")),words.link(key("proof","cancel"),link("cancel",mail.cancelToken))]:[])];
 }else if(mail.event==="COMPLETED"){name="completed";blocks=[words.paragraph(key("completed","body")),words.paragraph(key("completed","next")),words.aside("mail.common.notYou","auth.common.writeNow")];}
 else if(mail.event==="CANCELLED"){name="cancelled";blocks=[words.paragraph(key("cancelled","body")),words.paragraph(key("cancelled","paused"))];}
 else if(mail.event==="REFUSED"){name="refused";blocks=[words.paragraph(key("refused","body"))];}
 else return invalid();
 const prefix=mail.flow==="backup_email"?"backup-email":mail.flow==="recovery_permit"?"recovery-permit":"mfa-recovery";
 const subject=words.say(key(name,"subject"));
 return buildSecurityMailMessage({from:options.from,to:mail.recipient,catalogue,messageId:`${prefix}-${mail.messageId}@${origin.hostname}`,instant,copy:words,
  subject,preheader:words.say(key(name,"preheader")),
  // The mails that open with a sentence of their own; the others open with their subject.
  headline:OWN_HEADLINE.has(`${family}.${name}`)?words.say(key(name,"headline")):subject,blocks});
}
const OWN_HEADLINE:ReadonlySet<string>=new Set(["backup.proof","mfa.waiting","mfa.finish","mfa.completed","mfa.cancelled","mfa.refused","permit.proof","permit.waiting","permit.finish","permit.refused","permit.cancelled"]);
export class SendmailEmailRecoverySender implements EmailRecoveryMailSender{
 constructor(private readonly options:Readonly<{executable:string;from:string;publicAppUrl:string;timeoutMs:number;gate:OutboundMailAuthorizer}>){if(!options.executable||!Number.isInteger(options.timeoutMs)||options.timeoutMs<1||!isOutboundMailAuthorizer(options.gate))throw new MailDeliveryError("EMAIL_RECOVERY_MAIL_CONFIGURATION_INVALID");}
 // The outbound mail gate, last, before the spawn (security class: inside the reserve).
 async send(mail:EmailRecoveryMail){const message=renderEmailRecoveryMail(mail,this.options);if(!(await authorizeOutboundMail(this.options.gate,mail.recipient,"email-recovery")))return;await new Promise<void>((resolve,reject)=>{const child=spawn(this.options.executable,["-i","-t","-f",this.options.from],{stdio:["pipe","ignore","ignore"]});let settled=false;const finish=(ok:boolean)=>{if(settled)return;settled=true;clearTimeout(timer);ok?resolve():reject(new MailDeliveryError("EMAIL_RECOVERY_MAIL_UNAVAILABLE"));};const timer=setTimeout(()=>{child.kill("SIGKILL");finish(false);},this.options.timeoutMs);child.once("error",()=>finish(false));child.once("exit",code=>finish(code===0));child.stdin.once("error",()=>finish(false));child.stdin.end(message);});}
}
type NoticeRepository=Readonly<{expire(n:number):Promise<number>;claimNotice(ms:number):Promise<EmailRecoveryNotice|null>;finishNotice(id:string,lease:string,sent:boolean,retry:number,max:number):Promise<boolean>}>;
export class EmailRecoveryNotificationWorker {
 private active: Promise<void> | null = null;
 private closed = false;
 private readonly pending = new Set<Promise<void>>();
 constructor(private readonly d: Readonly<{flow:EmailRecoveryFlow;repository:NoticeRepository;users:ReadableUserDekStore;sender:EmailRecoveryMailSender;authPolicy:AuthPolicy;reportDiagnostic:(code:string)=>void;dispatch:(prepare:()=>Promise<RecoveryMailWork|null>)=>Promise<void>}>) {
  if(typeof d.dispatch!=="function") throw TypeError("EMAIL_RECOVERY_DISPATCH_REQUIRED");
 }
 private reportDiagnostic(code:string):void {try{this.d.reportDiagnostic(code);}catch{/* Diagnostics cannot orphan an owned notice. */}}
 reconcile(n:number):Promise<void> {
  if(this.closed) return Promise.resolve();
  if(this.active) return this.active;
  this.active=this.run(n).finally(()=>{this.active=null;});return this.active;
 }
 private async run(n:number) {
  if(!Number.isInteger(n)||n<1||n>1000) throw TypeError("EMAIL_RECOVERY_BATCH_INVALID");
  await this.d.repository.expire(n);
  try {
  for(let i=0;i<n&&!this.closed;i++) {
   let found=false;
   await this.d.dispatch(async()=>{
    const notice=await this.d.repository.claimNotice(Math.min(60000,Math.max(1000,this.d.authPolicy.channel.transportTimeoutMs+this.d.authPolicy.channel.mailDispatchPreTransportWorkBudgetMs)));
    if(!notice) return null;
    found=true;
    let key:Buffer|undefined,plain:Buffer|undefined,mail:EmailRecoveryMail|null=null;
    try {
     key=await this.d.users.load(notice.userId);
     plain=decrypt(key,notice.payload,emailRecoveryNoticeAad(this.d.flow,notice.userId,notice.channelId));
     const value:unknown=JSON.parse(plain.toString("utf8"));
     if(typeof value!=="object"||!value) throw new MailDeliveryError("EMAIL_RECOVERY_MAIL_INPUT_INVALID");
     const p=value as {recipient:string;token?:string;cancelToken?:string;finishToken?:string};
     const expected=notice.event==="PROOF"?this.d.flow==="backup_email"?["recipient","token"]:["cancelToken","recipient","token"]:(notice.event==="STARTED"||notice.event==="WAITING")&&notice.cancelAllowed?["cancelToken","recipient"]:notice.event==="FINISH"?["finishToken","recipient"]:["recipient"];
     const notBefore=notice.event==="WAITING"?new Date(notice.notBefore??Number.NaN):undefined;
     if(Object.keys(p).sort().join(",")!==expected.join(",")||!isSingleDeliverableRecipient(p.recipient)||p.token&&!bearer.test(p.token)||p.cancelToken&&!bearer.test(p.cancelToken)||p.finishToken&&!bearer.test(p.finishToken)||notBefore&&!Number.isFinite(notBefore.getTime())) throw new MailDeliveryError("EMAIL_RECOVERY_MAIL_INPUT_INVALID");
     mail={flow:this.d.flow,messageId:notice.noticeId,event:notice.event,recipient:p.recipient,expiresAt:new Date(notice.expiresAt),...(p.token?{token:p.token}:{}),...(p.cancelToken?{cancelToken:p.cancelToken}:{}),...(notBefore?{notBefore}:{}),...(p.finishToken?{finishToken:p.finishToken}:{}),...(notice.mailLocale!==undefined?{mailLocale:notice.mailLocale}:{})};
    } catch {this.reportDiagnostic("EMAIL_RECOVERY_NOTICE_PENDING");}
    finally {plain?.fill(0);key?.fill(0);}
    let resolve!:()=>void;
    const pending=new Promise<void>(done=>{resolve=done;});this.pending.add(pending);
    let started=false;
    return async()=>{
     if(started) return pending;
     started=true;let sent=false;
     try {if(mail!==null){await this.d.sender.send(mail);sent=true;}}
     catch {this.reportDiagnostic("EMAIL_RECOVERY_NOTICE_PENDING");}
     finally {
      mail=null;
      try {if(!await this.d.repository.finishNotice(notice.noticeId,notice.leaseId,sent,300000,this.d.authPolicy.verification.outboundSendMax)) this.reportDiagnostic("EMAIL_RECOVERY_NOTICE_ACK_PENDING");}
      catch {this.reportDiagnostic("EMAIL_RECOVERY_NOTICE_ACK_PENDING");}
      finally {this.pending.delete(pending);resolve();}
     }
    };
   });
   if(!found) break;
  }
  } finally {while(this.pending.size) await Promise.allSettled([...this.pending]);}
 }
 async close() {this.closed=true;await Promise.allSettled(this.active===null?[]:[this.active]);while(this.pending.size) await Promise.allSettled([...this.pending]);}
}
/** K09/NV-24: one flow's failed run never skips the next flow's run; the first failure is rethrown after all ran. */
export async function reconcileEachIndependently(workers:readonly Readonly<{reconcile(n:number):Promise<void>}>[],n:number):Promise<void> {
 let failed=false;let failure:unknown;
 for(const worker of workers) {
  try {await worker.reconcile(n);} catch(error) {if(!failed){failed=true;failure=error;}}
 }
 if(failed) throw failure;
}
