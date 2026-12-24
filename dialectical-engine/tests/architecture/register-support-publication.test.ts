import {createHash} from "node:crypto";
import {migrate, SUPPORT_CONTROL_PLANE_POOL} from "@debateai/db";
import {startTestDatabase, type TestDatabase} from "../support/testDatabase.js";
import {stopAfterATimeout, wholeChainLimit} from "../support/whole-chain-limit.js";
import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { extname, posix } from "node:path";
import { promisify } from "node:util";
import ts from "typescript-classic";
import { afterAll, describe, expect, it } from "vitest";
import {
  AUTH_POLICY_REGISTER_ROWS,
  AUTH_POLICY_ROW_KEYS,
  MFA_POLICY_REGISTER_ROW,
  MODEL_SCORECARD_ROW_KEY,
  PRODUCT_ROLE_POLICY_REGISTER_ROW,
  RECOVERY_POLICY_REGISTER_ROW,
  SESSION_POLICY_REGISTER_ROW,
  STORY_ROW_KEYS,
  buildBootstrapRegisterPublicationRows,
  canonicalRegisterJson,
  computeRegisterSnapshotSha256,
  loadBootstrapRegister
} from "../../packages/register/src/index.js";
import { buildDevelopmentDeploymentRegisterPublicationRows } from
  "../../apps/runner/src/dev-deployment-register.js";
import { TEST_DEVELOPMENT_PROVIDER_PANEL } from "../support/developmentProviderPanel.js";
import {
  readLegacyDevelopmentV4Rows,
  DETERMINISTIC_DEVELOPMENT_V4_SNAPSHOT_SHA256,
  LEGACY_REGISTER_V1_SNAPSHOT_SHA256
} from "../support/registerFixtures.js";

const migrationPath = "migrations/0055_register_support_publication.sql";
const productionRunbookPath =
  "docs/missions/2026-08-17-accounts-privacy-security/P3-02-production-database-principal-provisioning.md";

const HISTORICAL_READER_FILE="migrations/0103_password_recovery_t2.sql";
const HISTORICAL_READER_SHA="d90e9eaef8ffd4e21f86e99f2f9c669e0cb61897f89da4a8f15f1f1c857e082f";
const HISTORICAL_READER_SITES=Object.freeze([
  {signature:"identity.password_recovery_rules(bigint)",line:71},
  {signature:"identity.password_recovery_start(bytea,uuid,uuid[],jsonb,text,text,jsonb,jsonb,bigint)",line:161}
]);
function latestRegisterSites(file:string,text:string) {
  const matches=[...text.matchAll(/(?:max\s*\(\s*(?:[a-z_]+[.])?register_version\s*\)|ORDER\s+BY\s+(?:[a-z_]+[.])?register_version\s+DESC\s+LIMIT\s+1)/giu)];
  return matches.map(match=>{
    const before=text.slice(0,match.index),definitions=[...before.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.]+)\(([^)]*)\) RETURNS/gmi)],definition=definitions.at(-1);
    const signature=definition?definition[1]+'('+definition[2]!.split(',').map(arg=>arg.trim().split(/\s+/)[1]).join(',')+')':null;
    return {file,line:before.split('\n').length,signature};
  });
}
function readerClassification(site:ReturnType<typeof latestRegisterSites>[number],source:string,evidence:{ownerLogin:boolean;ownerMemberships:number;ordinaryCallable:boolean}) {
  return site.file===HISTORICAL_READER_FILE && createHash('sha256').update(source).digest('hex')===HISTORICAL_READER_SHA
    && HISTORICAL_READER_SITES.some(expected=>expected.signature===site.signature && expected.line===site.line)
    && !evidence.ownerLogin && evidence.ownerMemberships===0 && !evidence.ordinaryCallable
    ? 'RETIRED_HISTORICAL_READER' : 'LIVE_OR_UNVERIFIED_LATEST_READER';
}

/**
 * Side-by-side spec §13 (settings changes without an upload), plan D8, task S16; rulings R1, R2, R15 — the activation
 * pointer category, pinned the way the 0103 allow-list above is. The pointer (`register.settings_activation`) has ONE
 * SQL reader, `register.read_active_settings_version()`; 0124's activation, the release switch's hook and the switch's
 * commit check read it only through that function (R1). A site is pinned only while the file's bytes, the exact
 * {signature, line} and the catalog evidence (owner NOLOGIN without members; the API's billing role, the release operator
 * and, since 0169, the runner's role can call it, and no other) all hold; anything else is LIVE_OR_UNVERIFIED_POINTER_READER.
 * A pointer name that merely slips past the latest-version regex above is exactly what this category catches.
 * V4 start step, Task 57o-fix (the owner's answer of 8 Nov, "Your switched-on one (Recommended)": "the runner may read which
 * settings are switched on (a number, nothing private) ... (0169)"): D8's "the runner never names it" became "the runner names
 * it once": its reader of the switched-on version (run-settings.ts), for a background piece of a debate whose own version it
 * refuses; 0169 grants debateai_runtime EXECUTE (and so its two member roles); the pointer's table stays unreadable to it.
 */
const ACTIVATION_POINTER_FILE="migrations/0124_settings_activation.sql";
const ACTIVATION_POINTER_SHA="2db64b6e96273123bfb3f7e4daecf33bb57514fbfb9dc44be608e9de2ed64a2f";
const ACTIVATION_POINTER_SITES=Object.freeze([
  {signature:"register.read_active_settings_version()",line:190},
  {signature:"register.activate_settings_version(bigint,bigint,text,text,text)",line:241},
  {signature:"register.release_switch_settings_hook(text,bigint)",line:281},
  {signature:"register.settings_switch_check_at_commit()",line:303}
]);
/**
 * The only non-owner, non-superuser roles that may EXECUTE the reader (0124's two GRANT lines and 0169's, which reaches the runtime
 * role's two members too: has_function_privilege follows membership), sorted.
 */
const ACTIVATION_POINTER_EXECUTE_HOLDERS=Object.freeze(["debateai_authorization_runtime","debateai_billing_runtime","debateai_release_operator","debateai_runtime"]);
/** R2 + R15: the TypeScript files outside tests/ that may name the pointer, each under its own rule below. */
const ACTIVATION_POINTER_API_FILE="apps/api/src/active-settings-version.ts";
const ACTIVATION_POINTER_OPERATOR_FILE="tools/settings-version/settings-operator.ts";
const ACTIVATION_POINTER_SCHEMA_FILE="packages/db/src/schema.ts";
const ACTIVATION_POINTER_FORWARD_FILE="packages/db/src/migration-forward0124.ts";
/** Task 57o-fix (0169): the runner's one reader of the switched-on version, the grant's migration and its forward step's evidence. */
const ACTIVATION_POINTER_RUNNER_FILE="apps/runner/src/run-settings.ts";
const ACTIVATION_POINTER_GRANT_FILE="migrations/0169_piece_settings_version.sql";
const ACTIVATION_POINTER_GRANT_FORWARD_FILE="packages/db/src/migration-forward0169.ts";
const ACTIVATION_POINTER_RUNNER_GRANT="GRANT EXECUTE ON FUNCTION register.read_active_settings_version() TO debateai_runtime;";
/**
 * Case-INSENSITIVE (Postgres folds unquoted names: `REGISTER.READ_ACTIVE_SETTINGS_VERSION()` is the same call) and
 * whole-word: `_` is a word character, so packages/db/src/release-state.ts's SETTINGS_ACTIVATION_CONFLICT (a code, not a
 * read) and 0124's `settings_activation_insert_guard` do not match.
 */
const POINTER_NAME=/\b(?:read_active_settings_version|settings_activation)\b/iu;
const POINTER_TABLE_READ=/\b(?:FROM|JOIN)\s+register[.]settings_activation\b/iu;
const POINTER_READER_CALL=/\bregister[.]read_active_settings_version\s*\(\s*\)/iu;
/**
 * The only non-owner, non-superuser roles that may SELECT the pointer table itself, sorted: 0124's two GRANT lines and
 * Postgres's predefined pg_read_all_data (it reads every table by definition; a role made its member would appear here
 * by name, since has_table_privilege follows membership). The runner's role is not among them.
 */
const ACTIVATION_POINTER_TABLE_SELECT_HOLDERS=Object.freeze(["debateai_release_operator","debateai_release_owner","pg_read_all_data"]);
type PointerEvidence=Readonly<{readerOwner:string;ownerLogin:boolean;ownerMemberships:number;runtimeExecute:boolean;executeHolders:readonly string[];
  runtimeTableSelect:boolean;tableSelectHolders:readonly string[]}>;
/**
 * Every place a SQL text reads the pointer: a FROM/JOIN of the table, or a call of the reader that is not DDL naming it
 * (`FUNCTION register.read_active_settings_version()` in CREATE/ALTER/GRANT/REVOKE), comments blanked first (lengths
 * kept, so lines stay exact). Each site carries its enclosing function's one-line header signature, or null when the
 * read is outside every function body.
 */
function activationPointerSites(file:string,text:string) {
  const code=text.replace(/--[^\n]*/gu,comment=>' '.repeat(comment.length));
  const reads=[...code.matchAll(new RegExp(POINTER_TABLE_READ.source,'giu')),...code.matchAll(new RegExp(POINTER_READER_CALL.source,'giu'))]
    .filter(match=>!/\bFUNCTION\s+$/iu.test(code.slice(Math.max(0,match.index-40),match.index)))
    .sort((left,right)=>left.index-right.index);
  return reads.map(match=>{
    const before=code.slice(0,match.index),headers=[...before.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_.]+)\(([^)]*)\) RETURNS/gmi)],header=headers.at(-1);
    const bodyEnd=header===undefined?-1:code.indexOf('\n$$;',header.index);
    const signature=header!==undefined && match.index<bodyEnd
      ? header[1]+'('+header[2]!.split(',').map(arg=>arg.trim().split(/\s+/)[1]??'').join(',')+')' : null;
    return {file,line:before.split('\n').length,signature};
  });
}
function pointerSiteClassification(site:ReturnType<typeof activationPointerSites>[number],source:string,evidence:PointerEvidence) {
  return site.file===ACTIVATION_POINTER_FILE && createHash('sha256').update(source).digest('hex')===ACTIVATION_POINTER_SHA
    && ACTIVATION_POINTER_SITES.some(expected=>expected.signature===site.signature && expected.line===site.line)
    && evidence.readerOwner==='debateai_release_owner' && !evidence.ownerLogin && evidence.ownerMemberships===0
    && evidence.runtimeExecute && evidence.executeHolders.join(',')===ACTIVATION_POINTER_EXECUTE_HOLDERS.join(',')
    && !evidence.runtimeTableSelect && evidence.tableSelectHolders.join(',')===ACTIVATION_POINTER_TABLE_SELECT_HOLDERS.join(',')
    ? 'PINNED_ACTIVATION_POINTER_SITE' : 'LIVE_OR_UNVERIFIED_POINTER_READER';
}
/**
 * The code tokens naming the pointer, comments excluded, read DECODED (an escaped `read\u005factive_…` is caught):
 * string and template text and identifiers, once per name; plus, for an outermost static `+` concatenation or template
 * (`"read_active_" + "settings_version"`), each name its pieces do not already carry on their own.
 */
function pointerNameTokens(file:string,source:string):readonly ts.Node[] {
  const root=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,/[.][cm]?js$/u.test(file)?ts.ScriptKind.JS:ts.ScriptKind.TS);
  const found=[] as ts.Node[];
  const names=(text:string|undefined)=>text===undefined?0:(text.match(new RegExp(POINTER_NAME.source,'giu'))??[]).length;
  const isJoined=(node:ts.Node):node is ts.Expression=>(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.PlusToken)||ts.isTemplateExpression(node);
  const visit=(node:ts.Node):void=>{
    const text=ts.isStringLiteralLike(node)||ts.isTemplateLiteralToken(node)||ts.isIdentifier(node)?node.text:undefined;
    for(let index=0;index<names(text);index+=1)found.push(node);
    let outer:ts.Node|undefined=node.parent;
    while(outer!==undefined&&ts.isParenthesizedExpression(outer))outer=outer.parent;
    if(isJoined(node)&&!(outer!==undefined&&isJoined(outer))){
      let pieces=0;
      const count=(child:ts.Node):void=>{
        pieces+=names(ts.isStringLiteralLike(child)||ts.isTemplateLiteralToken(child)?child.text:undefined);
        ts.forEachChild(child,count);
      };
      ts.forEachChild(node,count);
      for(let index=pieces;index<names(staticText(node));index+=1)found.push(node);
    }
    ts.forEachChild(node,visit);
  };
  visit(root);
  return found;
}
/** Whether a census file names the pointer: its raw text, or (JS/TS) its decoded code tokens. */
function namesPointer(file:string,source:string):boolean {
  return POINTER_NAME.test(source)||(/[.][cm]?[jt]s$/u.test(file)&&pointerNameTokens(file,source).length>0);
}
/** The top-level function names in `root` whose bodies reach `constant` (directly or through another such function). */
function functionsReaching(root:ts.SourceFile,constant:string):ReadonlySet<string> {
  const uses=new Map<string,Set<string>>();
  for(const statement of root.statements){
    if(!ts.isFunctionDeclaration(statement)||statement.name===undefined)continue;
    const names=new Set<string>();
    const visit=(node:ts.Node):void=>{if(ts.isIdentifier(node))names.add(node.text);ts.forEachChild(node,visit);};
    if(statement.body!==undefined)visit(statement.body);
    uses.set(statement.name.text,names);
  }
  const reaching=new Set<string>();
  for(let grew=true;grew;){
    grew=false;
    for(const [name,names] of uses)if(!reaching.has(name)&&(names.has(constant)||[...reaching].some(other=>names.has(other)))){reaching.add(name);grew=true;}
  }
  return reaching;
}
/**
 * R2 + R15, file by file: the migration as written; the API's reader (the SQL text exactly ONCE, as one top-level module
 * constant both its readers reach: the cached reader and `readActiveSettingsVersionOn`); the operator (the reader's
 * call exactly once, plus at most one table read: the rollback's history, R78); files under tests/; the Drizzle table and 0124's postcondition evidence (no SQL
 * reading the table; the reader's name only as an entry of the evidence FUNCTIONS list). Task 57o-fix (0169): the runner's reader (the
 * SQL text exactly ONCE, one top-level module constant only createSwitchedOnSettingsReader reaches); 0169's migration (no read, only its
 * one GRANT names the reader as a call; not pinned by digest, so Task 57p can add its columns); 0169's evidence, as 0124's. Anything else fails.
 */
function pointerFileClassification(file:string,source:string) {
  if(!namesPointer(file,source))return 'NO_POINTER_NAME';
  if(file===ACTIVATION_POINTER_FILE)return createHash('sha256').update(source).digest('hex')===ACTIVATION_POINTER_SHA
    ?'ACTIVATION_POINTER_MIGRATION':'LIVE_OR_UNVERIFIED_POINTER_READER';
  if(file===ACTIVATION_POINTER_GRANT_FILE){
    const code=source.replace(/--[^\n]*/gu,comment=>' '.repeat(comment.length));
    const calls=[...code.matchAll(new RegExp(POINTER_READER_CALL.source,'giu'))];
    return activationPointerSites(file,source).length===0&&!POINTER_TABLE_READ.test(code)&&calls.length===1
      &&code.split(ACTIVATION_POINTER_RUNNER_GRANT).length===2?'RUNNER_GRANT_MIGRATION':'LIVE_OR_UNVERIFIED_POINTER_READER';
  }
  if(/^tests\//u.test(file))return 'TEST_FILE';
  if(!/[.][cm]?[jt]s$/u.test(file))return 'LIVE_OR_UNVERIFIED_POINTER_READER';
  const tokens=pointerNameTokens(file,source);
  const tokenText=(node:ts.Node):string=>ts.isStringLiteralLike(node)||ts.isIdentifier(node)||ts.isTemplateLiteralToken(node)?node.text
    :ts.isExpression(node)?staticText(node)??'':'';
  if(file===ACTIVATION_POINTER_API_FILE){
    const literal=tokens[0];
    const declaration=literal?.parent;
    if(tokens.length!==1||!ts.isStringLiteralLike(literal!)||!POINTER_READER_CALL.test(tokenText(literal!))||POINTER_TABLE_READ.test(tokenText(literal!))
      ||declaration===undefined||!ts.isVariableDeclaration(declaration)||!ts.isIdentifier(declaration.name)
      ||!ts.isVariableDeclarationList(declaration.parent)||(declaration.parent.flags&ts.NodeFlags.Const)===0
      ||!ts.isVariableStatement(declaration.parent.parent)||!ts.isSourceFile(declaration.parent.parent.parent))return 'LIVE_OR_UNVERIFIED_POINTER_READER';
    const reaching=functionsReaching(declaration.parent.parent.parent,declaration.name.text);
    return reaching.has('readActiveSettingsVersionOn')&&reaching.has('createActiveSettingsVersionReader')
      ?'API_POINTER_READER':'LIVE_OR_UNVERIFIED_POINTER_READER';
  }
  if(file===ACTIVATION_POINTER_OPERATOR_FILE){
    // R2 + R15; final fix wave F7 (ruling R78): exactly one call of the reader, and at most one read of the table: the
    // rollback's history read, a top-level const reached only by rollbackSettingsVersion.
    const reader=tokens.filter(node=>ts.isStringLiteralLike(node)&&POINTER_READER_CALL.test(tokenText(node))&&!POINTER_TABLE_READ.test(tokenText(node)));
    const history=tokens.filter(node=>ts.isStringLiteralLike(node)&&POINTER_TABLE_READ.test(tokenText(node))&&!POINTER_READER_CALL.test(tokenText(node)));
    if(reader.length!==1||history.length>1||reader.length+history.length!==tokens.length)return 'LIVE_OR_UNVERIFIED_POINTER_READER';
    for(const node of history){
      const declaration=node.parent;
      if(declaration===undefined||!ts.isVariableDeclaration(declaration)||!ts.isIdentifier(declaration.name)
        ||!ts.isVariableDeclarationList(declaration.parent)||(declaration.parent.flags&ts.NodeFlags.Const)===0
        ||!ts.isVariableStatement(declaration.parent.parent)||!ts.isSourceFile(declaration.parent.parent.parent))return 'LIVE_OR_UNVERIFIED_POINTER_READER';
      if([...functionsReaching(declaration.parent.parent.parent,declaration.name.text)].join(',')!=='rollbackSettingsVersion')return 'LIVE_OR_UNVERIFIED_POINTER_READER';
    }
    return 'OPERATOR_POINTER_READER';
  }
  if(file===ACTIVATION_POINTER_RUNNER_FILE){
    const literal=tokens[0];
    const declaration=literal?.parent;
    if(tokens.length!==1||!ts.isStringLiteralLike(literal!)||!POINTER_READER_CALL.test(tokenText(literal!))||POINTER_TABLE_READ.test(tokenText(literal!))
      ||declaration===undefined||!ts.isVariableDeclaration(declaration)||!ts.isIdentifier(declaration.name)
      ||!ts.isVariableDeclarationList(declaration.parent)||(declaration.parent.flags&ts.NodeFlags.Const)===0
      ||!ts.isVariableStatement(declaration.parent.parent)||!ts.isSourceFile(declaration.parent.parent.parent))return 'LIVE_OR_UNVERIFIED_POINTER_READER';
    return [...functionsReaching(declaration.parent.parent.parent,declaration.name.text)].join(',')==='createSwitchedOnSettingsReader'
      ?'RUNNER_POINTER_READER':'LIVE_OR_UNVERIFIED_POINTER_READER';
  }
  const readsTable=tokens.some(node=>POINTER_TABLE_READ.test(tokenText(node)));
  if(file===ACTIVATION_POINTER_SCHEMA_FILE){
    return !readsTable&&!/read_active_settings_version/iu.test(source)&&!tokens.some(node=>/read_active_settings_version/iu.test(tokenText(node)))
      ?'MIGRATION_MACHINERY':'LIVE_OR_UNVERIFIED_POINTER_READER';
  }
  if(file===ACTIVATION_POINTER_FORWARD_FILE||file===ACTIVATION_POINTER_GRANT_FORWARD_FILE){
    const evidenceOnly=tokens.filter(node=>/read_active_settings_version/iu.test(tokenText(node))).every(node=>{
      const list=node.parent;
      const holder=list!==undefined&&ts.isArrayLiteralExpression(list)?list.parent:undefined;
      const declaration=holder!==undefined&&ts.isAsExpression(holder)?holder.parent:holder;
      return ts.isStringLiteralLike(node)&&declaration!==undefined&&ts.isVariableDeclaration(declaration)&&ts.isIdentifier(declaration.name)&&declaration.name.text==='FUNCTIONS';
    });
    return !readsTable&&evidenceOnly?'MIGRATION_MACHINERY':'LIVE_OR_UNVERIFIED_POINTER_READER';
  }
  return 'LIVE_OR_UNVERIFIED_POINTER_READER';
}
/** The modules a file imports (static, re-export, import-equals, dynamic import(), require(), import types), resolved. */
function importedModules(file:string,source:string):readonly string[] {
  const root=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,/[.][cm]?js$/u.test(file)?ts.ScriptKind.JS:ts.ScriptKind.TS);
  const specifiers=[] as string[];
  const visit=(node:ts.Node):void=>{
    if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier!==undefined&&ts.isStringLiteralLike(node.moduleSpecifier))specifiers.push(node.moduleSpecifier.text);
    if(ts.isExternalModuleReference(node)&&ts.isStringLiteralLike(node.expression))specifiers.push(node.expression.text);
    if(ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||(ts.isIdentifier(node.expression)&&node.expression.text==='require'))
      &&node.arguments[0]!==undefined&&ts.isStringLiteralLike(node.arguments[0]))specifiers.push(node.arguments[0].text);
    if(ts.isImportTypeNode(node)&&ts.isLiteralTypeNode(node.argument)&&ts.isStringLiteralLike(node.argument.literal))specifiers.push(node.argument.literal.text);
    ts.forEachChild(node,visit);
  };
  visit(root);
  return specifiers.map(specifier=>specifier.startsWith('.')
    ?posix.normalize(posix.join(posix.dirname(file),specifier)).replace(/[.](?:[cm]?[jt]s)$/u,''):specifier);
}
function isPointerReaderModule(module:string):boolean {
  return /^apps\/api\/src\/active-settings-version(?:[.][cm]?[jt]s)?$/u.test(module)||module.startsWith('tools/settings-version/')
    ||(!module.startsWith('apps/')&&!module.startsWith('tools/')&&!module.startsWith('packages/')
      &&/active-settings-version|(?:^|\/)settings-version(?:\/|$)/u.test(module));
}
function importsPointerReader(file:string,source:string):boolean {
  return importedModules(file,source).some(isPointerReaderModule);
}
/**
 * The import closure of `entries` over the census `sources`: relative imports resolved to census files (.ts/.mts/.tsx/
 * .js/.mjs/.cjs, or a folder's index), workspace packages (`@debateai/<name>[/<subpath>]`) through their package.json
 * exports, followed transitively (type-only imports too: conservative). Returns each reached pointer-reader module with
 * the import chain that reaches it, so one more runner import of a module that pulls in a reader (apps/api's
 * release-state.ts imports active-settings-version.ts) fails.
 */
function pointerReaderImportChains(entries:readonly string[],sources:ReadonlyMap<string,string>,packages:ReadonlyMap<string,string>):readonly string[] {
  const resolve=(module:string):string|undefined=>{
    const base=packages.get(module)??module;
    return [base,...['.ts','.mts','.tsx','.js','.mjs','.cjs','/index.ts','/index.js'].map(suffix=>base+suffix)].find(candidate=>sources.has(candidate));
  };
  const via=new Map<string,string|null>(entries.map(entry=>[entry,null]));
  const queue=[...entries],chains=[] as string[];
  while(queue.length>0){
    const file=queue.shift()!;
    for(const module of importedModules(file,sources.get(file)??'')){
      const target=resolve(module);
      if(isPointerReaderModule(module)||(target!==undefined&&isPointerReaderModule(target))){
        const chain=[target??module];
        for(let at:string|null=file;at!==null;at=via.get(at)??null)chain.unshift(at);
        chains.push(chain.join(' -> '));
        continue;
      }
      if(target===undefined||via.has(target)||!/[.][cm]?[jt]sx?$/u.test(target))continue;
      via.set(target,file);queue.push(target);
    }
  }
  return chains;
}
/** `@debateai/<name>[/<subpath>]` → the census path its package.json exports, for every workspace package. */
async function workspacePackageEntries():Promise<ReadonlyMap<string,string>> {
  const entries=new Map<string,string>();
  for(const folder of await readdir("packages")){
    const manifest=await readFile(`packages/${folder}/package.json`,"utf8").then(text=>JSON.parse(text) as {name?:string;exports?:unknown;main?:string},()=>null);
    if(manifest?.name===undefined)continue;
    const exported=manifest.exports??manifest.main;
    const map:Record<string,unknown>=typeof exported==="string"?{".":exported}:typeof exported==="object"&&exported!==null?exported as Record<string,unknown>:{};
    for(const [subpath,target] of Object.entries(map)){
      if(typeof target!=="string")continue;
      entries.set(subpath==="."?manifest.name:`${manifest.name}/${subpath.replace(/^[.]\//u,"")}`,posix.normalize(`packages/${folder}/${target}`));
    }
  }
  return entries;
}

async function migrationSource(): Promise<string> {
  return readFile(migrationPath, "utf8").catch(() => "");
}

const execFileAsync = promisify(execFile);
const CENSUS_ROOTS = Object.freeze([
  "apps", "packages", "acceptance", "tests", "tools", "scripts", "migrations"
]);
/** The pointer's census of names: the census roots plus deploy/ (the release tooling calls the operator CLI, never reads). */
const ACTIVATION_POINTER_CENSUS_ROOTS = Object.freeze([...CENSUS_ROOTS, "deploy"]);
const CLOSED_WRITE_SURFACES = new Set([
  "migrations/0055_register_support_publication.sql",
  "packages/register/src/register-publication.ts",
  "tests/architecture/register-support-publication.test.ts",
  "tests/integration/register-support-publication.test.ts"
]);
const EXPECTED_DENIED_REGISTER_WRITE =
  "INSERT INTO register.register_row(register_version,row_key,value_json,source_ref) "
  + "VALUES(4,'operator-direct-dml','true'::jsonb,'deployment:forbidden')";
const DENIED_REGISTER_WRITE_CALLERS: ReadonlyMap<string, string> = new Map([
  ["tests/integration/dev-deployment-register.test.ts", "operatorPool"],
  ["tests/integration/production-database-principals.test.ts", "heldPool"]
] as const);

type StaticSql = Readonly<{ file: string; text: string }>;

function normalizedSql(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

function isExpectedDeniedRegisterWrite(statement: StaticSql): boolean {
  return DENIED_REGISTER_WRITE_CALLERS.has(statement.file)
    && normalizedSql(statement.text) === EXPECTED_DENIED_REGISTER_WRITE;
}

function staticText(node: ts.Expression): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return staticText(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticText(node.left);
    const right = staticText(node.right);
    return left === undefined || right === undefined ? undefined : left + right;
  }
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;
    for (const span of node.templateSpans) {
      const member = staticText(span.expression);
      if (member === undefined) return undefined;
      text += member + span.literal.text;
    }
    return text;
  }
  if (ts.isTaggedTemplateExpression(node)) return staticText(node.template);
  return undefined;
}

function collectStaticSql(file: string, source: string): StaticSql[] {
  if (extname(file) === ".sql") return [{ file, text: source }];
  const scriptKind = extname(file) === ".js" || extname(file) === ".mjs"
    ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const root = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind);
  const statements: StaticSql[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isExpression(node)) {
      const text = staticText(node);
      if (text !== undefined && /\bregister[.](?:register_row|register_version(?:_id_seq)?)\b/iu.test(text)) {
        statements.push({ file, text });
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return statements;
}

async function repositoryCensus(): Promise<Readonly<{
  files: readonly string[];
  sql: readonly StaticSql[];
  sources: ReadonlyMap<string, string>;
}>> {
  const result = await execFileAsync("git", [
    "ls-files", "--cached", "--others", "--exclude-standard", "--", ...CENSUS_ROOTS
  ]);
  const files = result.stdout.split("\n").filter((file) => /[.](?:[cm]?[jt]s|sql)$/u.test(file));
  const entries = await Promise.all(files.map(async (file) => [file, await readFile(file, "utf8")] as const));
  const sources = new Map(entries);
  return Object.freeze({
    files: Object.freeze(files),
    sources,
    sql: Object.freeze(entries.flatMap(([file, source]) => collectStaticSql(file, source)))
  });
}

stopAfterATimeout();
describe("REGISTER-SUPPORT-PUBLICATION schema source contract", () => {
  // Two tests read the catalog of a database taken through every migration. They share one, made by whichever asks first.
  // Each takes back the rights it hands out on the functions and tables it reads, and checks that they are as before.
  let catalog: Promise<TestDatabase> | undefined;
  const migratedCatalog = (): Promise<TestDatabase> => catalog ??= (async () => {
    const made = await startTestDatabase();
    try {
      await migrate(made.pool);
      return made;
    } catch (error) {
      await made.stop();
      throw error;
    }
  })();
  afterAll(async () => { await (await catalog?.catch(() => undefined))?.stop(); });

  it("pins the reader-first rollout, explicit old-binary version, and forward-only containment recipe", async () => {
    const [runbook, runtimeEnvironment, apiMain, runnerMain, compatibilityTest,
      developmentTest, productionTest] = await Promise.all([
      readFile(productionRunbookPath, "utf8"),
      readFile("packages/register/src/runtime-environment.ts", "utf8"),
      readFile("apps/api/src/main.ts", "utf8"),
      readFile("apps/runner/src/main.ts", "utf8"),
      readFile("tests/integration/register-support-publication.test.ts", "utf8"),
      readFile("tests/integration/dev-deployment-register.test.ts", "utf8"),
      readFile("tests/integration/production-database-principals.test.ts", "utf8")
    ]);
    const rolloutStart = runbook.indexOf("## Support configuration rollout and forward-only rollback");
    expect(rolloutStart).toBeGreaterThanOrEqual(0);
    const rollout = runbook.slice(rolloutStart);
    const compactRollout = rollout.replace(/\s+/gu, " ");

    const orderedSteps = [
      "1. Apply `migrations/0055_register_support_publication.sql`",
      "2. Validate immutable v1/v4 history and the allocator",
      "3. Deploy schema-1 support readers",
      "4. Provision and test the support-configuration operator",
      "5. Publish the complete 16-key production snapshot disabled",
      "6. Capture the publication receipt and post-COMMIT acknowledgement"
    ];
    let cursor = -1;
    for (const step of orderedSteps) {
      const next = compactRollout.indexOf(step);
      expect(next, `missing rollout step: ${step}`).toBeGreaterThan(cursor);
      cursor = next;
    }

    expect(compactRollout).toContain("explicit deployed `REGISTER_VERSION`");
    expect(compactRollout).toContain("old binary must receive an explicit immutable `REGISTER_VERSION`");
    expect(compactRollout).toContain("publish OFF first");
    expect(compactRollout).toContain("NOLOGIN");
    expect(compactRollout).toContain("terminate established support-operator sessions");
    expect(compactRollout).toContain("remove the credential file");
    expect(compactRollout).toContain("Only after containment");
    expect(compactRollout).toContain("recorded time, not commit time");
    expect(rollout).not.toMatch(/(?:DELETE\s+FROM|DROP\s+(?:TABLE|FUNCTION|SCHEMA)|reverse\s+migration)/iu);

    const initializer = /<!-- SUPPORT-CONFIG-INITIALIZER-BEGIN -->([\s\S]*?)<!-- SUPPORT-CONFIG-INITIALIZER-END -->/u
      .exec(rollout)?.[1] ?? "";
    for (const binding of [
      "node --import tsx --input-type=module -",
      "/run/debateai/support-config/operator.json",
      "018e51cd-6ba7-4f42-8cb6-6b8292f2e031",
      "deployment:production-initial-off:change-2026-09-06",
      "withProductionSupportConfigCliConnection",
      "createPostgresRegisterPublicationPort(boundedOperatorPool).publishSupport",
      "parseRegisterVersionText(deployedBaseText)",
      "expectedSupportRegisterVersion: null",
      "schemaVersion: 1",
      "patch: SUPPORT_CONFIGURATION_KEYS.map",
      "support_enabled: \"false\"",
      "support_retention_policy: '\"keep\"'",
      "support_retention_ratified_by: \"null\"",
      "const receipt: SupportPublicationReceipt",
      "const commitAcknowledgedAt = new Date()",
      "SUPPORT_CONFIGURATION_INITIALIZED=",
      "supportSnapshotSha256: receipt.supportSnapshotSha256",
      "snapshotSha256: receipt.snapshotSha256",
      "recordedAt: receipt.recordedAt.toISOString()"
    ]) expect(initializer, `missing executable initializer binding: ${binding}`).toContain(binding);
    expect(initializer.match(/^  support_[a-z0-9_]+:/gmu)).toHaveLength(16);
    expect(initializer).not.toMatch(
      /(?:process[.]env|\bcurrent\b|\blatest\b|MIGRATION_DATABASE_URL|databaseUrl|password|token|publishGeneral|publish_support_configuration|[.]query\s*\()/iu
    );
    // VACUOUS-ORDERING GUARD: the binding loop above pins
    // "const commitAcknowledgedAt = new Date()" but not the connection call, so
    // a missing connection gave indexOf -1 and this comparison passed anyway.
    expect(initializer).toContain("await withProductionSupportConfigCliConnection");
    expect(initializer.indexOf("await withProductionSupportConfigCliConnection"))
      .toBeLessThan(initializer.indexOf("const commitAcknowledgedAt = new Date()"));

    const compatibilitySchedule = compatibilityTest.slice(
      compatibilityTest.indexOf('it("keeps exact historical v1/v4 bytes'),
      compatibilityTest.indexOf('it("accepts legacy 755')
    );
    const developmentSchedule = developmentTest.slice(
      developmentTest.indexOf('it("initializes the complete 16-key development'),
      developmentTest.indexOf("it.each([", developmentTest.indexOf(
        'it("initializes the complete 16-key development'
      ))
    );
    const productionSchedule = productionTest.slice(
      productionTest.indexOf('it("publishes emergency off before cleanup'),
      productionTest.indexOf('it("makes NOLOGIN visible', productionTest.indexOf(
        'it("publishes emergency off before cleanup'
      ))
    );
    for (const binding of [
      "CREATE ROLE ${operatorRole} LOGIN INHERIT",
      "createPostgresRegisterPublicationPort(operatorPool)",
      "operatorPort.publishSupport",
      "completeSupportPatch(false)",
      "operatorPort.readSupportStatus"
    ]) expect(compatibilitySchedule, `compatibility schedule bypass: ${binding}`).toContain(binding);
    expect(compatibilitySchedule).not.toMatch(/const initial = await publishSupport[(]/u);
    for (const binding of [
      "provisionDevelopmentDatabasePrincipals",
      "createPool(developmentOperatorUrl(",
      "createPostgresRegisterPublicationPort(operatorPool)",
      "port.publishSupport",
      "SUPPORT_CONFIGURATION_KEYS.map",
      "operatorPool.query",
      "port.publishGeneral"
    ]) expect(developmentSchedule, `development initializer bypass: ${binding}`).toContain(binding);
    expect(developmentSchedule).not.toMatch(/register[.]publish_support_configuration|database[.]pool[.]connect/u);
    for (const binding of [
      "readLegacyDevelopmentV4Rows",
      "DETERMINISTIC_DEVELOPMENT_V4_SNAPSHOT_SHA256",
      "rows: deterministicV4Rows",
      "createPostgresRegisterPublicationPort(heldPool)",
      "SUPPORT_CONFIGURATION_KEYS.map",
      "operatorRegister.publishSupport",
      "heldPool.query",
      "operatorRegister.publishGeneral"
    ]) expect(productionSchedule, `production initializer bypass: ${binding}`).toContain(binding);
    expect(productionSchedule).not.toMatch(/register[.]publish_support_configuration/u);

    const statusBlock = /```text\n([\s\S]*?)\n```/u.exec(rollout)?.[1] ?? "";
    for (const field of [
      "deployed_register_version", "active_support_register_version",
      "support_schema_version", "marker_recorded_at", "base_register_version",
      "publication_uuid", "changed_keys", "source_ref", "request_sha256",
      "support_snapshot_sha256", "snapshot_sha256", "support_rows",
      "refresh_deadline_ms", "calls_today", "kb_status", "relay_state",
      "retention_state"
    ]) expect(statusBlock).toContain(`${field}:`);
    expect(statusBlock).not.toMatch(/(?:password|connection[_ ]?url|token|transcript|ip_address|identity|raw_response)/iu);

    // The API, the runner and (paid plans P14b) the owner's billing commands each read an explicit REGISTER_VERSION.
    expect(runtimeEnvironment.match(/REGISTER_VERSION: legacyRegisterVersion/gu)).toHaveLength(3);
    expect(runtimeEnvironment).not.toMatch(
      /REGISTER_VERSION:\s*legacyRegisterVersion\s*[.]\s*(?:default|optional|catch)/u
    );
    expect(apiMain).toContain("environment.REGISTER_VERSION");
    expect(runnerMain.match(/environment[.]REGISTER_VERSION/gu)?.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps the support reader on one bounded isolated control-plane statement and preserves ordinary pools", async () => {
    const [databaseSource, supportSource, migration] = await Promise.all([
      readFile("packages/db/src/index.ts", "utf8"),
      readFile("packages/register/src/support-config.ts", "utf8"),
      migrationSource()
    ]);
    const ordinaryStart = databaseSource.indexOf("export function createPool(");
    const ordinaryEnd = databaseSource.indexOf("\n}\n", ordinaryStart) + 3;
    const ordinaryPoolBody = databaseSource.slice(ordinaryStart, ordinaryEnd);

    expect(databaseSource).toContain("export function createSupportControlPlanePool(");
    // Connection budget (2026-10-10): the size and the wait come from the
    // budget table (packages/db/src/pool-budget.ts), still 2 and 200 ms.
    expect(SUPPORT_CONTROL_PLANE_POOL).toMatchObject({ max: 2, connectionTimeoutMillis: 200 });
    for (const option of [
      "max: SUPPORT_CONTROL_PLANE_POOL.max",
      "connectionTimeoutMillis: SUPPORT_CONTROL_PLANE_POOL.connectionTimeoutMillis",
      "statement_timeout: 700", "query_timeout: 750"
    ]) expect(databaseSource).toContain(option);
    expect(ordinaryPoolBody).not.toMatch(/SUPPORT|statement_timeout|query_timeout/iu);
    expect(supportSource).not.toContain("createPostgresRegisterPublicationPort");
    expect(supportSource).toContain("FROM register.read_support_configuration_status()");
    expect(supportSource.match(/client[.]query/gu)).toHaveLength(1);

    const selectorStart = migration.indexOf("FUNCTION register._current_support_register_version");
    const selectorEnd = migration.indexOf("$function$;", selectorStart);
    const selector = migration.slice(selectorStart, selectorEnd);
    const statusStart = migration.indexOf("FUNCTION register.read_support_configuration_status");
    const statusEnd = migration.indexOf("$function$;", statusStart);
    const status = migration.slice(statusStart, statusEnd);
    for (const invariant of [
      "WHERE version.sealed",
      "version.publication_kind = 'SUPPORT_CONFIGURATION'",
      "ORDER BY version.register_version DESC",
      "LIMIT 1"
    ]) expect(selector).toContain(invariant);
    expect(selector).not.toContain("snapshot_sha256");
    expect(selector).not.toContain("schema_version");
    for (const invariant of [
      "JOIN register.register_version AS version USING (register_version)",
      "annotated.snapshot_sha256::text",
      "register._snapshot_sha256(annotated.register_version)",
      "annotated.marker_value ->> 'target_register_version'",
      "annotated.marker_schema_version",
      "register._support_snapshot_sha256(annotated.register_version)",
      ") = 16",
      "integrity_valid boolean"
    ]) expect(status).toContain(invariant);
    // The read in force is 0251's: the same checks but one. It no longer works out the whole register version's hash again,
    // whose cost grows with every row of the register and ran past the pool's 700 ms on the live register; the help chat's
    // own rows are still hashed again on every read.
    const replacing = await readFile("migrations/0251_support_status_read.sql", "utf8");
    const currentStart = replacing.indexOf("FUNCTION register.read_support_configuration_status");
    const current = replacing.slice(currentStart, replacing.indexOf("$function$;", currentStart));
    expect(currentStart).toBeGreaterThan(-1);
    for (const invariant of [
      "JOIN register.register_version AS version USING (register_version)",
      "annotated.marker_value ->> 'target_register_version'",
      "annotated.marker_schema_version",
      "register._support_snapshot_sha256(annotated.register_version)",
      ") = 16",
      ") = 8",
      "annotated.row_count = (",
      "integrity_valid boolean",
      "SECURITY DEFINER",
      "SET search_path = pg_catalog, register"
    ]) expect(current, invariant).toContain(invariant);
    expect(current).not.toMatch(/register[.]_snapshot_sha256\(/u);
    expect(supportSource).toContain("schema_version,integrity_valid");
    expect(supportSource).not.toContain("1::integer AS schema_version");
  });

  it("keeps every future API support module behind the injected port boundary", async () => {
    const result = await execFileAsync("git", [
      "ls-files", "--cached", "--others", "--exclude-standard", "--", "apps/api/src/support"
    ]);
    const files = result.stdout.split("\n").filter((file) => /[.][cm]?[jt]s$/u.test(file));
    const violations = (await Promise.all(files.map(async (file) => ({
      file,
      source: await readFile(file, "utf8")
    })))).filter(({ source }) =>
      /(?:from\s+["']pg["']|@debateai\/db|createPool|PoolClient|RegisterPublicationPort|createPostgresRegisterPublicationPort|publishSupport)/u.test(source)
    ).map(({ file }) => file);
    expect(violations).toEqual([]);
  });

  it("keeps support operator credentials on the bounded dedicated file loader", async () => {
    const [loader, apiEnvironment] = await Promise.all([
      readFile("apps/runner/src/support-config-cli-credentials.ts", "utf8"),
      readFile("apps/runner/src/dev-api-environment.ts", "utf8")
    ]);
    expect(loader).toContain("O_NOFOLLOW");
    expect(loader).toContain("metadata.uid !== currentUid()");
    expect(loader).toContain("metadata.nlink !== 1");
    expect(loader).toContain("PRIVATE_FILE_MODE");
    expect(loader).toContain("PRIVATE_DIRECTORY_MODE");
    expect(loader).toContain("MAX_DEVELOPMENT_CREDENTIAL_FILE_BYTES");
    expect(loader).toContain("MAX_PRODUCTION_CREDENTIAL_FILE_BYTES");
    expect(loader).toContain("SUPPORT_CONFIG_OPERATOR_DATABASE_URL");
    expect(loader).toContain("debateai_dev_support_config_operator");
    expect(loader).toContain("debateai_prod_support_config_operator");
    expect(loader).toContain("loadProductionSupportConfigCliCredentials");
    expect(loader).toContain("withProductionSupportConfigCliConnection");
    expect(loader).toContain("connectionTimeoutMillis");
    expect(loader).toContain("statement_timeout");
    expect(loader).toContain("query_timeout");
    expect(loader).toContain("await pool.end()");
    expect(loader).not.toMatch(/process[.]env|MIGRATION_DATABASE_URL/u);

    const keyList = apiEnvironment.slice(
      apiEnvironment.indexOf("DEVELOPMENT_API_ENVIRONMENT_KEYS"),
      apiEnvironment.indexOf("] as const", apiEnvironment.indexOf("DEVELOPMENT_API_ENVIRONMENT_KEYS"))
    );
    expect(keyList).not.toContain("SUPPORT_CONFIG_OPERATOR_DATABASE_URL");
    expect(apiEnvironment).not.toContain('databases.get("SUPPORT_CONFIG_OPERATOR_DATABASE_URL")');
  });

  it("pins the exact pre-migration legacy v1 and deterministic test-panel v4 snapshots", () => {
    expect(LEGACY_REGISTER_V1_SNAPSHOT_SHA256)
      .toBe("8fde270cae50e99ea7ff723f50c26a64833a72347838ed4aee0eb9cbfea3104b");
    // The sealed three-slot v4 of the P3-02 runbook; see `tests/support/registerFixtures.ts`.
    expect(DETERMINISTIC_DEVELOPMENT_V4_SNAPSHOT_SHA256)
      .toBe("120bdfea9776cff519113d915694f02b1e4302a14a4282c8e6272a0bf09a5e96");
  });

  /**
   * SYNC3 fix round 1. This row and the one after it were ONE row, and dev's
   * moved snapshot constant failed in the middle of it (red on dev itself), so
   * the gate matched it by name as "known red" and the 248-decimal census, the
   * AST census and the canonical-serializer refusal below never ran. Every
   * assertion of this line lives in THIS row, which runs; dev's own
   * expectation is alone in the next row.
   */
  it("preserves the exact legacy v1 hash while the actual port input owns all 248 policy decimals", async () => {
    const bootstrap = await loadBootstrapRegister();
    const historicalRows = buildBootstrapRegisterPublicationRows(bootstrap);
    const developmentRows = await buildDevelopmentDeploymentRegisterPublicationRows(
      bootstrap,
      TEST_DEVELOPMENT_PROVIDER_PANEL
    );
    expect(historicalRows).toHaveLength(14);
    // W10/3 x T16: 47 -> 49. The development deployment now seals the two
    // synthesis-role cost rows `synthesizerCallBound` and `evaluatorCallBound`
    // (migrations/0064_synthesis_role_cost_rows.sql, minted through T16's
    // mechanism in `buildAlgorithmRegisterRows`), and this pin counts the rows
    // the publication port actually emits. MEASURED, not inferred: the port
    // emits 49 with no duplicate keys, and 47 with exactly those two keys
    // removed — so the two W10 rows are the whole delta and nothing else moved.
    //
    // The three neighbouring counts are deliberately UNCHANGED: `historicalRows`
    // is the bootstrap set and `readLegacyDevelopmentV4Rows` an on-disk legacy
    // snapshot, neither of which a new deployment row can reach.
    //
    // DEV-SYNC 2026-09-18 x B10: 49 -> 50. The security hardening seals one more
    // deployment row, `admissionPolicy` (ask / public-read / recovery-start
    // budgets; packages/register/src/session-policy.ts). It is a DEPLOYMENT row
    // and deliberately not a bootstrap row, so `historicalRows` stays 14 and its
    // legacy hash below is untouched. MEASURED: the port emits 50 with no
    // duplicate keys, and 49 with exactly `admissionPolicy` removed.
    //
    // TASK 11 x V-28: 50 -> 51. The deployment now also seals `costEnvelopePolicy`
    // (the per-run and daily spending ceilings, in money;
    // packages/register/src/cost-envelope-policy.ts). It is a DEPLOYMENT row for
    // the same reason `admissionPolicy` is, so `historicalRows` stays 14 and the
    // legacy hash below is untouched. MEASURED: the port emits 51 with no
    // duplicate keys, and 50 with exactly `costEnvelopePolicy` removed.
    //
    // VERDICT STORY (spec 2026-09-26 §9): 51 -> 57. The development deployment
    // now also seals the six OPTIONAL story rows (packages/register/src/
    // story-policy.ts); the seventh, the money row, is sealed only by a HOSTED
    // publication. They are DEPLOYMENT rows, so `historicalRows` stays 14 and
    // the legacy hash below is untouched: 57 with no duplicate keys, and 51
    // with exactly the six story keys removed.
    //
    // PAID PLANS G2: 57 -> 58. The development deployment now also seals
    // `countryPolicy` (packages/register/src/country-policy.ts). A DEPLOYMENT
    // row, so `historicalRows` stays 14: 58 with no duplicate keys, 57 with it
    // removed.
    //
    // PAID PLANS (spec 2026-09-29 §2.5.1, Task B4a): 58 -> 60. The deployment now
    // also seals `billingPlans` and `billingPolicy` (billing OFF). They are
    // DEPLOYMENT rows, so `historicalRows` stays 14 and the legacy hash is
    // untouched. MEASURED: the port emits 60 with no duplicate keys, and 58 with
    // exactly the two billing keys removed.
    //
    // PAID PLANS (spec 2026-09-29 §2.5.9, Task P16a): +1. The deployment now also seals
    // `taxAuthorities`. A DEPLOYMENT row, so `historicalRows` stays 14 and the legacy hash is untouched.
    // MEASURED: the port emits 61 with no duplicate keys, and 60 with the key removed.
    //
    // hate-speech S02 x THE OWNER'S RULING OF 2026-10-04: +1. The deployment now also seals `publicationCheckPolicy`
    // (the pre-publish check's deadline; packages/register/src/publication-check-policy.ts). A DEPLOYMENT row, so
    // `historicalRows` stays 14 and the legacy hash is untouched. MEASURED: the port emits 62 with no duplicate keys,
    // and 61 with the key removed.
    //
    // Debate shape (P2b Task 6, 2026-10-13): +1. The runner seals `mapContractHash` (computeDevelopmentContractRows). A contract row, so `historicalRows` stays 14 and the legacy hash is untouched.
    // Engine redesign (R1d Task 4, 2026-10-16): +1. The runner seals `engineContractHash` (computeDevelopmentContractRows), code-owned like the map's. A contract row, so `historicalRows` stays 14 and the legacy hash is untouched.
    // R22 decision 18: +1. The deployment now also seals `abuseLimits`, made-up values (a hosted file brings its own). A DEPLOYMENT row, so `historicalRows` stays 14 and the legacy hash is untouched.
    const storyKeys: readonly string[] = STORY_ROW_KEYS;
    expect(developmentRows).toHaveLength(68);
    expect(developmentRows.filter((row) => !storyKeys.includes(row.rowKey))).toHaveLength(62);
    expect(developmentRows.filter((row) => row.rowKey !== "admissionPolicy")).toHaveLength(67);
    expect(developmentRows.filter((row) => row.rowKey !== "costEnvelopePolicy")).toHaveLength(67);
    expect(developmentRows.filter((row) => row.rowKey !== "countryPolicy")).toHaveLength(67);
    expect(developmentRows.filter((row) => !["billingPlans", "billingPolicy"].includes(row.rowKey))).toHaveLength(66);
    expect(developmentRows.filter((row) => row.rowKey !== "taxAuthorities")).toHaveLength(67);
    expect(developmentRows.filter((row) => row.rowKey !== "publicationCheckPolicy")).toHaveLength(67);
    expect(developmentRows.filter((row) => row.rowKey !== "abuseLimits")).toHaveLength(67);
    // The daily outbound mail limit (owner's rulings of 2026-11-01, moved onto V4 on 2026-11-07): +1. A DEPLOYMENT row, so `historicalRows` stays 14.
    expect(developmentRows.filter((row) => row.rowKey !== "outboundMailPolicy")).toHaveLength(67);
    // A19 x MODEL SCORECARD: it adds no row to these counts, deliberately (paid plans S1a: +0). `modelScorecard` is NOT a
    // code-owned deployment row: local mode reads the bundled public file
    // (scorecards/current.json), and the hosted scorecard is an ADDITIVE operator
    // row published with `--scorecard`. A code-owned default would seal the
    // one-version-behind public scorecard wherever an operator forgot the flag.
    expect(developmentRows.map((row) => row.rowKey)).not.toContain(MODEL_SCORECARD_ROW_KEY);
    expect(developmentRows.filter(row=>row.rowKey!=="consumerRecoveryPolicy")).toHaveLength(67);
    expect(developmentRows.filter(row=>row.rowKey==="consumerRecoveryPolicy")).toHaveLength(1);
    expect(await readLegacyDevelopmentV4Rows()).toHaveLength(32);
    expect(computeRegisterSnapshotSha256(historicalRows)).toBe(LEGACY_REGISTER_V1_SNAPSHOT_SHA256);

    const policyKeys = new Set([
      ...AUTH_POLICY_ROW_KEYS,
      "mfaPolicy", "sessionPolicy", "recoveryPolicy", "productRolePolicy"
    ]);
    const countNumbers = (value: unknown): number => {
      if (typeof value === "number") return 1;
      if (Array.isArray(value)) return value.reduce((sum, member) => sum + countNumbers(member), 0);
      if (value !== null && typeof value === "object") {
        return Object.values(value).reduce((sum, member) => sum + countNumbers(member), 0);
      }
      return 0;
    };
    const policyRows = historicalRows.filter((row) => policyKeys.has(row.rowKey));
    expect(policyRows.reduce(
      (sum, row) => sum + countNumbers(JSON.parse(row.valueJsonText)),
      0
    )).toBe(248);

    const publicationPolicyRows = [
      ...AUTH_POLICY_REGISTER_ROWS,
      MFA_POLICY_REGISTER_ROW,
      SESSION_POLICY_REGISTER_ROW,
      RECOVERY_POLICY_REGISTER_ROW,
      PRODUCT_ROLE_POLICY_REGISTER_ROW
    ];
    const inspectAst = (value: unknown): Readonly<{ decimals: number; numbers: number }> => {
      if (typeof value === "number") return { decimals: 0, numbers: 1 };
      if (Array.isArray(value)) return value.reduce(
        (total, member) => {
          const found = inspectAst(member);
          return { decimals: total.decimals + found.decimals, numbers: total.numbers + found.numbers };
        },
        { decimals: 0, numbers: 0 }
      );
      if (value !== null && typeof value === "object") {
        if ((value as { kind?: unknown }).kind === "DECIMAL") return { decimals: 1, numbers: 0 };
        return Object.values(value).reduce(
          (total, member) => {
            const found = inspectAst(member);
            return { decimals: total.decimals + found.decimals, numbers: total.numbers + found.numbers };
          },
          { decimals: 0, numbers: 0 }
        );
      }
      return { decimals: 0, numbers: 0 };
    };
    const policyAstCensus = inspectAst(publicationPolicyRows.map((row) => row.valueAst));
    expect(policyAstCensus).toEqual({ decimals: 248, numbers: 0 });

    const readerObject = JSON.parse(policyRows[0]!.valueJsonText) as Record<string, unknown>;
    expect(() => canonicalRegisterJson(readerObject as never))
      .toThrowError("CANONICAL_REGISTER_JSON_AST_INVALID");
  });

  /**
   * The sealed development-v4 fixture hashes to the pinned v4 snapshot. This row
   * was split out at SYNC3 fix round 1 while dev's 6a05a0d0 had moved the pin to
   * 42b90bca… (the five-slot panel, published as version 9) and the fixture still
   * hashed to 120bdfea…; it was red on dev and listed known-red. The frozen bytes
   * and the P3-02 runbook both say 120bdfea…, so the pin was restored to it on
   * 2026-09-28 and the row is green and unlisted.
   */
  it("the sealed development-v4 fixture hashes to the pinned v4 snapshot constant", async () => {
    expect(computeRegisterSnapshotSha256(await readLegacyDevelopmentV4Rows()))
      .toBe(DETERMINISTIC_DEVELOPMENT_V4_SNAPSHOT_SHA256);
  });

  it("recognizes hostile static SQL concatenation, interpolation, and tagged builders", () => {
    const source = [
      "const a = 'INSERT INTO register.' + 'register_row VALUES (5,1,2,3)';",
      "const b = `SELECT * FROM register.${'register_version'} ORDER BY register_version DESC LIMIT 1`;",
      "const c = sql`SELECT nextval(${'register.register_version_id_seq'})`;"
    ].join("\n");
    const found = collectStaticSql("hostile.ts", source).map(({ text }) => text);
    expect(found).toEqual(expect.arrayContaining([
      "INSERT INTO register.register_row VALUES (5,1,2,3)",
      "SELECT * FROM register.register_version ORDER BY register_version DESC LIMIT 1"
    ]));
    expect(found.some((text) => text.includes("register.register_version_id_seq"))).toBe(true);
  });

  it("classifies every register relation access and bans open writers, latest selection, and unsafe version coercion", async () => {
    const census = await repositoryCensus();
    expect(census.files).toContain("tests/support/registerFixtures.ts");
    const deniedRegisterWrites = census.sql.filter(isExpectedDeniedRegisterWrite);
    expect(deniedRegisterWrites.map(({ file }) => file).sort())
      .toEqual([...DENIED_REGISTER_WRITE_CALLERS.keys()].sort());
    for (const [file, caller] of DENIED_REGISTER_WRITE_CALLERS) {
      const source = census.sources.get(file) ?? "";
      const marker = source.indexOf("'operator-direct-dml'");
      const proofStart = source.lastIndexOf("await expect(", marker);
      const proofEnd = source.indexOf(";", marker);
      const proof = source.slice(proofStart, proofEnd + 1);
      expect(marker, `missing denied register DML marker: ${file}`).toBeGreaterThanOrEqual(0);
      expect(proofStart, `denied register DML is not awaited: ${file}`).toBeGreaterThanOrEqual(0);
      expect(proof, `wrong denied register DML caller: ${file}`).toContain(`${caller}.query`);
      expect(proof, `denied register DML lacks SQLSTATE 42501 binding: ${file}`)
        .toMatch(/[.]rejects[.]toMatchObject\(\{\s*code:\s*"42501"\s*\}\)/u);
    }
    const directWrites = census.sql.filter(({ file, text }) =>
      /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+register[.](?:register_row|register_version)\b/iu.test(text)
      && !isExpectedDeniedRegisterWrite({ file, text })
      && !CLOSED_WRITE_SURFACES.has(file)
      && !/^migrations\/(?:00(?:0[0-9]|[1-4][0-9]|5[0-4]))/u.test(file)
    ).map(({ file }) => file);
    expect([...new Set(directWrites)]).toEqual([]);

    const relationAccesses = census.sql.flatMap(({ file, text }) => {
      const kinds = [] as Array<"READ" | "WRITE">;
      if (/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+register[.](?:register_row|register_version)\b/iu.test(text)) {
        kinds.push("WRITE");
      }
      if (/\b(?:FROM|JOIN)\s+register[.](?:register_row|register_version)\b/iu.test(text)) {
        kinds.push("READ");
      }
      return kinds.map((kind) => ({ file, text, kind }));
    });
    const unclassified = relationAccesses.filter(({ file, text, kind }) => {
      if (/^migrations\//u.test(file)) return false;
      if (kind === "WRITE") {
        return !CLOSED_WRITE_SURFACES.has(file) && !isExpectedDeniedRegisterWrite({ file, text });
      }
      if (/^(?:tests|acceptance)\//u.test(file)) return false;
      return !/\b(?:[a-z_]+[.])?register_version\s*=\s*\$[0-9]+/iu.test(text)
        && !/\bregister_version\s*=\s*[1-4]\b/iu.test(text);
    }).map(({ file, kind }) => `${kind}:${file}`);
    expect([...new Set(unclassified)]).toEqual([]);

    const candidateSources=census.sql.filter(({file})=>![migrationPath,"tests/architecture/register-support-publication.test.ts","tests/integration/register-support-publication.test.ts"].includes(file));
    const sites=candidateSources.flatMap(({file,text})=>latestRegisterSites(file,text));
    // This is an adjudicated immutable-history category, not permission for a live latest reader.
    // A disposable actual catalog proves both definitions unreachable by ordinary callers.
    const db=await migratedCatalog();
    {
      const state=async()=> (await db.pool.query(`SELECT r.rolcanlogin AS "ownerLogin",(SELECT count(*)::int FROM pg_auth_members WHERE roleid=r.oid) AS "ownerMemberships",EXISTS(SELECT 1 FROM pg_roles caller CROSS JOIN pg_proc f WHERE NOT caller.rolsuper AND caller.oid<>r.oid AND caller.rolname<>'debateai_mfa_recovery_owner' AND f.oid=ANY($1::regprocedure[]) AND has_function_privilege(caller.oid,f.oid,'EXECUTE')) AS "ordinaryCallable" FROM pg_roles r WHERE r.rolname='debateai_password_recovery_owner'`,[HISTORICAL_READER_SITES.map(x=>x.signature)])).rows[0];
      const evidence=await state(),historical=await readFile(HISTORICAL_READER_FILE,'utf8');
      expect(evidence).toEqual({ownerLogin:false,ownerMemberships:0,ordinaryCallable:false});
      expect((await db.pool.query("SELECT has_function_privilege('debateai_mfa_recovery_owner','identity.password_recovery_rules(bigint)','EXECUTE') policy,has_function_privilege('debateai_mfa_recovery_owner','identity.password_recovery_start(bytea,uuid,uuid[],jsonb,text,text,jsonb,jsonb,bigint)','EXECUTE') mutator")).rows[0]).toEqual({policy:true,mutator:false});
      const retired=sites.filter(site=>readerClassification(site,census.sources.get(site.file)??'',evidence)==='RETIRED_HISTORICAL_READER');
      expect(retired).toEqual(HISTORICAL_READER_SITES.map(site=>({file:HISTORICAL_READER_FILE,...site})));
      expect(sites.filter(site=>!retired.includes(site))).toEqual([]);
      for(const site of retired)expect(readerClassification(site,historical+'\n',evidence)).toBe('LIVE_OR_UNVERIFIED_LATEST_READER');
      for(const qualifier of ['', 'r.']) {
        const planted=latestRegisterSites('packages/db/src/unapproved.ts',`SELECT * FROM register.register_version r ORDER BY ${qualifier}register_version DESC LIMIT 1`);
        expect(planted).toHaveLength(1);expect(readerClassification(planted[0]!,historical,evidence)).toBe('LIVE_OR_UNVERIFIED_LATEST_READER');
      }
      await db.pool.query('CREATE ROLE task13_reader_live NOLOGIN; GRANT USAGE ON SCHEMA identity TO task13_reader_live; GRANT EXECUTE ON FUNCTION identity.password_recovery_rules(bigint) TO task13_reader_live');
      expect((await state()).ordinaryCallable).toBe(true);
      const caller=await db.pool.connect();try{await caller.query('BEGIN');await caller.query('SET LOCAL ROLE task13_reader_live');await expect(caller.query('SELECT identity.password_recovery_rules(1)')).rejects.toThrow('RECOVERY_POLICY_UNRESOLVED');}finally{await caller.query('ROLLBACK');caller.release();}
      for(const site of retired)expect(readerClassification(site,historical,await state())).toBe('LIVE_OR_UNVERIFIED_LATEST_READER');
      await db.pool.query('REVOKE ALL ON FUNCTION identity.password_recovery_rules(bigint) FROM task13_reader_live');
      expect(await state()).toEqual(evidence);
    }

    const sequenceUsers = census.sql.filter(({ file, text }) =>
      /register_version_id_seq|nextval\s*\(/iu.test(text)
      && file !== migrationPath
      && file !== "tests/architecture/register-support-publication.test.ts"
      && file !== "tests/integration/register-support-publication.test.ts"
      && !/^migrations\/(?:00(?:0[0-9]|[1-4][0-9]|5[0-4]))/u.test(file)
    ).map(({ file }) => file);
    expect([...new Set(sequenceUsers)]).toEqual([]);

    const futureLiteralVersions = census.sql.flatMap(({ file, text }) => {
      if (/^migrations\//u.test(file)
        || file === "tests/architecture/register-support-publication.test.ts"
        || file === "tests/integration/register-support-publication.test.ts") return [];
      return [...text.matchAll(/\bregister_version\s*=\s*([0-9]+)\b/giu)]
        .filter((match) => Number(match[1]) > 4)
        .map(() => file);
    });
    expect([...new Set(futureLiteralVersions)]).toEqual([]);

    const unsafeConversions = [...census.sources].flatMap(([file, source]) => {
      if (file === "packages/register/src/register-publication.ts") return [];
      return /(?:\bNumber|\bparseInt|\bparseFloat)\s*\([^)]*(?:register_version|registerVersion)/u.test(source)
        ? [file] : [];
    });
    expect([...new Set(unsafeConversions)]).toEqual([]);

    const fixedFutureEnvironment = [...census.sources].flatMap(([file, source]) =>
      /^(?:apps|packages|acceptance)\//u.test(file)
        && /\b(?:REGISTER_VERSION|registerVersion)\s*[:=]\s*(?:["']5["']|5\b)/u.test(source)
        ? [file] : []
    );
    expect([...new Set(fixedFutureEnvironment)]).toEqual([]);

    const markerCapableGenericCalls = [...census.sources].flatMap(([file, source]) =>
      /^(?:apps|packages|acceptance)\//u.test(file)
        && file !== "packages/register/src/register-publication.ts"
        && /publishGeneral/u.test(source)
        && /supportActivation/u.test(source)
        ? [file] : []
    );
    expect([...new Set(markerCapableGenericCalls)]).toEqual([]);
  }, wholeChainLimit());

  it("pins the activation pointer's readers: 0124's sites, the three TypeScript readers (the runner's since 0169), and the catalog", async () => {
    // Side-by-side spec §13, plan D8, task S16 (rulings R1, R2, R15). The census is git's, as above, plus deploy/.
    const listed = await execFileAsync("git", [
      "ls-files", "--cached", "--others", "--exclude-standard", "--", ...ACTIVATION_POINTER_CENSUS_ROOTS
    ]);
    const files = listed.stdout.split("\n").filter((file) => /[.](?:[cm]?[jt]s|sql)$/u.test(file));
    const sources = new Map(await Promise.all(files.map(async (file) => [file, await readFile(file, "utf8")] as const)));
    expect(sources.has(ACTIVATION_POINTER_FILE)).toBe(true);

    // Every file naming the pointer, by class: exactly the allow-list's non-test files, and nothing unclassified.
    const named = [...sources].filter(([file, source]) => namesPointer(file, source))
      .map(([file, source]) => ({ file, kind: pointerFileClassification(file, source) }));
    expect(named.filter(({ kind }) => kind === "LIVE_OR_UNVERIFIED_POINTER_READER")).toEqual([]);
    expect(named.filter(({ kind }) => kind !== "TEST_FILE").sort((left, right) => left.file.localeCompare(right.file))).toEqual([
      { file: ACTIVATION_POINTER_API_FILE, kind: "API_POINTER_READER" },
      { file: ACTIVATION_POINTER_RUNNER_FILE, kind: "RUNNER_POINTER_READER" },
      { file: ACTIVATION_POINTER_FILE, kind: "ACTIVATION_POINTER_MIGRATION" },
      { file: ACTIVATION_POINTER_GRANT_FILE, kind: "RUNNER_GRANT_MIGRATION" },
      { file: ACTIVATION_POINTER_FORWARD_FILE, kind: "MIGRATION_MACHINERY" },
      { file: ACTIVATION_POINTER_GRANT_FORWARD_FILE, kind: "MIGRATION_MACHINERY" },
      { file: ACTIVATION_POINTER_SCHEMA_FILE, kind: "MIGRATION_MACHINERY" },
      { file: ACTIVATION_POINTER_OPERATOR_FILE, kind: "OPERATOR_POINTER_READER" }
    ]);
    expect(named.filter(({ kind }) => kind === "TEST_FILE").every(({ file }) => file.startsWith("tests/"))).toBe(true);

    // The negative scan the spec names: the runner names the pointer only in its one reader (Task 57o-fix, 0169) and imports
    // no reader of it; no other file under packages/ names it (R2/R15: only the Drizzle table and 0124's and 0169's evidence);
    // the release tooling under deploy/ (settings-version.mjs, release-switch.mjs, release-check.mjs) calls the operator CLI
    // and names neither.
    const runnerNaming = [...sources].filter(([file, source]) => file.startsWith("apps/runner/") && namesPointer(file, source));
    expect(runnerNaming.map(([file]) => file)).toEqual([ACTIVATION_POINTER_RUNNER_FILE]);
    const packagesNaming = [...sources].filter(([file, source]) => file.startsWith("packages/") && namesPointer(file, source))
      .map(([file]) => file).sort();
    expect(packagesNaming).toEqual([ACTIVATION_POINTER_FORWARD_FILE, ACTIVATION_POINTER_GRANT_FORWARD_FILE, ACTIVATION_POINTER_SCHEMA_FILE]);
    expect(sources.get("packages/db/src/release-state.ts")).toContain("SETTINGS_ACTIVATION_CONFLICT");
    const deployNaming = [...sources].filter(([file, source]) => file.startsWith("deploy/") && namesPointer(file, source));
    expect(deployNaming.map(([file]) => file)).toEqual([]);
    for (const file of ["settings-version.mjs", "release-switch.mjs", "release-check.mjs"]) {
      expect(sources.has(`deploy/preview-lifecycle/v1/${file}`), file).toBe(true);
    }
    const runnerImports = [...sources].filter(([file, source]) =>
      file.startsWith("apps/runner/") && /[.][cm]?[jt]s$/u.test(file) && importsPointerReader(file, source));
    expect(runnerImports.map(([file]) => file)).toEqual([]);
    // ... and not through anything it imports: the runner's whole import closure (apps/api modules and workspace
    // packages included) never reaches the API reader or the operator.
    const packageEntries = await workspacePackageEntries();
    expect(packageEntries.get("@debateai/db")).toBe("packages/db/src/index.ts");
    const runnerEntries = [...sources.keys()].filter((file) => file.startsWith("apps/runner/") && /[.][cm]?[jt]sx?$/u.test(file));
    expect(pointerReaderImportChains(runnerEntries, sources, packageEntries)).toEqual([]);
    expect(importedModules("apps/runner/src/unapproved.ts", 'import { x } from "../../api/src/active-settings-version.js";'))
      .toEqual(["apps/api/src/active-settings-version"]);

    // 0124's sites, as written (R1): the ONE FROM of the table inside the reader, and the three functions that call it.
    const pointerSql = sources.get(ACTIVATION_POINTER_FILE)!;
    const sqlSites = [...sources].filter(([file]) => file.endsWith(".sql"))
      .flatMap(([file, source]) => activationPointerSites(file, source));
    expect([...pointerSql.matchAll(/\bFROM\s+register[.]settings_activation\b/gu)]).toHaveLength(1);
    expect(sqlSites).toEqual(ACTIVATION_POINTER_SITES.map((site) => ({ file: ACTIVATION_POINTER_FILE, ...site })));

    const db = await migratedCatalog();
    {
      const state = async (): Promise<PointerEvidence> => (await db.pool.query(`SELECT
          pg_get_userbyid(f.proowner) AS "readerOwner", r.rolcanlogin AS "ownerLogin",
          (SELECT count(*)::int FROM pg_auth_members m WHERE m.roleid = r.oid) AS "ownerMemberships",
          has_function_privilege('debateai_runtime', f.oid, 'EXECUTE') AS "runtimeExecute",
          (SELECT coalesce(array_agg(caller.rolname::text ORDER BY caller.rolname), '{}') FROM pg_roles caller
            WHERE NOT caller.rolsuper AND caller.oid <> f.proowner
              AND has_function_privilege(caller.oid, f.oid, 'EXECUTE')) AS "executeHolders",
          has_table_privilege('debateai_runtime', t.oid, 'SELECT') AS "runtimeTableSelect",
          (SELECT coalesce(array_agg(caller.rolname::text ORDER BY caller.rolname), '{}') FROM pg_roles caller
            WHERE NOT caller.rolsuper AND caller.oid <> t.relowner
              AND has_table_privilege(caller.oid, t.oid, 'SELECT')) AS "tableSelectHolders"
        FROM pg_proc f JOIN pg_roles r ON r.rolname = 'debateai_release_owner'
          JOIN pg_class t ON t.oid = 'register.settings_activation'::regclass
        WHERE f.oid = 'register.read_active_settings_version()'::regprocedure`)).rows[0];
      const evidence = await state();
      expect(evidence).toEqual({
        readerOwner: "debateai_release_owner", ownerLogin: false, ownerMemberships: 0, runtimeExecute: true,
        executeHolders: [...ACTIVATION_POINTER_EXECUTE_HOLDERS],
        runtimeTableSelect: false, tableSelectHolders: [...ACTIVATION_POINTER_TABLE_SELECT_HOLDERS]
      });
      const pinned = sqlSites.filter((site) =>
        pointerSiteClassification(site, sources.get(site.file) ?? "", evidence) === "PINNED_ACTIVATION_POINTER_SITE");
      expect(pinned).toEqual(sqlSites);

      // Proof 1: one byte more in the migration and no site is classified (and the file itself is no longer allowed).
      for (const site of pinned) {
        expect(pointerSiteClassification(site, pointerSql + "\n", evidence)).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      }
      expect(pointerFileClassification(ACTIVATION_POINTER_FILE, pointerSql + "\n")).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      // Proof 2: a planted runner (or packages/) file naming the reader fails, and so does a runner importing a reader.
      const plantedSql = 'await pool.query("SELECT register.read_active_settings_version() AS version");';
      for (const file of ["apps/runner/src/unapproved.ts", "packages/db/src/unapproved.ts"]) {
        expect(pointerFileClassification(file, plantedSql)).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
        const site = activationPointerSites(file, plantedSql);
        expect(site).toHaveLength(1);
        expect(pointerSiteClassification(site[0]!, pointerSql, evidence)).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      }
      expect(pointerFileClassification("apps/runner/src/unapproved.ts", "const table = 'register.settings_activation';"))
        .toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      // Postgres folds unquoted names, so an upper-case read is the same read; an escaped or split name is decoded.
      for (const evasion of [
        'await pool.query("SELECT REGISTER.READ_ACTIVE_SETTINGS_VERSION() AS version");',
        'await pool.query("SELECT a.register_version FROM REGISTER.SETTINGS_ACTIVATION a");',
        'await pool.query("SELECT register.read\\u005factive_settings_version() AS version");',
        'await pool.query("SELECT register.read_active_" + "settings_version() AS version");',
        'await pool.query(`SELECT register.read_active_${""}settings_version() AS version`);',
        'await pool.query(("SELECT register.read_active_" + "settings_" + ("version() AS version")));'
      ]) {
        expect(namesPointer("apps/runner/src/unapproved.ts", evasion), evasion).toBe(true);
        expect(pointerFileClassification("apps/runner/src/unapproved.ts", evasion), evasion).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      }
      expect(activationPointerSites("apps/runner/src/unapproved.ts",
        'await pool.query("SELECT REGISTER.READ_ACTIVE_SETTINGS_VERSION() AS version");')).toHaveLength(1);
      expect(namesPointer("packages/db/src/release-state.ts", sources.get("packages/db/src/release-state.ts")!)).toBe(false);
      // A runner file importing a module that imports the reader (apps/api's release-state.ts does) fails by its chain.
      const plantedImporter = "apps/runner/src/unapproved.ts";
      const planted = new Map(sources).set(plantedImporter, 'import { x } from "../../api/src/release-state.js";');
      expect(pointerReaderImportChains([plantedImporter], planted, packageEntries)).toEqual([
        `${plantedImporter} -> apps/api/src/release-state.ts -> ${ACTIVATION_POINTER_API_FILE}`
      ]);
      planted.set(plantedImporter, 'export * from "../../../tools/settings-version/settings-operator.js";');
      expect(pointerReaderImportChains([plantedImporter], planted, packageEntries)).toEqual([
        `${plantedImporter} -> ${ACTIVATION_POINTER_OPERATOR_FILE}`
      ]);
      for (const specifier of ["../../api/src/active-settings-version.js", "../../../tools/settings-version/settings-operator.js"]) {
        expect(importsPointerReader("apps/runner/src/unapproved.ts", `import * as reader from "${specifier}";`), specifier).toBe(true);
        expect(importsPointerReader("apps/runner/src/unapproved.ts", `const reader = await import("${specifier}");`), specifier).toBe(true);
      }
      // The allowed modules stay allowed only in their exact form: a second SQL text in the API reader, a second read
      // in the operator, or a table read in the machinery files fails.
      const apiSource = sources.get(ACTIVATION_POINTER_API_FILE)!;
      expect(pointerFileClassification(ACTIVATION_POINTER_API_FILE, apiSource
        + '\nexport const again = "SELECT register.read_active_settings_version()";')).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      // Task 57o-fix: the runner's reader stays allowed only in its exact form too: a second SQL text, a table read, or the
      // constant reached from another function fails; so does 0169 with a read of the pointer or a second grant.
      const runnerSource = sources.get(ACTIVATION_POINTER_RUNNER_FILE)!;
      for (const planted of ['\nexport const again = "SELECT register.read_active_settings_version()";',
        '\nexport const table = "SELECT a.register_version FROM register.settings_activation AS a";',
        "\nexport function other() { return SWITCHED_ON_SETTINGS_SQL; }"]) {
        expect(pointerFileClassification(ACTIVATION_POINTER_RUNNER_FILE, runnerSource + planted), planted).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      }
      const grantSql = sources.get(ACTIVATION_POINTER_GRANT_FILE)!;
      for (const planted of ["\nSELECT register.read_active_settings_version();", "\nSELECT a.register_version FROM register.settings_activation AS a;",
        "\nGRANT EXECUTE ON FUNCTION register.read_active_settings_version() TO debateai_replay;"]) {
        expect(pointerFileClassification(ACTIVATION_POINTER_GRANT_FILE, grantSql + planted), planted).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      }
      const operatorSource = sources.get(ACTIVATION_POINTER_OPERATOR_FILE)!;
      expect(pointerFileClassification(ACTIVATION_POINTER_OPERATOR_FILE, operatorSource
        + '\nexport const again = "SELECT register.read_active_settings_version()";')).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      // Final fix wave F7 (ruling R78): a second table read, or the rollback's history read reached from another function.
      expect(pointerFileClassification(ACTIVATION_POINTER_OPERATOR_FILE, operatorSource
        + '\nexport const again = "SELECT a.register_version FROM register.settings_activation AS a";')).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      expect(pointerFileClassification(ACTIVATION_POINTER_OPERATOR_FILE, operatorSource
        + '\nexport function other() { return LAST_ACTIVE_ON_RELEASE_SQL; }')).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      for (const file of [ACTIVATION_POINTER_SCHEMA_FILE, ACTIVATION_POINTER_FORWARD_FILE]) {
        expect(pointerFileClassification(file, sources.get(file)!
          + '\nexport const read = "SELECT a.register_version FROM register.settings_activation AS a";'), file)
          .toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
      }
      expect(pointerFileClassification(ACTIVATION_POINTER_SCHEMA_FILE, sources.get(ACTIVATION_POINTER_SCHEMA_FILE)!
        + "\n// register.read_active_settings_version()")).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");

      // Proof 3: a temporary grant to another role breaks the evidence; revoked, the catalog is as before. Task 57o-fix: and the
      // runner's grant (0169) taken away breaks it too; given back, the catalog is as before.
      await db.pool.query("GRANT EXECUTE ON FUNCTION register.read_active_settings_version() TO debateai_replay");
      try {
        const granted = await state();
        expect(granted.executeHolders).toContain("debateai_replay");
        for (const site of pinned) {
          expect(pointerSiteClassification(site, pointerSql, granted)).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
        }
      } finally {
        await db.pool.query("REVOKE EXECUTE ON FUNCTION register.read_active_settings_version() FROM debateai_replay");
      }
      expect(await state()).toEqual(evidence);
      await db.pool.query("REVOKE EXECUTE ON FUNCTION register.read_active_settings_version() FROM debateai_runtime");
      try {
        const revoked = await state();
        expect(revoked.runtimeExecute).toBe(false);
        for (const site of pinned) {
          expect(pointerSiteClassification(site, pointerSql, revoked)).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
        }
      } finally {
        await db.pool.query("GRANT EXECUTE ON FUNCTION register.read_active_settings_version() TO debateai_runtime");
      }
      expect(await state()).toEqual(evidence);
      // Proof 3b, the table backstop: a temporary SELECT on the pointer table for the runner's role breaks it too.
      await db.pool.query("GRANT SELECT ON register.settings_activation TO debateai_runtime");
      try {
        const granted = await state();
        expect(granted.runtimeTableSelect).toBe(true);
        expect(granted.tableSelectHolders).toContain("debateai_runtime");
        for (const site of pinned) {
          expect(pointerSiteClassification(site, pointerSql, granted)).toBe("LIVE_OR_UNVERIFIED_POINTER_READER");
        }
      } finally {
        await db.pool.query("REVOKE SELECT ON register.settings_activation FROM debateai_runtime");
      }
      expect(await state()).toEqual(evidence);
    }
  }, wholeChainLimit());

  it("defines the allocated replay-safe schema and closed SQL capabilities", async () => {
    const source = await migrationSource();

    expect(source).toContain("register_version_id_seq");
    for (const column of [
      "base_register_version bigint",
      "publication_id uuid",
      "request_sha256 char(64)",
      "snapshot_sha256 char(64)",
      "publication_kind text",
      "recorded_at timestamptz"
    ]) expect(source).toContain(column);
    for (const object of [
      "register_row_register_version_fk",
      "register_version_base_register_version_fk",
      "register_version_publication_kind_check",
      "_assert_register_base_integrity",
      "allocate_register_version",
      "import_historical_register_version",
      "publish_register_version",
      "publish_support_configuration",
      "read_support_configuration_status"
    ]) expect(source).toContain(object);
    expect(source).toContain("debateai:register-publication:v3");
    expect(source).toContain("debateai:register-version:");
    expect(source).toContain("SECURITY DEFINER");
    expect(source).toContain("SET search_path = pg_catalog, register");
    expect(source).toContain("debateai_register_publication_owner");
    expect(source).toContain("debateai_support_config_operator");
    expect(source).toMatch(/NOINHERIT\s+NOLOGIN|NOLOGIN\s+NOINHERIT/iu);
    expect(source).toMatch(/REVOKE\s+INSERT[\s\S]+FROM\s+PUBLIC/iu);
    expect(source).toMatch(/REVOKE\s+INSERT[\s\S]+FROM\s+debateai_runtime/iu);
    expect(source).toMatch(/REVOKE\s+ALL[\s\S]+allocate_register_version[\s\S]+FROM\s+PUBLIC/iu);
  });

  it("forbids destructive, reverse-history, and credential-bearing migration SQL", async () => {
    const source = await migrationSource();
    const executable = source
      .replace(/--[^\n]*/gu, "")
      .replace(/\/\*[\s\S]*?\*\//gu, "")
      .replace(/NOLOGIN/giu, "")
      .replace(/SUPPORT_CONFIG_VERSION_ROLLBACK/giu, "");

    expect(executable).not.toMatch(/\b(?:DROP|DELETE|CASCADE|PASSWORD|LOGIN)\b/iu);
    expect(executable).not.toMatch(/\b(?:UPDATE|ALTER)\b[\s\S]{0,160}\bregister_version\b[\s\S]{0,160}\b(?:SET|RESTART)\b/iu);
  });

  it("discovers exactly the allocated migration and the exact SQL port signatures", async () => {
    expect((await readdir("migrations")).filter((name) => /^0055_register_support_publication[.]sql$/u.test(name)))
      .toEqual(["0055_register_support_publication.sql"]);
    const compact = (await migrationSource()).replace(/\s+/gu, " ");
    for (const signature of [
      /register[.]publish_register_version\s*\( p_publication_id uuid, p_request_sha256 char\(64\), p_base_register_version bigint, p_rows jsonb, p_source_ref text \)/u,
      /register[.]publish_support_configuration\s*\( p_publication_id uuid, p_request_sha256 char\(64\), p_expected_support_register_version bigint, p_base_register_version bigint, p_schema_version integer, p_patch jsonb, p_source_ref text \)/u,
      /register[.]read_support_configuration_status\s*\(\)/u
    ]) expect(compact).toMatch(signature);
    expect(compact).toContain("greatest( 4::bigint, coalesce(pg_catalog.max(register_version), 0::bigint) ) + 1");
    expect(compact).toContain("v_existing_next := v_last_value::numeric + CASE WHEN v_is_called THEN 1 ELSE 0 END");
    expect(compact).toContain("pg_catalog.setval( 'register.register_version_id_seq'::regclass, v_required_next, false )");
  });

  it("takes the global lock before every per-version lock and records time afterward", async () => {
    const source = await migrationSource();
    const block = (name: string): string => {
      const start = source.indexOf(`FUNCTION register.${name}`);
      const end = source.indexOf("$function$;", start);
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      return source.slice(start, end);
    };
    for (const functionName of [
      "_register_row_insert_guard", "_register_version_seal_guard",
      "_assert_register_base_integrity",
      "import_historical_register_version", "publish_register_version",
      "publish_support_configuration"
    ]) {
      const body = block(functionName);
      const globalLock = body.indexOf("debateai:register-publication:v3");
      const versionLock = body.indexOf("debateai:register-version:");
      expect(globalLock).toBeGreaterThan(-1);
      expect(versionLock).toBeGreaterThan(globalLock);
      if (functionName.startsWith("publish_")) {
        expect(body.indexOf("clock_timestamp()")).toBeGreaterThan(versionLock);
      }
    }
  });

  it("pins canonical framing, the exact catalogue, marker-last sealing, and drift mutants", async () => {
    const source = await migrationSource();
    expect(source).toContain("pg_catalog.int8send(");
    expect(source).toContain("pg_catalog.octet_length(pg_catalog.convert_to(p_value, 'UTF8'))::bigint");
    expect(source).toContain("ORDER BY pg_catalog.convert_to(row_value.row_key, 'UTF8')");
    expect(source).toContain("REGISTER_PUBLICATION_DEFINITION_DRIFT: functions");
    expect(source).toContain("REGISTER_PUBLICATION_DEFINITION_DRIFT: allocator sequence");
    expect(source).toContain("REGISTER_PUBLICATION_BASE_INVALID");
    expect(source).toContain("v_actual_changed_keys");
    expect(source).toContain("debateai_runtime','debateai_replay','debateai_support");
    expect(source).toContain("'SUPPORT_MARKER:' || v_version::text");
    expect(source.indexOf("VALUES (v_version,'supportActivation',v_marker,p_source_ref)"))
      .toBeLessThan(source.indexOf("'SEAL:SUPPORT_CONFIGURATION:' || v_version::text"));
    const catalogue = [
      "support_enabled", "support_model_ref", "support_relay_concurrency",
      "support_daily_call_cap", "support_limit_anon_msgs_10m",
      "support_limit_anon_msgs_24h", "support_limit_anon_sessions_1h",
      "support_limit_session_msgs", "support_limit_msg_chars",
      "support_limit_account_msgs_10m", "support_limit_account_msgs_24h",
      "support_queue_depth", "support_lock_after_injections",
      "support_ip_cooldown_minutes", "support_retention_policy",
      "support_retention_ratified_by"
    ];
    const keyBlock = source.slice(
      source.indexOf("FUNCTION register._support_keys"),
      source.indexOf("$function$;", source.indexOf("FUNCTION register._support_keys"))
    );
    for (const key of catalogue) expect(keyBlock).toContain(`'${key}'`);
    expect((keyBlock.match(/'support_[a-z0-9_]+'/gu) ?? [])).toHaveLength(16);
  });

  it("declares closed volatile security-definer surfaces and explicit grants", async () => {
    const source = await migrationSource();
    for (const name of [
      "_register_row_insert_guard", "_register_version_seal_guard",
      "_assert_register_base_integrity",
      "allocate_register_version", "import_historical_register_version",
      "publish_register_version", "publish_support_configuration",
      "read_support_configuration_status"
    ]) {
      const start = source.indexOf(`FUNCTION register.${name}`);
      const end = source.indexOf("$function$;", start);
      const declaration = source.slice(start, end);
      expect(declaration).toContain("VOLATILE");
      expect(declaration).toContain("SECURITY DEFINER");
      expect(declaration).toContain("SET search_path = pg_catalog, register");
    }
    expect(source).toMatch(/REVOKE ALL ON FUNCTION register[.]publish_support_configuration[\s\S]+FROM debateai_runtime,debateai_replay/iu);
    expect(source).toMatch(/GRANT EXECUTE ON FUNCTION register[.]publish_support_configuration[\s\S]+TO debateai_support_config_operator/iu);
    expect(source).toMatch(/REVOKE ALL ON FUNCTION register[.]publish_register_version[\s\S]+FROM debateai_replay,debateai_support_config_operator/iu);
  });
});
