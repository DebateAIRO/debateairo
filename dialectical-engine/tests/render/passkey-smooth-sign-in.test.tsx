// @vitest-environment jsdom
// The smoother passkey sign-in (owner, 8 Dec 2026): Google above a quieter passkey button, the email box focused so the
// browser's list of passkeys opens with the page, the browser's automatic passkey after a password sign-in, and
// "Log in" in the bars opening the passkey sheet first where the browser can (Chrome's immediate UI).
import {act} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {LoginFlow} from '../../apps/ui/components/LoginFlow.js';
import {installPasskeyFirstSignIn} from '../../apps/ui/lib/passkeyFirstSignIn.js';
import {PasskeyFirstSignIn} from '../../apps/ui/components/auth/PasskeyFirstSignIn.js';
import {mount,unmount,input} from './task11-harness.js';

const token='b'.repeat(43);
const grant={status:'step_up_complete',csrf_token:'c'.repeat(43),step_up_grant:{action:'ADD_PASSKEY',token:'d'.repeat(43),expires_at:new Date(Date.now()+600000).toISOString()}};
const flush=async()=>{for(let i=0;i<6;i++)await act(async()=>{await Promise.resolve();});};
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});

it('draws Google before a quieter passkey button and puts the cursor in the email box',async()=>{
 const client={beginLogin:vi.fn(),completeLogin:vi.fn(),beginPasskeyLogin:vi.fn(),completePasskeyLogin:vi.fn(),authProviders:vi.fn().mockResolvedValue({providers:[{id:'google',name:'Google'}]}),beginSocialLogin:vi.fn()};
 const browser={supportsConditional:vi.fn().mockResolvedValue(false),authenticate:vi.fn(),cancel:vi.fn()};
 const {host,root}=await mount(<LoginFlow client={client as any} browser={browser as any}/>);
 try{
  await flush();
  const names=[...host.querySelectorAll('button')].map(b=>b.textContent);
  const google=names.findIndex(n=>n?.includes('Google')),passkey=names.findIndex(n=>n==='Log in with a passkey');
  expect(google).toBeGreaterThanOrEqual(0);expect(passkey).toBeGreaterThan(google);
  const card=[...host.querySelectorAll('.au-choice')].find(c=>c.textContent?.includes('Log in with a passkey'))!;
  expect(card.classList.contains('lead')).toBe(false);
  expect(document.activeElement).toBe(host.querySelector('#login-email'));
 }finally{await unmount(root,host);}
});

const passwordClient=(extra:Record<string,unknown>={})=>({
 beginLogin:vi.fn().mockResolvedValue({status:'mfa_required',challenge_token:token,available_methods:['totp']}),
 completeLogin:vi.fn().mockResolvedValue({status:'authenticated'}),
 passkeyGrantAfterSignIn:vi.fn().mockResolvedValue(grant),
 beginPasskeyEnrollment:vi.fn().mockResolvedValue({challenge_handle:'e'.repeat(43),expires_at:new Date(Date.now()+300000).toISOString(),options:{challenge:'a'.repeat(43)}}),
 completePasskeyEnrollment:vi.fn().mockResolvedValue({status:'enrolled'}),
 ...extra});
async function signInWithPassword(host:HTMLElement){
 await input(host,'[name=email]','person@example.test');await input(host,'[name=password]','password');
 await act(async()=>host.querySelector('form')!.requestSubmit());
 await input(host,'[name=code]','123456');
 await flush();
}

it('after a password sign-in the browser makes a passkey with no prompt, named with the address typed, and the offer card is skipped',async()=>{
 const client=passwordClient(),done=vi.fn();
 const browser={supportsConditional:async()=>false,supportsPlatformPasskey:async()=>true,supportsCapability:vi.fn(async(name:string)=>name==='conditionalCreate'),authenticate:vi.fn(),register:vi.fn().mockResolvedValue({}),cancel:vi.fn()};
 const {host,root}=await mount(<LoginFlow client={client as any} browser={browser as any} onAuthenticated={done}/>);
 try{
  await signInWithPassword(host);
  expect(browser.register).toHaveBeenCalledOnce();
  const [,signal,label,request]=browser.register.mock.calls[0]!;
  expect(signal).toBeInstanceOf(AbortSignal);expect(label).toBe('person@example.test');expect(request).toEqual({quiet:true});
  expect(client.beginPasskeyEnrollment).toHaveBeenCalledWith({step_up_grant:'d'.repeat(43)});
  expect(client.completePasskeyEnrollment).toHaveBeenCalledOnce();
  expect(done).toHaveBeenCalledOnce();
  expect(host.textContent).not.toContain('Add a passkey on this device');
 }finally{await unmount(root,host);}
});

it('a browser that refuses the automatic passkey shows nothing and the sign-in goes on as before',async()=>{
 const client=passwordClient(),done=vi.fn();
 const browser={supportsConditional:async()=>false,supportsCapability:vi.fn(async(name:string)=>name==='conditionalCreate'),authenticate:vi.fn(),register:vi.fn().mockRejectedValue(new DOMException('no saved password','NotAllowedError')),cancel:vi.fn()};
 const {host,root}=await mount(<LoginFlow client={client as any} browser={browser as any} onAuthenticated={done}/>);
 try{
  await signInWithPassword(host);
  expect(browser.register).toHaveBeenCalledOnce();
  expect(client.completePasskeyEnrollment).not.toHaveBeenCalled();
  expect(done).toHaveBeenCalledOnce();
  expect(host.querySelector('[role=alert]')).toBeNull();
 }finally{await unmount(root,host);}
});

it('a browser without the automatic passkey is never asked for one',async()=>{
 const client=passwordClient(),done=vi.fn();
 const browser={supportsConditional:async()=>false,authenticate:vi.fn(),register:vi.fn(),cancel:vi.fn()};
 const {host,root}=await mount(<LoginFlow client={client as any} browser={browser as any} onAuthenticated={done}/>);
 try{
  await signInWithPassword(host);
  expect(client.passkeyGrantAfterSignIn).not.toHaveBeenCalled();
  expect(browser.register).not.toHaveBeenCalled();
  expect(done).toHaveBeenCalledOnce();
 }finally{await unmount(root,host);}
});

function link(href:string,marked=true){const a=document.createElement('a');a.href=href;a.textContent='Log in';if(marked)a.setAttribute('data-passkey-first','');document.body.append(a);return a;}
const click=(a:HTMLElement,init:MouseEventInit={})=>{const e=new MouseEvent('click',{bubbles:true,cancelable:true,button:0,...init});a.dispatchEvent(e);return e;};

it('"Log in" signs in with the passkey this device holds and goes where the link was going, with no sign-in page',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false}));
 const browser={supportsConditional:vi.fn(),supportsCapability:vi.fn(async(name:string)=>name==='immediateGet'),authenticate:vi.fn().mockResolvedValue({response:{}}),cancel:vi.fn()};
 const client={beginPasskeyLogin:vi.fn().mockResolvedValue({challenge_handle:'a'.repeat(43),options:{challenge:'f'.repeat(43)}}),completePasskeyLogin:vi.fn().mockResolvedValue({status:'authenticated'})};
 const go=vi.fn(),stop=installPasskeyFirstSignIn({browser:browser as any,client:client as any,go});
 const a=link('/login?next=%2Fdebates');
 try{
  await flush();
  const event=click(a);
  expect(event.defaultPrevented).toBe(true);
  await flush();
  expect(browser.authenticate).toHaveBeenCalledWith({challenge:'f'.repeat(43)},{immediate:true});
  expect(client.beginPasskeyLogin).toHaveBeenCalledWith();
  expect(go).toHaveBeenCalledWith('/debates');
 }finally{stop();a.remove();}
});

it('with no passkey on this device (or a closed sheet) "Log in" opens the sign-in page as before',async()=>{
 const browser={supportsConditional:vi.fn(),supportsCapability:vi.fn(async(name:string)=>name==='immediateGet'),authenticate:vi.fn().mockRejectedValue(new DOMException('none here','NotAllowedError')),cancel:vi.fn()};
 const client={beginPasskeyLogin:vi.fn().mockResolvedValue({challenge_handle:'a'.repeat(43),options:{}}),completePasskeyLogin:vi.fn()};
 const go=vi.fn(),stop=installPasskeyFirstSignIn({browser:browser as any,client:client as any,go});
 const a=link('/login?next=%2Fhelp');
 try{
  await flush();click(a);await flush();
  expect(client.completePasskeyLogin).not.toHaveBeenCalled();
  expect(go).toHaveBeenCalledWith(a.href);
 }finally{stop();a.remove();}
});

it('browsers without immediate UI, unmarked links and modified clicks are left to the browser',async()=>{
 const browser={supportsConditional:vi.fn(),supportsCapability:vi.fn(async()=>false),authenticate:vi.fn(),cancel:vi.fn()};
 const client={beginPasskeyLogin:vi.fn(),completePasskeyLogin:vi.fn()};
 const go=vi.fn(),stop=installPasskeyFirstSignIn({browser:browser as any,client:client as any,go});
 const a=link('/login');
 try{await flush();expect(click(a).defaultPrevented).toBe(false);}finally{stop();a.remove();}
 const able={...browser,supportsCapability:vi.fn(async()=>true)};
 const stop2=installPasskeyFirstSignIn({browser:able as any,client:client as any,go});
 const plain=link('/login',false),marked=link('/login');
 try{
  await flush();
  expect(click(plain).defaultPrevented).toBe(false);
  expect(click(marked,{metaKey:true}).defaultPrevented).toBe(false);
  expect(click(marked,{button:1}).defaultPrevented).toBe(false);
  expect(client.beginPasskeyLogin).not.toHaveBeenCalled();
 }finally{stop2();plain.remove();marked.remove();}
});

it('every page fetches the header sign-in code only where the browser has immediate UI, and stops it on leaving',async()=>{
 for(const [capabilities,fetched] of [[undefined,false],[{immediateGet:false},false],[{immediateGet:true},true]] as const){
  const stopIt=vi.fn(),part={installPasskeyFirstSignIn:vi.fn(()=>stopIt)},load=vi.fn(async()=>part);
  vi.stubGlobal('PublicKeyCredential',capabilities===undefined?{}:{getClientCapabilities:vi.fn(async()=>capabilities)});
  const {host,root}=await mount(<PasskeyFirstSignIn load={load}/>);
  await flush();
  expect(load).toHaveBeenCalledTimes(fetched?1:0);
  expect(part.installPasskeyFirstSignIn).toHaveBeenCalledTimes(fetched?1:0);
  await unmount(root,host);
  expect(stopIt).toHaveBeenCalledTimes(fetched?1:0);
  vi.unstubAllGlobals();
 }
});
