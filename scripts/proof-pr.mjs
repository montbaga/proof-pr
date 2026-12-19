#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { gatherInfo, formatInfo } from './lib/info.mjs';
import { prove } from './lib/prove.mjs';
import { checkNote, formatCheck } from './lib/check.mjs';
import { postNote } from './lib/post.mjs';
import { shots } from './lib/shots.mjs';
import { setupCi, platformName } from './lib/setup.mjs';
import { refresh, showNoteIsFresh, showNoteFailed, postNoteIntoChecks, aiTestIntoChecks } from './lib/refresh.mjs';
import { gate } from './lib/gate.mjs';
import { writeNote } from './lib/note.mjs';
import { ciDefaults, pipelineWarning } from './lib/scm.mjs';
import { installSkill, uninstallSkill } from './lib/install.mjs';
import { VERSION } from './lib/version.mjs';

const HELP = `proof-pr ${VERSION}: a pull request note with real proof (GitHub, GitLab, Azure DevOps, Gitea, Forgejo,
Bitbucket; any AI model)

  install       Adds /proof-pr to Claude Code (copies the skill to ~/.claude/skills/proof-pr).
  uninstall     Removes it again.
  mcp [--folder <project>]
                Runs proof-pr as an MCP server, so AI coding tools (Cursor, Codex, VS Code, Windsurf,
                Claude Code) can call it. Add it to the tool's MCP settings; do not run it by hand.

Run these inside your project folder:

  info  [--base <branch>] [--json]
        Facts about the change: files, suggested tests, risk block, warnings, where to write the note.

  prove --test "<command>" [--base <branch>] [--bring <file>]... [--no-bring-tests]
        [--link <folder>]... [--setup "<command>"] [--timeout <seconds>] [--keep] [--json]
        Runs the test on the old code and on the new code. Prints a proof block.

  shots --page <file or path>... [--root <folder>] [--phone] [--width <px>] [--selector "<css>"]
        [--serve "<command>" --port <n>] [--setup "<command>"] [--link <folder>]... [--no-crop] [--json]
        Photographs the page in the old code and in the new code, and marks what changed.

  api   [--ask "<path>"]... [--serve "<command>" --port <n>] [--setup "<command>"] [--link <folder>]...
        [--ignore <part>]... [--base <branch>] [--json]
        Starts the app from the old code and from the new code, asks each question (GET only) twice on
        each, and compares the answers part by part. Without --ask: the "api" setting in .proof-pr.json.

  size  [--build "<command>"] [--out <folder>]... [--setup "<command>"] [--link <folder>]... [--base <branch>]
        [--json]
        Builds the old code and the new code and compares what a browser downloads (gzip). Finds the build
        for Vite, Next.js, Astro, Nuxt, Remix, Create React App and Laravel by itself.

  ai-test [--base <branch>] [--json]
        For a change with no test of its own: your AI model writes one, and proof-pr runs it on the old
        code and on the new code. Prints a block. The test is not added to your project.

  note  [--base <branch>] [--test "<command>"] [--no-shots] [--reuse-only] [--auto]
        Writes the whole note with your AI model. Any key works: put it in PROOF_PR_AI_KEY.
        --auto (pipelines): only if the checks step decided this run needs a note.

  models
        Lists the models your AI key can use, and shows the fast pick and the best pick.
        The tool makes the proof, screenshots and risk facts; the AI only explains them.

  check [note.md] [--base <branch>] [--json]
        Checks the note: real names only, no secrets, proof, picture and risk blocks unedited.

  post  [note.md] [--pr <number>] [--base <branch>] [--yes] [--open] [--if-note] [--into-checks]
        Without --yes: shows a preview and posts nothing (--open shows it in your browser, with pictures).
        With --yes: uploads pictures, then posts one comment on the pull request or merge request.
        --into-checks (pipelines): puts the note into the proof-pr checks comment, so there is one comment.

  setup-ci [--platform github|gitlab|azure|gitea|bitbucket] [--test "<command>"] [--ai-quality fast|best]
        [--ai-model <name>] [--ai-service <name>] [--ai-url <address>] [--ai-provider anthropic|openai]
        [--page <file>]... [--phone] [--no-shots] [--variable-group <name>] [--force]
        Puts proof-pr into the project for the whole team: the skill, settings, and the pipeline.
        Screenshots are automatic for projects with web pages: each pull request photographs the pages it
        can make look different. --page picks pages by hand (--phone: also phone size); --no-shots: none.
        --variable-group (Azure DevOps): the AI key comes from that variable group in Pipelines, Library.
        Writes files only; you commit them.

Used by the pipeline:
  refresh [--pr <number>] [--base <branch>] [--no-post] [--note auto|request|skip]
                                                          checks again and updates one automatic comment;
                                                          decides whether "note --auto" writes a note
  gate                                                    GitHub, Gitea: who may start a run from a comment

On your own Gitea or Forgejo server, set PROOF_PR_PLATFORM=gitea (and PROOF_PR_GITEA_URL if the address is
not the one in the "origin" remote).
`;

const BOOLEAN = new Set([
  'json', 'yes', 'keep', 'no-bring-tests', 'help', 'phone', 'no-crop', 'force', 'no-post', 'open', 'no-shots', 'reuse-only', 'if-note',
  'auto', 'into-checks', 'version',
]);
const REPEAT = new Set(['bring', 'link', 'page', 'ask', 'ignore', 'out']);

function parseArgs(argv) {
  const out = { _: [], bring: [], link: [], page: [], ask: [], ignore: [], out: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      out._.push(a);
      continue;
    }
    const [name, inline] = a.slice(2).split(/=(.*)/s);
    const key = name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (BOOLEAN.has(name)) {
      out[key] = true;
      continue;
    }
    const value = inline ?? argv[++i];
    if (value === undefined) throw new Error(`--${name} needs a value.`);
    if (REPEAT.has(name)) out[key].push(value);
    else out[key] = value;
  }
  return out;
}

function openInBrowser(file) {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '', file]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [file]];
  spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const [cmd, file] = args._;
  const cwd = process.cwd();
  if (!cmd || args.help) {
    console.log(HELP);
    return 0;
  }
  if (cmd === 'version' || args.version) {
    console.log(VERSION);
    return 0;
  }

  if (cmd === 'install') {
    const r = installSkill();
    console.log(r.same ? `proof-pr ${VERSION} is already at ${r.dest}.` : `Installed proof-pr ${VERSION} to ${r.dest}`);
    console.log('Start a new Claude Code session, open your project, and type /proof-pr.');
    return 0;
  }
  if (cmd === 'uninstall') {
    const r = uninstallSkill();
    console.log(r.removed ? `Removed ${r.dest}` : `Nothing to remove: ${r.dest} does not exist.`);
    return 0;
  }
  if (cmd === 'mcp') {
    const { serve } = await import('./lib/mcp.mjs');
    await serve({ folder: args.folder });
    return 0;
  }
  // In a GitLab, Azure or Bitbucket pipeline, the PR number and base branch come from the pipeline.
  args.base ??= ciDefaults().base;

  if (cmd === 'info') {
    const i = gatherInfo(cwd, { base: args.base });
    console.log(args.json ? JSON.stringify(i, null, 2) : formatInfo(i));
    return 0;
  }

  if (cmd === 'prove') {
    const p = prove(cwd, args);
    if (args.json) {
      console.log(JSON.stringify(p, null, 2));
      return 0;
    }
    const L = [`Verdict: ${p.label}. ${p.meaning}`];
    if (p.dirty.length) L.push('', `Note: ${p.dirty.length} file(s) are not committed. The proof only covers committed code.`);
    for (const n of p.notes) L.push(`Note: ${n}`);
    L.push('', 'Paste this block into the note exactly as it is:', '', p.block);
    console.log(L.join('\n'));
    return 0;
  }

  if (cmd === 'shots') {
    const s = await shots(cwd, args);
    if (args.json) {
      console.log(JSON.stringify(s, null, 2));
      return 0;
    }
    const L = [`Took ${s.files.length} picture(s). They are saved here (open them to look before posting):`];
    for (const f of s.files) L.push(`  ${f}`);
    for (const n of s.notes) L.push(`Note: ${n}`);
    if (s.loginWall.length) L.push(`Note: these pages showed a login form: ${s.loginWall.join(', ')}. See "login" in the README to let proof-pr log in.`);
    L.push('', 'Paste this block into the note exactly as it is:', '', s.block);
    console.log(L.join('\n'));
    return 0;
  }

  if (cmd === 'api' || cmd === 'size') {
    // The setting in .proof-pr.json, with anything given on the command line on top.
    const { loadConfig } = await import('./lib/config.mjs');
    const { repoRoot, resolveBase, changeSet } = await import('./lib/git.mjs');
    const { apiPlan, sizePlan } = await import('./lib/suggest.mjs');
    const root = repoRoot(cwd);
    const cfg = loadConfig(root);
    const own = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    const given = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => (Array.isArray(v) ? v.length : v !== undefined)));
    const ch = changeSet(root, resolveBase(root, args.base));
    let r;
    if (cmd === 'api') {
      const fromConfig = Array.isArray(cfg.api) || typeof cfg.api === 'string' ? { ask: cfg.api } : own(cfg.api);
      const setting = { ...fromConfig, ...given({ ask: args.ask, serve: args.serve, port: args.port, setup: args.setup, link: args.link, ignore: args.ignore }) };
      const p = apiPlan(setting, root, ch, { link: cfg.link, setup: cfg.setup });
      if (p.error) throw new Error(p.error);
      const { api } = await import('./lib/api.mjs');
      r = await api(cwd, { ...p, base: args.base, timeout: args.timeout ?? cfg.timeout, keep: args.keep });
    } else {
      const setting = { ...own(cfg.size), ...given({ build: args.build, out: args.out, setup: args.setup, link: args.link }) };
      const p = sizePlan(setting, root, ch, { link: cfg.link, setup: cfg.setup });
      if (p.error) throw new Error(p.error);
      const { size } = await import('./lib/size.mjs');
      r = size(cwd, { ...p, base: args.base, timeout: args.timeout ?? cfg.timeout, keep: args.keep });
    }
    if (args.json) {
      console.log(JSON.stringify(r, null, 2));
      return 0;
    }
    const L = [r.headline];
    for (const n of r.notes) L.push(`Note: ${n}`);
    L.push('', 'Paste this block into the note exactly as it is:', '', r.block);
    console.log(L.join('\n'));
    return 0;
  }

  if (cmd === 'check') {
    const { defaultNotePath } = await import('./lib/scm.mjs');
    const { repoRoot } = await import('./lib/git.mjs');
    const r = checkNote(cwd, readFileSync(file ?? defaultNotePath(repoRoot(cwd)), 'utf8'), { base: args.base });
    console.log(args.json ? JSON.stringify(r, null, 2) : formatCheck(r));
    return r.errors.length ? 1 : 0;
  }

  if (cmd === 'models') {
    const { aiSettings, listModels } = await import('./lib/llm.mjs');
    const { pickModel } = await import('./lib/ai-services.mjs');
    const { repoRoot } = await import('./lib/git.mjs');
    let root = cwd;
    try {
      root = repoRoot(cwd);
    } catch {}
    const s = aiSettings(root);
    if (!s) {
      console.log('No AI key found. Put a key from any AI service in PROOF_PR_AI_KEY first.');
      return 1;
    }
    const ids = await listModels(s);
    const fast = pickModel(ids, 'fast');
    const best = pickModel(ids, 'best');
    const L = [`AI service: ${s.serviceName}`, '', `Models this key can use (${ids.length}):`];
    for (const id of [...ids].sort().slice(0, 80)) {
      const plain = id.replace(/^models\//, '');
      const marks = [plain === fast ? 'fast pick' : '', plain === best ? 'best pick' : ''].filter(Boolean).join(', ');
      L.push(`  ${id}${marks ? `   <- ${marks}` : ''}`);
    }
    if (ids.length > 80) L.push(`  ...and ${ids.length - 80} more`);
    const now = s.modelFrom === 'user' ? `${s.model} (you chose it)` : s.quality === 'best' ? `${best} (the strongest, "quality": "best")` : `${s.model ?? fast} (fast and low-cost, the default)`;
    L.push('', `Used now: ${now}`, '', 'To choose, in .proof-pr.json:');
    L.push('  fast and low-cost (the default):  nothing to do');
    L.push('  the strongest:                    "ai": { "quality": "best" }');
    L.push('  one from the list, or your own:   "ai": { "model": "NAME" }   (your own server: also "url")');
    console.log(L.join('\n'));
    return 0;
  }

  if (cmd === 'note' || cmd === 'ai-note') {
    if (args.auto) {
      // In a pipeline: write only if the checks step (which can read the pull request) said this run needs a note.
      const { existsSync, rmSync } = await import('node:fs');
      const { readPlan } = await import('./lib/plan.mjs');
      const { aiSettings } = await import('./lib/llm.mjs');
      const { defaultNotePath } = await import('./lib/scm.mjs');
      const { repoRoot, git } = await import('./lib/git.mjs');
      const root = repoRoot(cwd);
      const plan = readPlan(root);
      const head = git(root, ['rev-parse', 'HEAD']).trim();
      let why = null;
      if (!plan) why = 'the checks step did not decide (run "refresh" first)';
      else if (plan.commit !== head) why = 'the decision was made for another commit';
      else if (!plan.write) why = plan.why;
      else if (!aiSettings(root)) why = 'there is no AI key (PROOF_PR_AI_KEY)';
      if (why) {
        // A note left over from an earlier run on this computer must never be posted for this one.
        if (existsSync(defaultNotePath(root))) rmSync(defaultNotePath(root), { force: true });
        (await import('./lib/ai-test.mjs')).clearAiTest(root);
        console.log(`No AI note this time: ${why}.`);
        return 0;
      }
      console.log(`Writing the AI note: ${plan.why}.`);
    }
    // In a pipeline (--reuse-only) a failure is written down for the posting step, which says so in the comment.
    // With --auto the step still succeeds: the AI note is optional and must never turn the checks red.
    const { repoRoot, git } = await import('./lib/git.mjs');
    const { saveNoteFailure, clearNoteFailure } = await import('./lib/plan.mjs');
    const { defaultNotePath } = await import('./lib/scm.mjs');
    const { rmSync } = await import('node:fs');
    const root = repoRoot(cwd);
    const failed = (reason) => {
      if (!args.reuseOnly) return 1;
      rmSync(defaultNotePath(root), { force: true });
      saveNoteFailure(root, { commit: git(root, ['rev-parse', 'HEAD']).trim(), reason });
      console.log(pipelineWarning(`The AI note was not written: ${reason}`));
      return args.auto ? 0 : 1;
    };
    clearNoteFailure(root);
    const aiTest = await import('./lib/ai-test.mjs');
    if (args.reuseOnly) aiTest.clearAiTest(root);
    let r;
    try {
      r = await writeNote(cwd, {
        base: args.base,
        test: args.test,
        noShots: args.noShots,
        reuseOnly: args.reuseOnly,
        log: (m) => console.log(m),
      });
    } catch (e) {
      if (!args.reuseOnly) throw e;
      console.log(`Error: ${e.message}`);
      return failed((e.short ?? e.message).replace(/\s+/g, ' ').slice(0, 200));
    }
    console.log(`\nWrote the note with ${r.model} at ${r.service}: ${r.notePath}`);
    console.log(`Proof: ${r.proof ?? 'none'}. Screenshots: ${r.shots ? 'yes' : 'no'}.`);
    if (args.reuseOnly) {
      // In a pipeline: a pull request with no test of its own gets one written by AI. It is only written here; the
      // posting step runs it, without the AI key.
      const { changeSet, resolveBase } = await import('./lib/git.mjs');
      const { loadConfig } = await import('./lib/config.mjs');
      const ch = changeSet(root, resolveBase(root, args.base));
      const plan = aiTest.aiTestPlan(root, ch, loadConfig(root));
      if (plan.runner) {
        try {
          const t = await aiTest.writeAiTest(root, ch, plan, { log: (m) => console.log(m) });
          console.log(t.none ? `No test written by AI: ${t.reason}.` : `The AI wrote a test: ${t.path}. The next step runs it.`);
        } catch (e) {
          console.log(`No test written by AI: ${e.message}`);
        }
      } else {
        console.log(`No test written by AI: ${plan.why}.`);
      }
    }
    if (r.errors.length) {
      console.log(`\nThe note still has problems (it will not be posted until they are fixed):\n${r.errors.map((e) => `  - ${e}`).join('\n')}`);
      return failed('the note did not pass the checks; see the pipeline log');
    }
    console.log('Check: OK. See it with "post --open", post it with "post --yes".');
    return 0;
  }

  if (cmd === 'ai-test') {
    const { repoRoot, changeSet, resolveBase, shownBase } = await import('./lib/git.mjs');
    const { loadConfig } = await import('./lib/config.mjs');
    const { aiTestPlan, writeAiTest, runAiTest } = await import('./lib/ai-test.mjs');
    const root = repoRoot(cwd);
    const baseRef = resolveBase(root, args.base);
    const ch = changeSet(root, baseRef);
    if (ch.baseSha === ch.headSha) throw new Error(`Nothing to test: this branch has nothing that ${shownBase(baseRef)} does not have.`);
    const cfg = loadConfig(root);
    const plan = aiTestPlan(root, ch, cfg);
    if (!plan.runner) throw new Error(`No test written by AI: ${plan.why}.`);
    const t = await writeAiTest(root, ch, plan, { log: (m) => console.log(m) });
    if (t.none) {
      console.log(`No test written by AI: ${t.reason}.`);
      return 1;
    }
    console.log(`The AI wrote ${t.path}. Running it on the old and the new code.`);
    const p = runAiTest(root, ch, plan, t, { base: args.base, cfg });
    if (args.json) {
      console.log(JSON.stringify(p, null, 2));
      return 0;
    }
    console.log(['', `Verdict: ${p.label}. ${p.meaning}`, '', 'Paste this block into the note exactly as it is:', '', p.block].join('\n'));
    return 0;
  }

  if (cmd === 'post') {
    if (args.intoChecks && args.yes) {
      // The test the AI wrote in this run (if any) runs here, without the AI key, and goes into the comment.
      try {
        const t = await aiTestIntoChecks({ cwd, pr: args.pr, base: args.base });
        if (t.status === 'updated') console.log(`Put the test written by AI into the comment${t.verdict ? ` (${t.verdict})` : ''}.`);
        if (t.status === 'too-long') console.log('The test written by AI did not fit into the comment.');
      } catch (e) {
        console.log(pipelineWarning(`Could not run the test written by AI (${e.message}).`));
      }
    }
    if (args.ifNote) {
      const { existsSync } = await import('node:fs');
      const { defaultNotePath } = await import('./lib/scm.mjs');
      const { repoRoot } = await import('./lib/git.mjs');
      if (!existsSync(file ?? defaultNotePath(repoRoot(cwd)))) {
        // The AI step failed in this run: the comment says so, instead of "a note is being written now".
        const { readNoteFailure } = await import('./lib/plan.mjs');
        const { git } = await import('./lib/git.mjs');
        const root = repoRoot(cwd);
        const failure = readNoteFailure(root);
        if (failure?.commit === git(root, ['rev-parse', 'HEAD']).trim()) {
          const { findSecrets } = await import('./lib/secrets.mjs');
          const reason = findSecrets(failure.reason).length ? 'see the pipeline log' : failure.reason.replace(/\.$/, '');
          try {
            if (await showNoteFailed({ cwd, pr: args.pr, reason })) console.log('The comment now says the AI could not write the note this time.');
          } catch (e) {
            console.log(`Could not update the comment (${e.message}).`);
          }
        }
        console.log('No note to post.');
        return 0;
      }
    }
    if (args.intoChecks && args.yes) {
      const m = await postNoteIntoChecks({ cwd, file, pr: args.pr, base: args.base });
      if (m.status === 'blocked') {
        if (m.check.errors.length) console.log(formatCheck(m.check), '\n');
        console.log(`Not posted. ${m.reason}`);
        return 1;
      }
      if (m.status === 'merged') {
        console.log(`Put the AI note into the proof-pr comment on ${m.label} ${m.sign}${m.pr}:`);
        console.log(m.url);
        return 0;
      }
      console.log(`${m.reason} Posting the note as its own comment instead.`);
    }
    const r = await postNote({ cwd, file, pr: args.pr, yes: args.yes, base: args.base });
    if (r.status === 'blocked') {
      if (r.check.errors.length) console.log(formatCheck(r.check), '\n');
      console.log(`Not posted. ${r.reason}`);
      return 1;
    }
    if (r.status === 'preview') {
      const L = [
        'PREVIEW: nothing was posted.',
        '',
        `Where: one comment on ${r.target} in ${r.repo}.`,
        'If proof-pr posted a comment there before, that comment is updated instead of adding a new one.',
        'The description is not changed.',
      ];
      if (r.pictures.length) {
        L.push(
          '',
          r.assetsBranch
            ? `${r.pictures.length} picture(s) will be uploaded first, to the "${r.assetsBranch}" branch of ${r.repo}:`
            : `${r.pictures.length} picture(s) will be uploaded first, to ${r.repo}:`,
        );
        for (const p of r.pictures) L.push(`  ${p}`);
      }
      if (r.check.warnings.length) L.push('', 'Warnings:', ...r.check.warnings.map((w) => `  - ${w}`));
      for (const n of r.check.notes) L.push(n);
      L.push('', '----- note starts -----', r.text.trim(), '----- note ends -----', '');
      L.push('See it the way reviewers will, with the pictures:', `  ${r.page}`, '');
      L.push('To post it, run the same command again with --yes.');
      console.log(L.join('\n'));
      if (args.open) openInBrowser(r.page);
      return 0;
    }
    console.log(`${r.action === 'created' ? 'Posted a new comment' : 'Updated the existing proof-pr comment'} on ${r.label} ${r.sign}${r.pr}:`);
    console.log(r.url);
    if (args.ifNote) {
      // In a pipeline, the checks comment was posted earlier in this run and still says a note is coming.
      try {
        if (await showNoteIsFresh({ cwd, pr: r.pr })) console.log('The checks comment now says the note is for this commit.');
      } catch (e) {
        console.log(`Could not update the checks comment (${e.message}).`);
      }
    }
    return 0;
  }

  if (cmd === 'setup-ci' || cmd === 'setup-action') {
    const r = setupCi(cwd, {
      test: args.test,
      force: args.force,
      platform: args.platform,
      aiQuality: args.aiQuality,
      aiService: args.aiService,
      aiProvider: args.aiProvider,
      aiModel: args.aiModel,
      aiUrl: args.aiUrl,
      variableGroup: args.variableGroup,
      pages: args.page,
      phone: args.phone,
      noShots: args.noShots,
    });
    const L = [`Set up for ${platformName(r.kind)}. Wrote these files (nothing was committed or pushed):`];
    L.push(...r.written.map((w) => `  ${w}`));
    const testText = r.config.test === 'auto' ? 'auto (only the tests linked to each change)' : (r.config.test ?? '(none yet)');
    L.push('', `Test command the pipeline will run: ${testText}`);
    const shotsSetting = r.config.shots;
    L.push(
      shotsSetting === 'auto'
        ? 'Screenshots: automatic. Each pull request photographs the pages it can make look different.'
        : shotsSetting && [].concat(shotsSetting).length
          ? `Screenshots of: ${[].concat(shotsSetting).map((s) => `${[].concat(s.page).join(', ')}${s.phone ? ' (also phone)' : ''}`).join(', ')}`
          : 'Screenshots: off (no web pages found, or --no-shots).',
    );
    for (const w of r.warnings) L.push(`Warning: ${w}`);
    L.push('', 'Next:', ...r.next.map((n, i) => `  ${i + 1}. ${n}`));
    console.log(L.join('\n'));
    return 0;
  }

  if (cmd === 'refresh') {
    const note = args.note ?? 'auto';
    if (!['auto', 'request', 'skip'].includes(note)) throw new Error('--note must be auto, request or skip.');
    const r = await refresh({ cwd, pr: args.pr, base: args.base, post: !args.noPost, note });
    if (r.plan) console.log(`AI note in this run: ${r.plan.write ? 'yes' : 'no'} (${r.plan.why}).`);
    if (r.url) console.log(`${r.status === 'created' ? 'Posted' : 'Updated'} the automatic comment: ${r.url}`);
    else if (r.reason) console.log(r.reason);
    if (r.lineNotes) console.log(`Put ${r.lineNotes === 1 ? 'a note' : `${r.lineNotes} notes`} on the lines they are about.`);
    if (r.lineNotesFailed) console.log(pipelineWarning(`Could not put the notes on their lines (${r.lineNotesFailed}). They are in the comment.`));
    // The step stays green so proof-pr never blocks a merge, but a failed post shows as a warning on the run.
    if (r.postFailed) console.log(pipelineWarning(r.reason));
    if (r.body && (args.noPost || r.status === 'summary-only')) console.log(`\n${r.body}`);
    return r.status === 'blocked' ? 1 : 0;
  }

  if (cmd === 'gate') {
    const r = await gate();
    console.log(r.run === 'true' ? `Go: ${r.why}${r.ai === 'true' ? ', with the AI note' : ''}.` : `Skip: ${r.why}.`);
    return 0;
  }

  throw new Error(`Unknown command "${cmd}". Run with --help to see the commands.`);
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`Error: ${e.message}`);
    process.exit(2);
  },
);
