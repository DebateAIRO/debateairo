import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
const read=path=>readFileSync(path,'utf8');
test('account navigation has no synthetic identity or legacy-claim surface and retains real sessions',()=>{
 const settings=read('components/SettingsPageClient.tsx');assert.doesNotMatch(settings,/identityRows|LegacyRunClaimControls|settings\.identity\./);assert.match(settings,/<SessionControls/);assert.match(settings,/<SettingsNav page="settings"/);assert.match(read('components/settings/SettingsFrame.tsx'),/\["security", "\/settings\/security"\]/);
 const kb=read('../../packages/support-kb/src/catalog.ts');assert.doesNotMatch(kb,/claim-legacy|Claim legacy debates/);assert.match(kb,/active-sessions/);
});
test('the top bar\'s popovers escape its box: a raised stacking context and no containing block for fixed panels',()=>{
 // The redesign (build/app/kit.js top): Help is a page link in the bar, not a popup; what opens from the bar is the account
 // menu (.pop, absolute) and the language list (.languageSwitcherPanel, fixed). The bar is a raised stacking context, and
 // nothing on it (a filter, a backdrop filter, a transform, clipping) traps or cuts them.
 const css=['app/design/app.css','app/design/base.css','app/design/shell.css'].map(read).join('\n').replace(/\/\*[\s\S]*?\*\//g,'');
 assert.match(css,/(?:^|[}\s])\.topbar\{position:relative;z-index:20;/);
 for(const [,body] of css.matchAll(/(?:^|[}\s,])\.(?:topbar|topIn|topNav)(?:\.stick)?\{([^}]*)\}/g)) assert.doesNotMatch(body,/(?:backdrop-)?filter:|transform:|overflow:\s*(?:hidden|clip)|contain:/);
 assert.match(css,/\.languageSwitcherPanel\{position:fixed;z-index:60;/);
 assert.match(css,/\.pop\{position:absolute;z-index:45;/);
});
test('named CTA button and text hover geometry has no transforms',()=>{
 // The landing's calls to action (build/landing, app/design/screens/landing.css): the hero's and the closing's "Start a
 // round" (.cta), the bar's (.navCta) and the plans' buttons (.go). Under the pointer they only brighten or sheen; the
 // button itself never grows or moves.
 const css=read('app/design/screens/landing.css').replace(/\/\*[\s\S]*?\*\//g,'');
 for(const name of ['cta','navCta','go']){
  const rules=[...css.matchAll(new RegExp('[^{}]*\\.'+name+':hover[^{]*\\{[^}]*\\}','g'))].map(([rule])=>rule);
  assert.ok(rules.length>0,name);
  for(const rule of rules) assert.doesNotMatch(rule,/transform:\s*(?:scale|translate)/,name);
 }
 assert.match(css,/\.de \.cta:hover\{filter:brightness\(1\.05\)\}/);
 assert.match(css,/\.de \.navCta:hover\{filter:brightness\(1\.05\)\}/);
});
test('report and provisioned MFA issuer use the product brand, preserving company identity',()=>{
 assert.doesNotMatch(read('lib/report/ReportDocument.tsx'),/(?:author|creator|producer)="DebateAI"/);const issuer=read('../../packages/register/src/mfa-policy.ts');
 assert.match(issuer,/export const MFA_POLICY_DEPLOYMENT_REGISTER_ROW = Object\.freeze\([\s\S]*?issuer:\s*"Dialectical Engine"/);
 assert.match(issuer,/"issuer": "DebateAIRO"/);
});
