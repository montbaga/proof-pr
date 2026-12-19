import { mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { repoRoot, resolveBase, changeSet, commonDir, dirtyFiles, isTestFile, short, shownBase, baseLabel } from './git.mjs';
import { runShell } from './run.mjs';
import { openWorktrees } from './worktrees.mjs';
import { hashText, codeSpan, fence } from './blocks.mjs';
import { suggestTests } from './suggest.mjs';

// When the old code fails only because a file, function or tool is missing, it is weaker proof:
// it shows the old code lacked something, not that it gave a wrong result.
const MISSING_FILE =
  /Cannot find module|ERR_MODULE_NOT_FOUND|Could not resolve|ModuleNotFoundError|No module named|ImportError|cannot import name|does not provide an export named|is not exported|ENOENT|No such file or directory|is not recognized as an internal or external command|command not found|Class "[^"]+" not found|Call to undefined (?:method|function)|Failed opening required/i;
const WRONG_RESULT = /\b(AssertionError|ERR_ASSERTION|Expected values to be|expected .+ to (equal|be|match)|Failed asserting)\b/i;
const FAIL_START =
  /^(?:\s*(?:not ok \d+\b|[✖✕×⨯] (?!failing tests)|FAILED\s+\S|--- FAIL: |There (?:was|were) \d+ (?:failure|error)|\d+\) \S+::)|.*(?:AssertionError|Error \[ERR_|Cannot find module|ModuleNotFoundError|ImportError|SyntaxError|TypeError|ReferenceError))/;

const VERDICTS = {
  fixed: ['FIXED', 'The test fails on the old code and passes with this PR.'],
  'still-passes': [
    'STILL PASSES',
    'The test passes on both the old and the new code. This shows nothing broke, but it does not prove the change works.',
  ],
  broken: ['BROKEN', 'The test passes on the old code but fails with this PR. This PR breaks it.'],
  'still-fails': ['STILL FAILS', 'The test fails on both the old and the new code.'],
  timeout: ['TOO SLOW', 'The test took too long and was stopped.'],
  'setup-failed': ['SETUP FAILED', 'Setting up the project failed, so the test did not run.'],
};

// A test written by AI shows that the change changes what the code does, the way the AI read the change. It does
// not show the change is right, so its verdicts say so.
const AI_VERDICTS = {
  fixed: [
    'CHANGED (test written by AI)',
    'A test written by AI fails on the old code and passes with this PR. This shows the PR changes what the code does, the way the AI understood it. It does not show the change is right: read the test below to see what it expects.',
  ],
  'still-passes': ['NO DIFFERENCE (test written by AI)', 'The test written by AI passes on both the old and the new code, so it shows nothing about this change.'],
  broken: [
    'AI TEST FAILS',
    'The test written by AI passes on the old code but fails with this PR. Either the PR breaks what the test checks, or the AI misread the change: read the test below.',
  ],
  'still-fails': ['AI TEST FAILS', 'The test written by AI fails on both the old and the new code. The test is probably wrong, so it shows nothing about this change.'],
  timeout: ['TOO SLOW', 'The test written by AI took too long and was stopped.'],
  'setup-failed': ['SETUP FAILED', 'Setting up the project failed, so the test written by AI did not run.'],
};

const LANGUAGE = { js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx', py: 'python', go: 'go', php: 'php', rb: 'ruby', rs: 'rust' };

// Lines that name a failing test, for the common test tools.
const FAIL_LINES = [
  /^\s*not ok \d+ - (.+?)(?:\s+# .*)?$/, // TAP: node --test outside a terminal, tape
  /^\s*✖ (.+?)(?: \(\d+(?:\.\d+)?m?s\))?$/, // node --test in a terminal
  /^\s*[✕×] (.+?)(?: \(\d+(?:\.\d+)? ?m?s\))?$/, // jest, vitest
  /^FAILED (\S+)/, // pytest
  /^--- FAIL: (\S+)/, // go test
  /^\s+FAILED\s+(\S.*?)\s*$/, // php artisan test (Laravel), Pest
  /^\d+\) (\S+::\S+)/, // PHPUnit
];

/** The names of the tests that failed, so reviewers do not have to dig through the output. */
export function failingTests(output) {
  const lines = output.split('\n').map((l) => l.replace(/\r$/, ''));
  const names = [];
  for (const raw of lines) {
    for (const re of FAIL_LINES) {
      const m = re.exec(raw);
      if (!m) continue;
      let name = m[1].trim();
      // php artisan test cuts "Class > test name" to the terminal's width. The "⨯ test name" line has all of it.
      const cut = /^(.+ > )(.+)…$/.exec(name);
      if (cut) {
        const full = lines.map((l) => /^\s*⨯ (.+?)(?:\s+[\d.]+m?s)?\s*$/.exec(l)?.[1]).find((t) => t?.startsWith(cut[2]));
        if (full) name = cut[1] + full;
      }
      if (name && !/^failing tests:?$/i.test(name) && !names.includes(name)) names.push(name);
      break;
    }
  }
  return names;
}

const passed = (r) => r && !r.timedOut && r.code === 0;
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

function tail(text, clean, failed = false) {
  const lines = clean(text)
    .split('\n')
    // Stack lines from inside Node itself never help a reviewer.
    .filter((l) => !/^\s+at (?:async )?(?:.*\()?(?:node:|internal\/)/.test(l))
    .map((l) => (l.length > 300 ? `${l.slice(0, 300)} ...` : l));
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  if (!failed || lines.length <= 30) return { text: lines.slice(-30).join('\n'), cut: lines.length > 30 };
  const last = lines.slice(-30);
  if (last.some((l) => FAIL_START.test(l))) return { text: last.join('\n'), cut: true };
  const picked = [];
  for (let i = 0; i < lines.length - 8 && picked.length < 21; i++) {
    if (!FAIL_START.test(lines[i])) continue;
    for (let j = i; j < Math.min(lines.length - 8, i + 10) && picked.length < 21; j++) {
      if (j > i && /^(?:ok \d+\b|# Subtest:)/.test(lines[j])) break;
      picked.push(lines[j]);
      i = j;
      if (/^\s*\.\.\.\s*$/.test(lines[j])) break;
    }
  }
  if (!picked.length) return { text: last.join('\n'), cut: true };
  return { text: [...picked, '...', ...lines.slice(-8)].join('\n'), cut: true };
}

function resultCell(side) {
  if (side.setup && side.setup.code !== 0) return '⚠️ Setup failed';
  const r = side.run;
  if (!r) return 'Not run';
  if (r.timedOut) return `⏱️ Stopped: too slow (${secs(r.ms)})`;
  return r.code === 0 ? `✅ Passed (${secs(r.ms)})` : `❌ Failed (exit ${r.code}, ${secs(r.ms)})`;
}

function details(title, out) {
  const body = out.text || '(no output)';
  const f = fence(body);
  const label = out.cut ? `${title}: last lines of output` : `${title}: output`;
  return [`<details><summary>${label}</summary>`, '', `${f}text`, body, f, '', '</details>'].join('\n');
}

// The test written by AI travels with the comment, so later pushes can run it again without asking the AI.
const AI_DATA = 'proof-pr:aitest-code';

function aiTestDetails(ai, command) {
  const f = fence(ai.code);
  const ext = ai.path.slice(ai.path.lastIndexOf('.') + 1).toLowerCase();
  const data = { path: ai.path, code: ai.code, checks: ai.checks ?? '', model: ai.model, commit: ai.commit, command };
  return [
    `<details><summary>The test written by AI. To keep it, add it to the pull request as <code>${ai.path}</code></summary>`,
    '',
    `${f}${LANGUAGE[ext] ?? ''}`,
    ai.code.replace(/\s+$/, ''),
    f,
    '',
    '</details>',
    '',
    `<!-- ${AI_DATA} ${Buffer.from(JSON.stringify(data)).toString('base64')} -->`,
  ].join('\n');
}

/** The test written by AI that a comment carries, or null. */
export function readAiTestData(md) {
  const m = new RegExp(`<!-- ${AI_DATA} ([A-Za-z0-9+/=]+) -->`).exec(md ?? '');
  if (!m) return null;
  try {
    const d = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
    return d && typeof d.path === 'string' && typeof d.code === 'string' && typeof d.command === 'string' ? d : null;
  } catch {
    return null;
  }
}

export function saveRecord(root, record) {
  const dir = join(commonDir(root), 'proof-pr', 'proofs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${record.id}.json`), `${JSON.stringify(record, null, 2)}\n`);
}

export const newId = () => randomBytes(6).toString('hex');

/** The newest saved proof or screenshot run for exactly this old and new code, or null. */
export function latestRecord(root, kind, { baseSha, headSha }) {
  const dir = join(commonDir(root), 'proof-pr', 'proofs');
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return null;
  }
  const records = [];
  for (const n of names) {
    try {
      const r = JSON.parse(readFileSync(join(dir, n), 'utf8'));
      if (r.kind === kind && r.headSha === headSha && r.baseSha === baseSha && r.block) records.push(r);
    } catch {}
  }
  return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

export function prove(cwd, opts = {}) {
  if (!opts.test) throw new Error('Say which test to run: --test "<command>"');
  const root = repoRoot(cwd);
  const baseRef = resolveBase(root, opts.base);
  const ch = changeSet(root, baseRef);
  if (ch.baseSha === ch.headSha) {
    throw new Error(`Nothing to prove: this branch has nothing that ${shownBase(baseRef)} does not have.`);
  }
  const timeoutMs = Math.max(1, Number(opts.timeout ?? 600)) * 1000;

  // "auto": run only the tests linked to this change, not the whole suite.
  const auto = opts.test === 'auto';
  let subset = false;
  if (auto) {
    const s = suggestTests(root, ch);
    if (!s.tests.length || !s.command) {
      throw new Error('No test is linked to this change, so no test was run. ("test": "auto" runs only the tests linked to the change.)');
    }
    subset = Boolean(s.subset);
    opts = { ...opts, test: s.command };
  }

  // The PR's own test files are copied into the old code, so the new tests run against the old code.
  const bring = [...new Set((opts.bring ?? []).map((p) => p.replace(/\\/g, '/').replace(/^\.\//, '')))];
  const remove = [];
  if (!opts.noBringTests) {
    for (const f of ch.files) {
      if (f.status === 'D' && isTestFile(f.path)) remove.push(f.path);
      else if (f.status === 'R' && f.oldPath && isTestFile(f.oldPath)) remove.push(f.oldPath);
      if (f.status !== 'D' && isTestFile(f.path) && !bring.includes(f.path)) bring.push(f.path);
    }
  }

  // A test written by AI is put into both copies, as a new file that is not part of the PR.
  const ai = opts.ai ?? null;
  const table = ai ? AI_VERDICTS : VERDICTS;
  const kind = ai ? 'aitest' : 'proof';
  const extra = ai ? [{ path: ai.path, text: ai.code }] : [];
  const wt = openWorktrees(root, ch, { bring, remove, link: opts.link ?? [], extra });
  const { before, after } = wt.sides;
  let cleaned = false;
  try {
    for (const s of [before, after]) {
      if (opts.setup) s.setup = runShell(opts.setup, { cwd: s.dir, timeoutMs });
      s.run = !s.setup || s.setup.code === 0 ? runShell(opts.test, { cwd: s.dir, timeoutMs }) : null;
    }
  } finally {
    cleaned = wt.close({ keep: opts.keep }).cleaned;
  }

  let verdict;
  if ((before.setup && before.setup.code !== 0) || (after.setup && after.setup.code !== 0)) verdict = 'setup-failed';
  else if (before.run.timedOut || after.run.timedOut) verdict = 'timeout';
  else if (!passed(before.run) && passed(after.run)) verdict = 'fixed';
  else if (passed(before.run) && passed(after.run)) verdict = 'still-passes';
  else if (passed(before.run)) verdict = 'broken';
  else verdict = 'still-fails';

  const output = (s) => tail(s.run ? s.run.output : s.setup.output, wt.clean, !passed(s.run));
  const weak = verdict === 'fixed' && MISSING_FILE.test(before.run.output) && !WRONG_RESULT.test(before.run.output);
  let meaning = table[verdict][1];
  if (weak) {
    meaning +=
      ' But the old code failed because a file, function or tool was missing, not because of a wrong result, so this is weaker proof.';
  }

  const id = newId();
  const picked = auto ? (subset ? ' (picked by proof-pr: only the tests linked to this change)' : ' (picked by proof-pr)') : '';
  const facts = [];
  if (ai) {
    facts.push(
      `- Written by AI (${codeSpan(ai.model)}) for commit ${codeSpan(short(ai.commit))}, because this pull request has no test of its own. The test is not part of the pull request.`,
    );
    if (ai.checks) facts.push(`- What it checks, in the AI's words: ${ai.checks}`);
  }
  facts.push(`- Test command: ${codeSpan(opts.test)}${picked}`);
  if (opts.setup) facts.push(`- Setup command (run on both): ${codeSpan(opts.setup)}`);
  if (bring.length) facts.push(`- Test files from this PR, copied into the old code: ${bring.map(codeSpan).join(', ')}`);
  if (wt.linked.length) facts.push(`- Linked from the project folder (the same for both): ${wt.linked.map(codeSpan).join(', ')}`);

  const failLines = [];
  for (const [side, label] of [
    [before, 'Failing on the old code'],
    [after, 'Failing with this PR'],
  ]) {
    if (!side.run || passed(side.run)) continue;
    const names = failingTests(wt.clean(side.run.output));
    if (!names.length) continue;
    const shown = names.slice(0, 8).map(codeSpan).join(', ');
    failLines.push(`- ${label} (${names.length}): ${shown}${names.length > 8 ? `, and ${names.length - 8} more` : ''}`);
  }

  const inner = [
    `**Verdict: ${table[verdict][0]}.** ${meaning}`,
    '',
    ...facts,
    '',
    '| | Code | Result |',
    '|---|---|---|',
    `| Before | ${baseLabel(baseRef, ch.baseSha, codeSpan)} | ${resultCell(before)} |`,
    `| After | this PR at ${codeSpan(short(ch.headSha))} | ${resultCell(after)} |`,
    ...(failLines.length ? ['', ...failLines] : []),
    '',
    details('Before', output(before)),
    '',
    details('After', output(after)),
    ...(ai ? ['', aiTestDetails(ai, opts.test)] : []),
  ].join('\n');
  const block = `<!-- proof-pr:${kind} id=${id} -->\n\n${inner}\n\n<!-- /proof-pr:${kind} -->`;

  const record = {
    id,
    kind,
    verdict,
    weak,
    baseRef,
    baseSha: ch.baseSha,
    headSha: ch.headSha,
    command: opts.test,
    label: table[verdict][0],
    meaning,
    blockHash: hashText(inner),
    block,
    createdAt: new Date().toISOString(),
  };
  saveRecord(root, record);

  return {
    id,
    verdict,
    label: table[verdict][0],
    meaning,
    weak,
    brought: bring,
    linked: wt.linked,
    notes: wt.notes,
    dirty: dirtyFiles(root),
    block,
    record,
    tmp: wt.tmp,
    cleaned,
  };
}
