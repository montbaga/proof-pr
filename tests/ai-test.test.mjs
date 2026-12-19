import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo } from './helpers.mjs';
import { changeSet, resolveBase, short } from '../scripts/lib/git.mjs';
import { aiTestPlan, writeAiTest, runAiTest, readAiTest } from '../scripts/lib/ai-test.mjs';
import { readAiTestData } from '../scripts/lib/prove.mjs';
import { checkNote } from '../scripts/lib/check.mjs';
import { gatherInfo } from '../scripts/lib/info.mjs';
import { refresh, aiTestIntoChecks } from '../scripts/lib/refresh.mjs';

const GOOD_TEST =
  "import test from 'node:test';\nimport assert from 'node:assert';\nimport { addNumbers } from '../math.mjs';\n\ntest('adds two numbers', () => {\n  assert.equal(addNumbers(2, 3), 5);\n});\n";
const env = { PROOF_PR_AI_KEY: 'sk-ant-test-key' };

function fakeModel(...answers) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    asked.push(JSON.parse(init.body).messages.at(-1).content);
    const a = answers[Math.min(asked.length - 1, answers.length - 1)];
    return { ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(a) }] }) };
  };
  return { asked, fetchImpl };
}

/** The fix from makeRepo, but without a test. */
function noTestRepo() {
  const r = makeRepo();
  r.g('checkout', '-q', '-b', 'quick-fix', 'main');
  r.write('math.mjs', 'export function addNumbers(a, b) {\n  return a + b;\n}\n');
  r.commit('Fix addNumbers');
  return r;
}

const changeOf = (r) => changeSet(r.dir, resolveBase(r.dir, 'main'));

test('only a change to code with no test of its own gets a test written by AI', () => {
  const r = noTestRepo();
  try {
    const ch = changeOf(r);
    assert.equal(aiTestPlan(r.dir, ch, {}).runner.name, 'node --test');
    assert.match(aiTestPlan(r.dir, ch, { aiTest: false }).why, /turned off/);
    r.g('checkout', '-q', 'fix');
    assert.match(aiTestPlan(r.dir, changeOf(r), {}).why, /tests of its own/);
    r.g('checkout', '-q', '-b', 'docs', 'main');
    r.write('README.md', 'How to add numbers.\n');
    r.commit('Docs');
    assert.equal(aiTestPlan(r.dir, changeOf(r), {}).why, 'no code changed');
  } finally {
    r.cleanup();
  }
});

test('the AI writes the test from the change, a test that proves nothing goes back once, and the result says what it shows', async () => {
  const r = noTestRepo();
  try {
    const ch = changeOf(r);
    const plan = aiTestPlan(r.dir, ch, {});
    const weak = GOOD_TEST.replace('assert.equal(addNumbers(2, 3), 5)', 'assert.ok(true)');
    const m = fakeModel({ path: 'tests/basic.test.mjs', code: weak, checks: 'It adds.' }, { path: 'tests/add.test.mjs', code: GOOD_TEST, checks: 'addNumbers adds two numbers.' });
    const t = await writeAiTest(r.dir, ch, plan, { env, fetchImpl: m.fetchImpl });
    assert.equal(m.asked.length, 2);
    assert.match(m.asked[0], /node --test <path>/);
    assert.match(m.asked[0], /<example path="tests\/basic\.test\.mjs">/);
    assert.match(m.asked[0], /<change>[\s\S]*return a \+ b[\s\S]*<\/change>/);
    assert.match(m.asked[1], /already exists/);
    assert.match(m.asked[1], /always passes/);
    assert.equal(t.path, 'tests/add.test.mjs');
    assert.equal(t.command, 'node --test tests/add.test.mjs');
    assert.equal(t.commit, ch.headSha);
    assert.deepEqual(readAiTest(r.dir), t);

    const p = runAiTest(r.dir, ch, plan, t, { base: 'main' });
    assert.equal(p.verdict, 'fixed');
    assert.equal(p.label, 'CHANGED (test written by AI)');
    assert.match(p.meaning, /It does not show the change is right/);
    assert.match(p.block, /^<!-- proof-pr:aitest id=[0-9a-f]{12} -->/);
    assert.match(p.block, /Written by AI \(`claude-opus-5-5`\) for commit `[0-9a-f]{7}`, because this pull request has no test of its own/);
    assert.match(p.block, /What it checks, in the AI's words: addNumbers adds two numbers\./);
    assert.match(p.block, /add it to the pull request as <code>tests\/add\.test\.mjs<\/code>/);
    assert.match(p.block, /assert\.equal\(addNumbers\(2, 3\), 5\)/);
    assert.equal(readAiTestData(p.block).code, GOOD_TEST);
    assert.ok(!existsSync(join(r.dir, 'tests', 'add.test.mjs')), 'the test is never added to the project');

    // "check" accepts the block as it is, warns what it does not show, and catches an edit.
    const risk = gatherInfo(r.dir, { base: 'main' }).riskBlock;
    const ok = checkNote(r.dir, `## Proof\n\nNo test.\n\n${p.block}\n\n${risk}\n`, { base: 'main' });
    assert.deepEqual(ok.errors, []);
    assert.ok(ok.warnings.some((w) => /AI test shows the code changed, not that the change is right/.test(w)));
    const edited = checkNote(r.dir, `${p.block.replace('CHANGED (test written by AI)', 'FIXED')}\n\n${risk}\n`, { base: 'main' });
    assert.ok(edited.errors.some((e) => /AI test block [0-9a-f]+ was changed/.test(e)));

    const wrong = runAiTest(r.dir, ch, plan, { ...t, code: GOOD_TEST.replace(', 5)', ', 6)') }, { base: 'main' });
    assert.equal(wrong.verdict, 'still-fails');
    assert.equal(wrong.label, 'AI TEST FAILS');
  } finally {
    r.cleanup();
  }
});

test('the AI may say no test fits, and a file outside the project never gets through', async () => {
  const r = noTestRepo();
  try {
    const ch = changeOf(r);
    const plan = aiTestPlan(r.dir, ch, {});
    const none = await writeAiTest(r.dir, ch, plan, { env, fetchImpl: fakeModel({ path: '', code: '', checks: '', reason: 'Only the wording changed.' }).fetchImpl });
    assert.equal(none.none, true);
    assert.equal(none.reason, 'Only the wording changed.');

    const m = fakeModel({ path: '../outside.test.mjs', code: GOOD_TEST, checks: 'It adds.' });
    const bad = await writeAiTest(r.dir, ch, plan, { env, fetchImpl: m.fetchImpl });
    assert.equal(m.asked.length, 2);
    assert.equal(bad.none, true);
    assert.match(bad.reason, /did not pass proof-pr's checks \("\.\.\/outside\.test\.mjs" is not a plain path/);
    assert.throws(() => runAiTest(r.dir, ch, plan, { path: '../outside.test.mjs', code: GOOD_TEST, command: 'rm -rf /' }, { base: 'main' }), /not a plain path/);
  } finally {
    r.cleanup();
  }
});

function fakeGitHub() {
  const comments = [];
  const api = async (method, path, body) => {
    if (method === 'GET' && path === '/repos/acme/widgets/pulls/7') return { number: 7, draft: false, head: { sha: 'f'.repeat(40) } };
    if (path === '/user') return { login: 'github-actions[bot]' };
    if (method === 'GET' && path.startsWith('/repos/acme/widgets/issues/7/comments')) return comments;
    if (method === 'GET' && path.startsWith('/repos/acme/widgets/pulls/7/comments')) return [];
    if (method === 'POST' && path === '/repos/acme/widgets/issues/7/comments') {
      const c = { id: 900 + comments.length, user: { login: 'github-actions[bot]' }, body: body.body, html_url: 'https://github.com/acme/widgets/pull/7#c1' };
      comments.push(c);
      return c;
    }
    if (method === 'PATCH' && path.startsWith('/repos/acme/widgets/issues/comments/')) {
      const c = comments.find((x) => x.id === Number(path.split('/').pop()));
      c.body = body.body;
      return c;
    }
    throw new Error(`unexpected call ${method} ${path}`);
  };
  return { api, comments };
}

function pipelineEnv(r) {
  const file = join(r.dir, '.git', 'event.json');
  writeFileSync(
    file,
    JSON.stringify({
      pull_request: { number: 7, title: 'Fix adding', body: 'addNumbers gave a - b.', base: { ref: 'main' }, head: { repo: { full_name: 'acme/widgets' } } },
      repository: { full_name: 'acme/widgets' },
    }),
  );
  return { GITHUB_EVENT_PATH: file, GITHUB_REPOSITORY: 'acme/widgets', PROOF_PR_AI_KEY_SET: 'true' };
}

const count = (text, part) => text.split(part).length - 1;

test('pipeline: the comment says a test is being written, the posting step runs it, and the next push runs it again without the AI', async () => {
  const r = noTestRepo();
  try {
    const gh = fakeGitHub();
    const penv = pipelineEnv(r);
    await refresh({ cwd: r.dir, base: 'main', api: gh.api, env: penv });
    let body = gh.comments[0].body;
    assert.match(body, /### Proof by a test written by AI\n\n<!-- proof-pr:aitest-section -->\n<!-- proof-pr:aitest-wait -->This pull request has no test of its own, so the AI is writing one now/);
    assert.ok(body.indexOf('### Proof\n') < body.indexOf('### Proof by a test') && body.indexOf('### Proof by a test') < body.indexOf('### Risk'));

    // The AI step: writes the test, runs nothing. The pull request's title is part of what the AI reads.
    const ch = changeOf(r);
    const m = fakeModel({ path: 'tests/add.test.mjs', code: GOOD_TEST, checks: 'addNumbers adds two numbers.' });
    await writeAiTest(r.dir, ch, aiTestPlan(r.dir, ch, {}), { env: { ...env, GITHUB_EVENT_PATH: penv.GITHUB_EVENT_PATH }, fetchImpl: m.fetchImpl });
    assert.match(m.asked[0], /Pull request: Fix adding\naddNumbers gave a - b\./);

    // The posting step: runs it and puts the result where the "being written" text was.
    const done = await aiTestIntoChecks({ cwd: r.dir, pr: 7, base: 'main', api: gh.api, env: penv });
    assert.deepEqual(done, { status: 'updated', verdict: 'fixed' });
    body = gh.comments[0].body;
    assert.match(body, /\*\*Verdict: CHANGED \(test written by AI\)\.\*\*/);
    assert.doesNotMatch(body, /aitest-wait/);
    assert.equal(count(body, '### Proof by a test written by AI'), 1);

    // The next push: no AI. The test from the comment runs again on the new code.
    const first = short(ch.headSha);
    r.write('README.md', 'How to add numbers.\n');
    r.commit('Docs');
    await refresh({ cwd: r.dir, base: 'main', api: gh.api, env: { ...penv, PROOF_PR_AI_KEY_SET: 'false' } });
    body = gh.comments[0].body;
    assert.match(body, new RegExp(`Checked automatically for commit \`${short(changeOf(r).headSha)}\``));
    assert.match(body, /\*\*Verdict: CHANGED \(test written by AI\)\.\*\*/);
    assert.match(body, new RegExp(`for commit \`${first}\`, because this pull request has no test of its own`));
    assert.equal(count(body, '### Proof by a test written by AI'), 1);
    // The test written for the earlier commit is not posted again by the posting step.
    assert.deepEqual(await aiTestIntoChecks({ cwd: r.dir, pr: 7, base: 'main', api: gh.api, env: penv }), { status: 'none' });
  } finally {
    r.cleanup();
  }
});
