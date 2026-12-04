/**
 * THE TRIAL OF THE TWO AI CHECKS: its first file, the one root's launcher (deploy/preview-lifecycle/v1/check-trial.mjs) runs.
 *
 * It imports nothing before it says it runs, so the launcher can tell how far a trial that ended without its own last line
 * got: no stage line at all (node or the release's TypeScript loader did not load), LOADED (the trial's code could not be
 * loaded from the release), IMPORTED (it failed while setting up, before any call), RUNNING (printed by the trial right
 * before its first call: it failed while calling). The launcher reads these lines and never passes them on.
 */
process.stdout.write("CHECK_TRIAL_STAGE LOADED\n");
const { runFromProcess } = await import("./cli.js");
process.stdout.write("CHECK_TRIAL_STAGE IMPORTED\n");
process.exitCode = await runFromProcess(process.argv.slice(2));
