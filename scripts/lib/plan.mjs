import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { commonDir } from './git.mjs';

// When the AI note is written without anyone asking:
//   "once"        the first run once the pull request is ready for review (the default)
//   "every-push"  again on every push that changes the code
//   "off"         only when a team member asks
export const AUTO_MODES = ['once', 'every-push', 'off'];

export function aiAuto(cfg) {
  const v = cfg?.ai?.auto;
  return AUTO_MODES.includes(v) ? v : 'once';
}

export const planPath = (root) => join(commonDir(root), 'proof-pr', 'ai-plan.json');

/** How a team member asks for a (new) AI note, in the words of each site. */
export function askText(kind, env = process.env) {
  if (kind === 'github' && env.PROOF_PR_ACTION === 'true') return 'open Checks on this pull request and click Re-run all jobs on proof-pr';
  if (kind === 'github') return 'comment `/proof-pr` on this pull request';
  if (kind === 'gitlab') {
    const where = env.CI_PIPELINE_URL ? `[this merge request's pipeline](${env.CI_PIPELINE_URL})` : "this merge request's pipeline";
    return `click Run on the \`proof-pr-note\` job in ${where}`;
  }
  if (kind === 'azure') return 'open Checks on this pull request and click Queue next to `proof-pr-note`';
  if (kind === 'gitea') return 'comment `/proof-pr` on this pull request';
  if (kind === 'bitbucket') {
    const pr = /^\d+$/.test(env.BITBUCKET_PR_ID ?? '') ? env.BITBUCKET_PR_ID : "this pull request's number";
    return `open Pipelines, click Run pipeline, pick this branch and \`custom: proof-pr-note\`, and enter ${pr} as PR_ID`;
  }
  return 'run `proof-pr note`, then `proof-pr post --yes`';
}

/**
 * Should this pipeline run write the AI note? Decided by the checks step, which can read the pull request
 * but has no AI key. The AI step only reads the answer, so it never needs a login to the site.
 *   note: "auto" (decide by the setting), "request" (a team member asked), "skip" (checks only)
 *   keySet: true / false when the pipeline says whether a key exists, undefined when it does not say
 */
export function decidePlan({ mode = 'once', note = 'auto', keySet, readable = true, draft = false, hasNote = false, noteStamp, headSha }) {
  if (keySet === false) return { write: false, why: 'there is no AI key (PROOF_PR_AI_KEY)' };
  if (note === 'skip') return { write: false, why: 'only the checks were asked for' };
  if (note === 'request') return { write: true, why: 'a team member asked for it' };
  if (!readable) return { write: false, why: 'the pull request could not be read' };
  if (mode === 'off') return { write: false, why: 'automatic AI notes are off ("ai": { "auto": "off" })' };
  if (draft) return { write: false, why: 'the pull request is a draft' };
  if (!hasNote) return { write: true, why: 'the pull request has no AI note yet' };
  if (mode === 'every-push' && noteStamp !== headSha) return { write: true, why: 'the code changed since the last AI note' };
  return {
    write: false,
    why: mode === 'every-push' ? 'the AI note is already for this commit' : 'the pull request already has an AI note (ask for a new one when you want it)',
  };
}

// When the AI step fails in a pipeline it has no login to say so on the pull request; it leaves the reason here,
// and the posting step after it puts that in the comment (instead of "a note is being written").
const failurePath = (root) => join(commonDir(root), 'proof-pr', 'note-failed.json');

export function saveNoteFailure(root, { commit, reason }) {
  const file = failurePath(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ commit, reason }, null, 2)}\n`);
}

export function readNoteFailure(root) {
  try {
    return JSON.parse(readFileSync(failurePath(root), 'utf8'));
  } catch {
    return null;
  }
}

export function clearNoteFailure(root) {
  rmSync(failurePath(root), { force: true });
}

export function savePlan(root, plan) {
  const file = planPath(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`);
}

export function readPlan(root) {
  try {
    return JSON.parse(readFileSync(planPath(root), 'utf8'));
  } catch {
    return null;
  }
}
