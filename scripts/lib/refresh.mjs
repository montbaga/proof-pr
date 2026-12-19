import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { repoRoot, git, short, changeSet, resolveBase, currentBranch } from './git.mjs';
import { loadConfig, CONFIG_FILE } from './config.mjs';
import { gatherInfo } from './info.mjs';
import { prove } from './prove.mjs';
import { shots, SHOT_LINK } from './shots.mjs';
import { extractNames, verifyNames, checkNote } from './check.mjs';
import { removeBlocks } from './blocks.mjs';
import { findSecrets } from './secrets.mjs';
import { MARKER } from './github.mjs';
import { detect, connect, upsert, ciDefaults, defaultNotePath } from './scm.mjs';
import { publishPictures } from './post.mjs';
import { aiAuto, askText, decidePlan, savePlan } from './plan.mjs';
import { shotPlan, apiPlan, sizePlan } from './suggest.mjs';
import { api as compareApi } from './api.mjs';
import { actionDefaults } from './setup.mjs';
import { size as compareSize } from './size.mjs';

// One comment per pull request, kept up to date by the pipeline:
//
//   <!-- proof-pr:auto -->
//   ## AI note
//   <!-- proof-pr:freshness -->  is the AI note right for the code as it is now?  <!-- /proof-pr:freshness -->
//   <!-- proof-pr:explanation commit=SHA -->  the AI's explanation, written once, kept  <!-- /proof-pr:explanation -->
//   ---
//   ## Checks for the latest push        proof, screenshots, risk: new on every push
export const AUTO_MARKER = '<!-- proof-pr:auto -->';
const STATUS_START = '<!-- proof-pr:freshness -->';
const STATUS_END = '<!-- /proof-pr:freshness -->';
const STATUS_RE = /<!-- proof-pr:freshness -->\n[\s\S]*?\n<!-- \/proof-pr:freshness -->/;
const EXPLAIN_RE = /<!-- proof-pr:explanation commit=([0-9a-f]{40}) -->\n([\s\S]*?)\n<!-- \/proof-pr:explanation -->/;
const STAMP_RE = /<!-- proof-pr:commit ([0-9a-f]{40}) -->/;
const CHECKS_HEADING = '## Checks for the latest push';
const MAX_COMMENT = 65000;

const exactly = (sha) => `The AI note was written for this exact commit (${short(sha)}).`;

/**
 * The AI note without the parts the checks already show (proof, screenshots, risk facts), with its headings one
 * level down, so it sits under "## AI note" in the one comment.
 */
export function explanationOf(note) {
  const text = removeBlocks(String(note).replace(/\r\n/g, '\n'))
    .replace(/^## (Proof|Screenshots|API answers|Download size)\n[\s\S]*?(?=^## |^<sub>|(?![\s\S]))/gm, '')
    .replace(/<!-- proof-pr(:commit [0-9a-f]+)? -->\n?/g, '');
  let fence = null;
  const lines = text.split('\n').map((l) => {
    const f = /^(`{3,}|~{3,})/.exec(l)?.[1];
    if (f && (!fence || (l.startsWith(fence) && !l.slice(fence.length).trim()))) fence = fence ? null : f;
    return !fence && /^#{1,5} /.test(l) ? `#${l}` : l;
  });
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Is the AI note still right for the code as it is now?
 * ask: how to ask for a new one on this site; coming: a new one is being written in this run.
 */
export function noteFreshness(root, ch, noteText, { ask = askText(), coming = false, stamp } = {}) {
  if (!noteText) return `There is no AI note yet. For one, ${ask}.`;
  stamp = stamp ?? STAMP_RE.exec(noteText)?.[1];
  if (stamp === ch.headSha) return exactly(stamp);
  const parts = [];
  if (!stamp) {
    parts.push('The AI note does not say which commit it was written for.');
  } else {
    const count = git(root, ['rev-list', '--count', `${stamp}..${ch.headSha}`], { allowFail: true });
    const n = count.code === 0 ? Number(count.out.trim()) : null;
    parts.push(`The AI note was written for ${short(stamp)}; ${n === null ? 'the code has changed since' : `${n} newer commit${n === 1 ? '' : 's'} since`}.`);
  }
  const missing = verifyNames(root, ch, extractNames(removeBlocks(noteText))).missing;
  if (missing.length) parts.push(`These names in it are no longer in the code: ${missing.map((m) => `\`${m}\``).join(', ')}.`);
  else parts.push('Every name in it still exists in the code.');
  parts.push(coming ? 'A new one is being written now and will replace it in a few minutes.' : `For a new one, ${ask}.`);
  return parts.join(' ');
}

/** What the comment says about the AI note, before this run's AI step (if any) has run. */
function noteStatus({ root, ch, existing, plan, keySet, mode, draft, ask, kind }) {
  const coming = plan.write && keySet === true;
  if (existing) return noteFreshness(root, ch, existing.text, { ask, coming, stamp: existing.stamp });
  if (coming) return 'There is no AI note yet. One is being written now and will appear here in a few minutes.';
  if (keySet === false) return 'There is no AI note: AI notes are off in this project (there is no PROOF_PR_AI_KEY).';
  if (draft && mode !== 'off') {
    // Only GitHub and Azure DevOps start a run when a draft is marked ready.
    const site = { gitlab: 'GitLab', gitea: 'Gitea', bitbucket: 'Bitbucket' }[kind];
    const later = site ? ` (${site} starts a run on the next push)` : '';
    return `There is no AI note yet, because this is a draft. It is written automatically on the first run after the pull request is marked ready for review${later}. For one now, ${ask}.`;
  }
  return `There is no AI note yet. For one, ${ask}.`;
}

const explanationBlock = ({ stamp, text }) => `<!-- proof-pr:explanation commit=${stamp} -->\n${text}\n<!-- /proof-pr:explanation -->`;

/** proof-pr's own comment on the pull request (the newest one, by this login when it is known). */
const ownComment = (comments, me) => comments.filter((c) => c.body?.startsWith(AUTO_MARKER) && (!me || c.author === me)).at(-1);

/**
 * For a pipeline: run the checks again and keep the one proof-pr comment up to date. Never runs the AI, and keeps
 * the AI note already in the comment. Decides whether this run's AI step writes a note (plan.mjs).
 * note: "auto" (by the "ai": { "auto" } setting), "request" (a team member asked) or "skip".
 */
export async function refresh({ cwd, pr, base, api, env = process.env, post = true, note: noteWanted = 'auto' } = {}) {
  const root = repoRoot(cwd);
  const loaded = loadConfig(root);
  // The GitHub Action needs no settings file: without one, it uses what setup-ci would have written.
  const cfg = env.PROOF_PR_ACTION === 'true' && !loaded.found ? { ...actionDefaults(root), ...loaded } : loaded;
  let event = null;
  if (env.GITHUB_EVENT_PATH) {
    try {
      event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    } catch {}
  }
  const ci = ciDefaults(env);
  const prNumber = Number(pr ?? event?.pull_request?.number ?? ci.pr) || null;
  const baseRef = base ?? (event?.pull_request?.base?.ref ? `origin/${event.pull_request.base.ref}` : ci.base);
  const ch = changeSet(root, resolveBase(root, baseRef));
  const info = gatherInfo(root, { base: baseRef });

  const sections = [];
  let verdict = null;
  if (cfg.test) {
    try {
      const p = prove(root, { test: cfg.test, base: baseRef, setup: cfg.setup, link: cfg.link ?? [], timeout: cfg.timeout });
      verdict = p.verdict;
      sections.push(['Proof', p.block]);
    } catch (e) {
      sections.push(['Proof', /^No test is linked/.test(e.message) ? e.message : `Could not run the proof: ${e.message}`]);
    }
  } else {
    const hint = info.tests?.whole ? ` for example \`"test": "${info.tests.whole}"\`` : '';
    sections.push(['Proof', `No test command is set. Add "test" to \`${CONFIG_FILE}\`${hint}.`]);
  }
  const shotsPlan = shotPlan(cfg.shots ?? [], root, ch, { link: cfg.link, setup: cfg.setup });
  for (const s of shotsPlan.list) {
    try {
      const r = await shots(root, { ...s, base: baseRef, setup: s.setup ?? cfg.setup, link: s.link ?? cfg.link ?? [] });
      const more = shotsPlan.more ? `\n\n${shotsPlan.more} more changed page${shotsPlan.more === 1 ? ' was' : 's were'} not photographed.` : '';
      sections.push(['Screenshots', `${r.block}${more}`]);
    } catch (e) {
      sections.push(['Screenshots', `Could not take screenshots: ${e.message}`]);
    }
  }
  if (shotsPlan.noPage) sections.push(['Screenshots', 'No web page changed in this pull request, so there are no screenshots.']);
  // Backend proof, when the project turned it on: the API's answers, and what a browser downloads.
  for (const [setting, title, plan, runIt] of [
    [cfg.api, 'API answers', apiPlan, (p) => compareApi(root, { ...p, base: baseRef, timeout: cfg.timeout })],
    [cfg.size, 'Download size', sizePlan, (p) => compareSize(root, { ...p, base: baseRef, timeout: cfg.timeout })],
  ]) {
    if (!setting) continue;
    const p = plan(setting, root, ch, { link: cfg.link, setup: cfg.setup });
    try {
      if (p.error) throw new Error(p.error);
      sections.push([title, (await runIt(p)).block]);
    } catch (e) {
      sections.push([title, `Could not compare: ${e.message}`]);
    }
  }
  sections.push(['Risk', info.riskBlock]);

  const checks = [
    CHECKS_HEADING,
    '',
    `Checked automatically for commit \`${short(ch.headSha)}\`. This part updates itself on every push.`,
    ...sections.flatMap(([t, b]) => ['', `### ${t}`, '', b]),
  ].join('\n');
  const compose = (status, explanation) =>
    ['## AI note', '', STATUS_START, status, STATUS_END, ...(explanation ? ['', explanationBlock(explanation)] : []), '', '---', '', checks].join('\n');

  const where = detect(root, env);
  const fromFork = Boolean(ci.fork || (event?.pull_request && event.pull_request.head?.repo?.full_name !== event.repository?.full_name));
  const result = { status: 'done', verdict, body: null, url: null, reason: null };
  const summary = (text) => {
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${text.replace(SHOT_LINK, '(picture not uploaded)')}\n`);
  };

  let client = null;
  if (post && prNumber && where && !fromFork) client = connect(root, { env, api }).client;

  // Read the pull request once: is it a draft, and does it have an AI note? Then decide about this run's AI step.
  const keySet = env.PROOF_PR_AI_KEY_SET === 'true' ? true : env.PROOF_PR_AI_KEY_SET === 'false' ? false : undefined;
  const mode = aiAuto(cfg);
  const ask = askText(where?.kind, env);
  const facts = { mode, note: noteWanted, keySet, readable: false, headSha: ch.headSha };
  let status = 'Not checked (no PR found, or no login to read its comments).';
  let explanation = null;
  let me = null;
  if (client) {
    try {
      const change = await client.findChange({ number: prNumber });
      me = await client.me();
      const comments = await client.comments(prNumber);
      const m = EXPLAIN_RE.exec(ownComment(comments, me)?.body ?? '');
      explanation = m ? { stamp: m[1], text: m[2] } : null;
      // A note someone posted from their own computer is its own comment; it counts too.
      const separate = comments.filter((c) => c.body?.startsWith(MARKER)).at(-1);
      const existing = explanation ?? (separate ? { text: separate.body, stamp: STAMP_RE.exec(separate.body)?.[1] } : null);
      Object.assign(facts, { readable: true, draft: Boolean(change?.draft), hasNote: Boolean(existing), noteStamp: existing?.stamp, existing });
    } catch (e) {
      status = `Could not read the comments (${e.message}).`;
    }
  }
  const plan = decidePlan(facts);
  savePlan(root, { ...plan, commit: ch.headSha });
  result.plan = plan;
  if (facts.readable) status = noteStatus({ root, ch, existing: facts.existing, plan, keySet, mode, draft: facts.draft, ask, kind: where?.kind });
  let body = compose(status, explanation);
  if (body.length > MAX_COMMENT && explanation) {
    body = compose(`${status} (The AI note is too long to show together with the checks this time.)`, null);
  }
  if (findSecrets(body).some((s) => s.level === 'error')) {
    summary('proof-pr: the comment was not posted because it contained something that looks like a secret.');
    return { ...result, status: 'blocked', reason: 'The comment contains something that looks like a secret.' };
  }
  result.body = body;

  if (!client) {
    summary(body);
    let reason = 'No PR number or login, so nothing was posted. The result is shown here instead.';
    if (fromFork) reason = 'This change comes from a fork, so the pipeline has no right to comment. The result is shown here instead.';
    return { ...result, status: 'summary-only', reason };
  }

  try {
    body = await publishPictures(client, { root, text: body, number: prNumber, marker: AUTO_MARKER, me });
  } catch (e) {
    body = body.replace(SHOT_LINK, '(picture not uploaded)');
    body += `\n\nScreenshots could not be uploaded (${e.message}).`;
  }
  try {
    const r = await upsert(client, prNumber, body, { marker: AUTO_MARKER, me: me ?? (await client.me()), commit: ch.headSha });
    summary(body);
    return { ...result, body, status: r.action, url: r.url };
  } catch (e) {
    summary(body);
    return {
      ...result,
      body,
      status: 'summary-only',
      postFailed: true,
      reason: `Could not post the comment (${e.message}). The result is shown here instead.`,
    };
  }
}

/**
 * For a pipeline: put a new AI note into the one proof-pr comment, above the checks, instead of a second comment.
 * The note passes the same checks as "post" first. Other comments are never changed or removed.
 * status: "merged", "blocked" (the note has errors), or "no-comment" (there is no checks comment to put it in).
 */
export async function postNoteIntoChecks({ cwd, file, pr, base, api, env = process.env } = {}) {
  const root = repoRoot(cwd);
  const ci = ciDefaults(env);
  base = base ?? ci.base;
  const notePath = file ?? defaultNotePath(root);
  const none = { errors: [], warnings: [], notes: [] };
  if (!existsSync(notePath)) return { status: 'blocked', check: none, reason: `There is no note at ${notePath}.` };
  const text = readFileSync(notePath, 'utf8');
  const check = checkNote(root, text, { base });
  if (check.errors.length) return { status: 'blocked', check, reason: 'The note has errors. Fix them first.' };

  const where = detect(root, env);
  const { client, reason } = connect(root, { env, api });
  if (!where || !client) return { status: 'blocked', check, reason: reason ?? 'There is nowhere to post.' };
  const number = Number(pr ?? ci.pr) || (await client.findChange({ branch: currentBranch(root) }))?.number;
  if (!number) return { status: 'no-comment', check, reason: 'No pull request number.' };

  const head = git(root, ['rev-parse', 'HEAD']).trim();
  const me = await client.me();
  const comments = await client.comments(number);
  const own = ownComment(comments, me);
  if (!own || !STATUS_RE.test(own.body) || !own.body.includes(CHECKS_HEADING)) {
    return { status: 'no-comment', check, reason: 'There is no proof-pr checks comment to put the note in.' };
  }
  const block = explanationBlock({ stamp: head, text: explanationOf(text) });
  let body = own.body.replace(STATUS_RE, () => `${STATUS_START}\n${exactly(head)}\n${STATUS_END}`);
  body = EXPLAIN_RE.test(body) ? body.replace(EXPLAIN_RE, () => block) : body.replace(STATUS_END, () => `${STATUS_END}\n\n${block}`);
  if (body.length > MAX_COMMENT) return { status: 'no-comment', check, reason: 'The note and the checks together are too long for one comment.' };
  body = await publishPictures(client, { root, text: body, number, marker: AUTO_MARKER, me });
  const r = await client.updateComment(number, own.id, body);
  // Separate notes are never deleted: a pipeline may post with a person's own login (GitLab), and then a note
  // that person posted from their computer would look like proof-pr's own.
  return { status: 'merged', check, pr: number, url: r.url, label: where.label, sign: where.sign };
}

/**
 * After the pipeline's AI step failed: the comment says so, instead of "a note is being written now".
 * A note already in the comment stays.
 */
export async function showNoteFailed({ cwd, pr, reason, api, env = process.env } = {}) {
  const root = repoRoot(cwd);
  const number = Number(pr ?? ciDefaults(env).pr) || null;
  const { client } = connect(root, { env, api });
  if (!client || !number) return false;
  const own = ownComment(await client.comments(number), await client.me());
  if (!own || !STATUS_RE.test(own.body)) return false;
  const ask = askText(detect(root, env)?.kind, env);
  const kept = EXPLAIN_RE.exec(own.body)?.[1];
  const status = `The AI could not write ${kept ? 'a new' : 'a'} note this time (${reason}).${kept ? ` The one below was written for ${short(kept)}.` : ''} For a new try, ${ask}.`;
  const body = own.body.replace(STATUS_RE, () => `${STATUS_START}\n${status}\n${STATUS_END}`);
  if (body !== own.body) await client.updateComment(number, own.id, body);
  return true;
}

/**
 * After the pipeline posted the AI note as its own comment (there was no checks comment to put it in, or it was
 * too long): the checks comment says the note is for this exact commit. Only the status part changes.
 */
export async function showNoteIsFresh({ cwd, pr, api, env = process.env } = {}) {
  const root = repoRoot(cwd);
  const number = Number(pr ?? ciDefaults(env).pr) || null;
  const { client } = connect(root, { env, api });
  if (!client || !number) return false;
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  const own = ownComment(await client.comments(number), await client.me());
  if (!own || !STATUS_RE.test(own.body)) return false;
  const body = own.body.replace(STATUS_RE, () => `${STATUS_START}\n${exactly(head)}\n${STATUS_END}`);
  if (body !== own.body) await client.updateComment(number, own.id, body);
  return true;
}
