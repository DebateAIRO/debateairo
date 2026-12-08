import { exactKeys, refuse } from './custody.mjs';
import { RELEASE_LABEL, labelOfSourceRoot } from './launch-plan.mjs';
/**
 * The database-ahead file (side-by-side spec 2026-10-21 §5, "database ahead"; plan D, task D5). During an upload the
 * newer release moves the shared database forward by n1-expand steps while the older release keeps running; the older
 * release's native verify (verify-native.ts) accepts that database only against this root-owned file, which root pins
 * on the older release with `prestart.mjs accept-ahead` (the lock records its sha256) and the proof names.
 *
 * Plain words: "the newer release <newerLabel>, built from <newerSourceManifest>, adds exactly these database steps
 * after the older release <olderLabel>, and this is its own list of every step it has (newerChain)".
 *
 *   schema               preview-database-ahead-v1
 *   olderLabel           the release that reads the file (its native-plan-<label>.json, its database-ahead-<label>.json)
 *   olderSourceRevision  that release's source revision (its native plan's)
 *   newerLabel           the release that moves the database (never the older one)
 *   newerSourceRevision  its source revision
 *   newerSourceManifest  {path, sha256} of its candidate API source manifest (root-owned 0644, read through readPublicArtifact)
 *   steps                [{name, sha256}], 1..64, ascending: the migrations the newer manifest adds to the older one
 *                        (preview-lifecycle/v1/migration-steps.mjs addedMigrations), each with both n1 header lines
 *   newerChain           the newer release's whole forward chain as its describeForwardSteps() prints it
 *                        (packages/db/src/migration-ahead.ts ForwardStepDeclaration), 1..4096 entries, ascending; its
 *                        last steps are exactly `steps` (same names, sourceSha256 = the step's sha256, n1Expand and
 *                        keepsVerifier). verify-native.ts hands it to plan A's verifyDatabaseAhead as `newerChain`.
 *
 * release-artifacts.mjs `database-ahead` writes it; native-operator.mjs reads it; prestart.mjs accept-ahead checks it
 * before pinning (both hold it to the newer manifest with newerManifestMatches). Every refusal is
 * PREVIEW_DATABASE_AHEAD_REFUSED (the operator line stays opaque).
 */
export const DATABASE_AHEAD_SCHEMA='preview-database-ahead-v1';
/** The folder root keeps every per-release file in (native-plan-<label>.json, database-ahead-<label>.json). */
export const DATABASE_AHEAD_ROOT='/etc/debateai-v3-preview/auth-dev-v1';
/**
 * The most steps one upload may add while the older release keeps serving: each is applied beside it, and its native
 * proof names them all (native-attestation.mjs `extraSteps`, 1..64). An upload with more takes the drained path.
 */
export const DATABASE_AHEAD_MAX_STEPS=64;
/**
 * The longest newer chain the file may carry. The chain starts at 0111 and grows by one entry per migration, for good
 * (no step ever leaves it), so the bound is set for years of steps, not for one upload.
 */
export const DATABASE_AHEAD_MAX_CHAIN=4096;
/**
 * The most one entry of `steps` or `newerChain` may take in the compact file: a chain entry is its name plus at most 328
 * bytes (three 64-digit hashes, three booleans, the keys, marks and the comma); the longest name so far has 47
 * characters, so no entry takes more than 375 bytes. 512 leaves room for a name of 184 characters.
 */
export const DATABASE_AHEAD_ENTRY_BYTES=512;
/**
 * The chain's bytes: 4,096 entries x 512 bytes = 2,097,152, the bound on what the chain child prints
 * (release-artifacts.mjs describeForwardSteps). The file's bound, for its writer and both readers, adds 65,536 bytes for
 * the 64 steps (64 x 512 = 32,768) and the other members (well under 1 KiB): 2,162,688 bytes in all.
 */
export const DATABASE_AHEAD_MAX_CHAIN_BYTES=DATABASE_AHEAD_MAX_CHAIN*DATABASE_AHEAD_ENTRY_BYTES;
export const DATABASE_AHEAD_MAX_BYTES=DATABASE_AHEAD_MAX_CHAIN_BYTES+65536;
const CODE='PREVIEW_DATABASE_AHEAD_REFUSED';
const KEYS=['schema','olderLabel','olderSourceRevision','newerLabel','newerSourceRevision','newerSourceManifest','steps','newerChain'];
const CHAIN_KEYS=['name','manifestSha256','sourceSha256','verifierSha256','n1Expand','keepsVerifier','outsideTransaction'];
/** A forward step's file name (packages/db/src/migration-forward-chain.ts FORWARD_STEP_NAME). */
const STEP=/^\d{4}_[a-z0-9_]+\.sql$/;
const HASH=/^[a-f0-9]{64}$/;
const GIT=/^[a-f0-9]{40}$/;
const label=value=>typeof value==='string'&&RELEASE_LABEL.test(value);
const ascending=names=>names.every((name,index)=>index===0||names[index-1]<name);
const absoluteJson=path=>typeof path==='string'&&path.startsWith('/')&&path.endsWith('.json')&&!path.split('/').some(part=>part==='.'||part==='..')&&!/[\0-\x1f\x7f]|\/\//.test(path);

/** The release's own database-ahead file: `database-ahead-<label>.json` in DATABASE_AHEAD_ROOT. */
export function databaseAheadPathForLabel(release) {
 if(!label(release))refuse(CODE);
 return `${DATABASE_AHEAD_ROOT}/database-ahead-${release}.json`;
}

/** The whole file, strictly: exact keys at every level and every rule above. Returns the value unchanged. */
export function validateDatabaseAheadFile(value) {
 exactKeys(value,KEYS,CODE);
 if(value.schema!==DATABASE_AHEAD_SCHEMA||!label(value.olderLabel)||!label(value.newerLabel)||value.olderLabel===value.newerLabel
  ||!GIT.test(value.olderSourceRevision??'')||!GIT.test(value.newerSourceRevision??''))refuse(CODE);
 exactKeys(value.newerSourceManifest,['path','sha256'],CODE);
 if(!absoluteJson(value.newerSourceManifest.path)||!HASH.test(value.newerSourceManifest.sha256??''))refuse(CODE);
 const {steps,newerChain}=value;
 if(!Array.isArray(steps)||steps.length<1||steps.length>DATABASE_AHEAD_MAX_STEPS)refuse(CODE);
 for(const step of steps){exactKeys(step,['name','sha256'],CODE);if(!STEP.test(step.name??'')||!HASH.test(step.sha256??''))refuse(CODE);}
 if(!Array.isArray(newerChain)||newerChain.length<steps.length||newerChain.length>DATABASE_AHEAD_MAX_CHAIN)refuse(CODE);
 for(const entry of newerChain){
  exactKeys(entry,CHAIN_KEYS,CODE);
  if(!STEP.test(entry.name??'')||![entry.manifestSha256,entry.sourceSha256,entry.verifierSha256].every(digest=>HASH.test(digest??''))
   ||![entry.n1Expand,entry.keepsVerifier,entry.outsideTransaction].every(flag=>typeof flag==='boolean'))refuse(CODE);
 }
 if(!ascending(steps.map(step=>step.name))||!ascending(newerChain.map(entry=>entry.name)))refuse(CODE);
 // The added steps are the newer chain's last ones, declared expand and keeps-verifier, with the manifest's bytes.
 const tail=newerChain.slice(newerChain.length-steps.length);
 if(steps.some((step,index)=>tail[index].name!==step.name||tail[index].sourceSha256!==step.sha256||tail[index].n1Expand!==true||tail[index].keepsVerifier!==true))refuse(CODE);
 return value;
}

/**
 * The newer release's candidate API source manifest (as readPublicArtifact returned it from the file's
 * newerSourceManifest path and sha256) is the one the file speaks for: root-owned, an API manifest of newerLabel at
 * newerSourceRevision, listing every step at `dialectical-engine/migrations/<name>` with the step's own sha256.
 * The native operator's restart verify and prestart's accept-ahead both use this one rule (side-by-side spec §5;
 * D15 review: accept-ahead runs before the newer release is pinned, so the manifest is what names it).
 */
export function newerManifestMatches(ahead,manifest) {
 let newerLabel;
 try{newerLabel=labelOfSourceRoot(manifest?.sourceRoot,'api');}catch{return false;}
 if(manifest.uid!==0||manifest.role!=='api'||newerLabel!==ahead.newerLabel||manifest.sourceRevision!==ahead.newerSourceRevision||!Array.isArray(manifest.files))return false;
 const listed=new Map(manifest.files.map(entry=>[entry?.path,entry?.sha256]));
 return ahead.steps.every(step=>listed.get(`dialectical-engine/migrations/${step.name}`)===step.sha256);
}
