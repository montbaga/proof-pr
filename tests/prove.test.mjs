import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prove, failingTests } from '../scripts/lib/prove.mjs';
import { openWorktrees } from '../scripts/lib/worktrees.mjs';
import { changeSet, resolveBase } from '../scripts/lib/git.mjs';
import { makeRepo } from './helpers.mjs';

test('the new test fails on the old code and passes on the new code: FIXED', () => {
  const r = makeRepo();
  try {
    const p = prove(r.dir, { test: 'node --test tests/math.test.mjs', base: 'main' });
    assert.equal(p.verdict, 'fixed');
    assert.equal(p.weak, false);
    assert.deepEqual(p.brought, ['tests/math.test.mjs']);
    assert.match(p.block, /\| Before \| `main` at `[0-9a-f]{7}` \| ❌ Failed \(exit 1/);
    assert.match(p.block, /\| After \| this PR at `[0-9a-f]{7}` \| ✅ Passed/);
    assert.match(p.block, /- Failing on the old code \(1\): `adds`/);
    assert.doesNotMatch(p.block, /Failing with this PR/);
    assert.match(p.block, /^<!-- proof-pr:proof id=[0-9a-f]{12} -->\n\n\*\*Verdict: FIXED\.\*\* The test fails on the old code and passes with this PR\.\n/);
    assert.match(p.block, /<!-- \/proof-pr:proof -->$/);
    // Temporary folders never show up in the note.
    assert.doesNotMatch(p.block, /proof-pr-[A-Za-z0-9]{6}/);
    // Everything is cleaned up.
    assert.equal(p.cleaned, true);
    assert.equal(existsSync(p.tmp), false);
    assert.equal(r.g('worktree', 'list').trim().split('\n').length, 1);
    // The run is recorded, so check can tell a real proof from a typed one.
    const rec = JSON.parse(readFileSync(join(r.dir, '.git', 'proof-pr', 'proofs', `${p.id}.json`), 'utf8'));
    assert.equal(rec.verdict, 'fixed');
  } finally {
    r.cleanup();
  }
});

test('temporary folders are hidden in every form tools print them: plain, with /, with doubled \\, and in file:// links', () => {
  const r = makeRepo();
  const wt = openWorktrees(r.dir, changeSet(r.dir, resolveBase(r.dir, 'main')), {});
  try {
    const dir = wt.sides.before.dir;
    const file = join(dir, 'tests', 'math.test.mjs');
    const text = [file, file.replace(/\\/g, '/'), file.replace(/\\/g, '\\\\'), pathToFileURL(file).href].join('\n');
    const out = wt.clean(text);
    assert.doesNotMatch(out, /proof-pr-[A-Za-z0-9]{6}/, out);
  } finally {
    wt.close({});
    r.cleanup();
  }
});

test('a test that passes on both sides is STILL PASSES, not proof', () => {
  const r = makeRepo();
  try {
    const p = prove(r.dir, { test: 'node --test tests/basic.test.mjs', base: 'main', noBringTests: true });
    assert.equal(p.verdict, 'still-passes');
    assert.match(p.meaning, /does not prove/);
  } finally {
    r.cleanup();
  }
});

test('a PR that breaks a passing test is BROKEN', () => {
  const r = makeRepo();
  try {
    r.write('tests/basic.test.mjs', "import test from 'node:test';\nimport assert from 'node:assert';\n\ntest('now false', () => assert.ok(false));\n");
    r.commit('break it');
    const p = prove(r.dir, { test: 'node --test tests/basic.test.mjs', base: 'main', noBringTests: true });
    assert.equal(p.verdict, 'broken');
  } finally {
    r.cleanup();
  }
});

test('failing only because a new file is missing is marked as weaker proof', () => {
  const r = makeRepo();
  try {
    r.write('feature.mjs', 'export const answer = () => 42;\n');
    r.write(
      'tests/feature.test.mjs',
      "import test from 'node:test';\nimport assert from 'node:assert';\nimport { answer } from '../feature.mjs';\n\ntest('answers', () => assert.equal(answer(), 42));\n",
    );
    r.commit('add feature');
    const p = prove(r.dir, { test: 'node --test tests/feature.test.mjs', base: 'main' });
    assert.equal(p.verdict, 'fixed');
    assert.equal(p.weak, true);
    assert.match(p.block, /weaker proof/);
  } finally {
    r.cleanup();
  }
});

test('--link reuses a folder without ever deleting the real one, and secrets in output are hidden', () => {
  const r = makeRepo();
  try {
    r.write('.gitignore', 'deps/\n');
    r.write(
      'uses-deps.mjs',
      "import { readFileSync } from 'node:fs';\nconsole.log(readFileSync('deps/info.txt', 'utf8'));\nconsole.log('token ghp_' + 'a'.repeat(36));\n",
    );
    r.commit('use deps');
    r.write('deps/info.txt', 'hello from deps');
    const p = prove(r.dir, { test: 'node uses-deps.mjs', base: 'main', link: ['deps'], noBringTests: true });
    assert.deepEqual(p.linked, ['deps']);
    assert.match(p.block, /hello from deps/);
    assert.match(p.block, /token \[hidden\]/);
    assert.doesNotMatch(p.block, /ghp_a{10}/);
    assert.equal(readFileSync(join(r.dir, 'deps', 'info.txt'), 'utf8'), 'hello from deps');
    assert.equal(existsSync(p.tmp), false);
  } finally {
    r.cleanup();
  }
});

test('failing test names are found in the output of common test tools', () => {
  const out = [
    'not ok 3 - the hero says hello',
    '  not ok 1 - nested case # TODO later',
    '✖ adds two numbers (1.2ms)',
    '✖ failing tests:',
    '✖ adds two numbers (1.2ms)',
    '  ✕ renders the card (12 ms)',
    'FAILED tests/test_api.py::test_login - AssertionError',
    '--- FAIL: TestStore (0.00s)',
    'ok 4 - this one passed',
    // php artisan test (Laravel) and Pest, as printed by Laravel 13, colours removed
    '   FAIL  Tests\\Unit\\MathTest',
    '  ⨯ two plus two',
    '   FAILED  Tests\\Unit\\MathTest > two plus two                                   ',
    // PHPUnit 12
    'There was 1 failure:',
    '1) Tests\\Unit\\CartTest::test_total with data set #0 (2, 3)',
    // Laravel cuts long names to the terminal's width; the ⨯ line has the whole name.
    '   FAIL  Tests\\Unit\\PriceTest',
    '  ⨯ a ten percent discount takes ten percent off                                 0.02s',
    '   FAILED  Tests\\Unit\\PriceTest > a ten percent discount takes ten percent of…   ',
  ].join('\n');
  assert.deepEqual(failingTests(out), [
    'the hero says hello',
    'nested case',
    'adds two numbers',
    'renders the card',
    'tests/test_api.py::test_login',
    'TestStore',
    'Tests\\Unit\\MathTest > two plus two',
    'Tests\\Unit\\CartTest::test_total',
    'Tests\\Unit\\PriceTest > a ten percent discount takes ten percent off',
  ]);
});

test('"auto" runs only the tests linked to the change, not the whole suite', () => {
  const r = makeRepo();
  try {
    r.g('checkout', '-q', 'main');
    r.write('package.json', JSON.stringify({ scripts: { test: 'node --test "tests/*.test.mjs"' } }));
    r.write('tests/unrelated.test.mjs', "import test from 'node:test';\ntest('never run here', () => { throw new Error('the whole suite ran'); });\n");
    r.commit('settings and an unrelated test');
    r.g('checkout', '-q', 'fix');
    r.g('merge', '-q', '--no-edit', 'main');
    const p = prove(r.dir, { test: 'auto', base: 'main' });
    assert.equal(p.record.command, 'node --test tests/math.test.mjs');
    assert.equal(p.verdict, 'fixed');
    assert.match(p.block, /picked by proof-pr: only the tests linked to this change/);

    r.g('checkout', '-q', '-b', 'docs-only', 'main');
    r.write('NOTES.txt', 'just words\n');
    r.commit('docs');
    assert.throws(() => prove(r.dir, { test: 'auto', base: 'main' }), /No test is linked to this change/);
  } finally {
    r.cleanup();
  }
});

test('refuses when there is nothing to prove', () => {
  const r = makeRepo();
  try {
    r.g('checkout', '-q', 'main');
    assert.throws(() => prove(r.dir, { test: 'node -v', base: 'main' }), /Nothing to prove/);
  } finally {
    r.cleanup();
  }
});

test('renamed and deleted test files are removed from the old code too', () => {
  const r = makeRepo();
  try {
    r.g('checkout', '-q', 'main');
    r.write('tests/old.test.mjs', "import test from 'node:test';\ntest('fails', () => { throw new Error('ghost'); });\n");
    r.commit('old broken test');
    r.g('checkout', '-q', '-b', 'rename-only', 'main');
    r.g('mv', 'tests/old.test.mjs', 'tests/renamed.test.mjs');
    r.write('tests/renamed.test.mjs', "import test from 'node:test';\ntest('ok', () => {});\n");
    r.commit('rename test');
    const p = prove(r.dir, { test: 'node --test "tests/*.test.mjs"', base: 'main' });
    assert.equal(p.verdict, 'still-passes');
    assert.doesNotMatch(p.block, /ghost/);
  } finally {
    r.cleanup();
  }
});

test('early TAP failures are kept in the output even when dozens of passing tests follow', () => {
  const r = makeRepo();
  try {
    const tap = [
      'TAP version 13',
      'not ok 1 - math adds',
      '  ---',
      "  error: 'expected 5, got -1'",
      '  ...',
      ...Array.from({ length: 45 }, (_, i) => `ok ${i + 2} - passing case ${i + 2}`),
      '1..46',
      '# tests 46',
      '# pass 45',
      '# fail 1',
    ];
    r.write('runner.mjs', `import { addNumbers } from './math.mjs';\nif (addNumbers(2, 3) !== 5) { console.log(${JSON.stringify(tap.join('\n'))}); process.exit(1); }\nconsole.log('ok');\n`);
    r.commit('tap runner');
    const p = prove(r.dir, { test: 'node runner.mjs', base: 'main', bring: ['runner.mjs'] });
    assert.equal(p.verdict, 'fixed');
    assert.match(p.block, /not ok 1 - math adds/);
    assert.match(p.block, /expected 5, got -1/);
    assert.match(p.block, /# fail 1/);
  } finally {
    r.cleanup();
  }
});
