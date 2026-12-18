import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { changeSet } from '../scripts/lib/git.mjs';
import { findWeakTests, blank } from '../scripts/lib/weak-tests.mjs';
import { findRisks, riskBlock, DEFAULT_RULES } from '../scripts/lib/rules.mjs';
import { gatherInfo } from '../scripts/lib/info.mjs';

/** A git project: "before" on main, "after" committed on a branch. Returns what the rules found. */
function change(before, after, rules = { ...DEFAULT_RULES, source: 'built-in rules' }) {
  const dir = mkdtempSync(join(tmpdir(), 'proof-pr-weak-'));
  const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  const write = (files) => {
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), text);
    }
    g('add', '-A');
    g('commit', '-q', '--allow-empty', '-m', 'x');
  };
  g('init', '-q', '-b', 'main');
  for (const [k, v] of [['user.email', 'test@example.com'], ['user.name', 'Test'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) g('config', k, v);
  write({ 'README.md': 'x\n', ...before });
  g('checkout', '-q', '-b', 'pr');
  write(after);
  try {
    const ch = changeSet(dir, 'main');
    return { found: findWeakTests(dir, ch, (p) => rules.ignore.some((x) => p.startsWith(x))), risk: findRisks(ch, rules, dir), info: gatherInfo(dir, { base: 'main' }) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const list = (found) => found.map((f) => `${f.file} ${f.why.split(':')[0]}`);

test('JavaScript: tests turned off, "only", checks that always pass, and tests with no checks', () => {
  const { found } = change(
    {},
    {
      'tests/cart.test.js': [
        "import { test, it, expect } from 'vitest';", // 1
        "import { total, add } from '../cart.js';",
        '',
        "test.only('adds up', () => {", // 4
        '  expect(total([1, 2])).toBe(3);',
        '});',
        "it.skip('rounds', () => {", // 7
        '  expect(total([0.1, 0.2])).toBe(0.3);',
        '});',
        "test('always', () => {",
        '  expect(true).toBe(true);', // 11
        '  const r = add(1, 2);',
        '  expect(r).toBe(r);', // 13
        '  expect(add(1, 2)).toEqual(add(1, 2));',
        "  expect('a').toBe('b');",
        "  expect(f(a, b)).toEqual(c);",
        '});',
        "test('only runs it', (t) => {", // 18
        '  total([1]);',
        '});',
        "test('in words', () => {",
        "  const s = 'expect(true).toBe(true) and test.only(';",
        '  // test.skip( in a comment',
        '  expect(s).toContain("x");',
        '});',
        "test('finds the button', () => {",
        "  render(Cart);",
        "  screen.getByText('Pay');",
        '});',
        "test('placeholder');",
        "describe('group', { skip: process.platform === 'win32' }, () => {});",
        "it('closes', function (done) {",
        '  server.close(done);',
        '});',
        "test('menu', async ({ page }) => {",
        '  await testMenu(page);',
        '});',
        "test('types', () => {",
        '  assertType<Cart>({ items: [] });',
        '});',
        "it('does not throw for an empty cart', () => {",
        '  total([]);',
        '});',
        'const same = (a, b) => {',
        '  expect(a).toEqual(b);',
        '};',
        'function compare(a, b) {',
        '  same(total(a), b);',
        '}',
        "test('uses a helper that checks', () => {",
        '  compare([1], 1);',
        '});',
        '',
      ].join('\n'),
      'test/fixtures/sample.test.js': "test('sample', () => {\n  expect(1).toBe(1);\n});\n",
    },
  );
  assert.deepEqual(list(found), [
    'tests/cart.test.js:4 "only" makes the test tool run just this test and skip the others',
    'tests/cart.test.js:7 turns a test off, so it never runs',
    'tests/cart.test.js:11 a check that always passes',
    'tests/cart.test.js:13 a check that always passes',
    'tests/cart.test.js:18 a test with no checks (no expect, assert or similar)',
  ]);
});

test('Python, Go, PHP and Rust', () => {
  const { found } = change(
    {},
    {
      'tests/test_cart.py': [
        'import pytest', // 1
        '',
        '@pytest.mark.skip(reason="later")', // 3
        'def test_later():',
        '    assert total([1]) == 1',
        '',
        '@pytest.mark.skipif(sys.platform == "win32", reason="no")',
        'def test_posix():',
        '    assert total([2]) == 2',
        '',
        '@pytest.mark.xfail(sys.platform == "win32", reason="no")',
        'def test_maybe():',
        '    assert total([3]) == 3',
        '',
        '@pytest.mark.xfail(reason="broken")', // 15
        'def test_broken():',
        '    assert True', // 17
        '',
        'def test_same():',
        '    x = total([1])',
        '    assert x == x, "same"', // 21
        '',
        'def test_nothing():', // 23
        '    """assert in words only"""',
        '    total([1])',
        '',
        'class TestCart:',
        '    def test_raises(self):',
        '        with pytest.raises(ValueError):',
        '            total(None)',
        '',
        'def test_long_signature(',
        '    app,',
        ') -> None:',
        '    _check_total(app)',
        '',
      ].join('\n'),
      'cart_test.go': [
        'package cart', // 1
        '',
        'func TestNothing(t *testing.T) {', // 3
        '\tTotal([]int{1})',
        '}',
        '',
        'func TestTotal(t *testing.T) {',
        '\tif got := Total([]int{1, 2}); got != 3 {',
        '\t\tt.Errorf("got %d", got)',
        '\t}',
        '}',
        '',
        'func TestHelper(t *testing.T) {',
        '\t_, err := run("one")',
        '\tnoArgs(err, t, "one")',
        '}',
        '',
      ].join('\n'),
      'tests/Feature/CartTest.php': [
        '<?php', // 1
        'class CartTest extends TestCase {',
        '    public function test_home_page(): void {',
        "        $this->get('/')->assertOk();",
        '    }',
        '    public function test_visits(): void {', // 6
        "        $this->get('/cart');",
        '    }',
        '    public function test_true(): void {',
        '        $this->assertTrue(true);', // 10
        '    }',
        '}',
        "it('adds', function () {",
        '    expect(1)->toBe(1);', // 14
        '});',
        "it('later', function () {",
        '    expect(total([1]))->toBe(1);',
        "})->skip('needs a database');", // 18
        '    public function test_serialized(): void {',
        "        $this->test_middleware('abc', true);",
        '    }',
        '',
      ].join('\n'),
      'tests/cart.rs': [
        '#[test]', // 1
        'fn adds() {',
        '    assert_eq!(total(&[1, 2]), 3);',
        '}',
        '#[test]', // 5
        '#[ignore]', // 6
        'fn nothing() {',
        '    let _ = total(&[1]);',
        '}',
        '#[test]',
        'fn yes() {',
        '    assert!(true);', // 12
        '}',
        '#[test]',
        'fn raw() {',
        '    let s = r#"{"a":"}"#;',
        '    test_parse_ok(vec![(s, 1)]);',
        '}',
        '',
      ].join('\n'),
    },
  );
  assert.deepEqual(list(found), [
    'cart_test.go:3 a test with no checks (no expect, assert or similar)',
    'tests/Feature/CartTest.php:6 a test with no checks (no expect, assert or similar)',
    'tests/Feature/CartTest.php:10 a check that always passes',
    'tests/Feature/CartTest.php:14 a check that always passes',
    'tests/Feature/CartTest.php:18 turns a test off, so it never runs',
    'tests/cart.rs:5 a test with no checks (no expect, assert or similar)',
    'tests/cart.rs:6 turns a test off, so it never runs',
    'tests/cart.rs:12 a check that always passes',
    'tests/test_cart.py:3 turns a test off, so it never runs',
    'tests/test_cart.py:15 marks a test as expected to fail, so its failure no longer shows',
    'tests/test_cart.py:17 a check that always passes',
    'tests/test_cart.py:21 a check that always passes',
    'tests/test_cart.py:23 a test with no checks (no expect, assert or similar)',
  ]);
});

test('checks removed from a test that was there before are counted; changed and old tests are not blamed', () => {
  const before = [
    "import test from 'node:test';",
    "import assert from 'node:assert';",
    '',
    "test('totals', () => {",
    '  assert.equal(total([1, 2]), 3);',
    '  assert.equal(total([]), 0);',
    '  assert.equal(total([-1]), -1);',
    '});',
    "test('old and weak', () => {",
    '  assert.ok(true);',
    '});',
    "test('renamed', () => {",
    '  total([1]);',
    '});',
    "test('removed as a whole', () => {",
    '  assert.equal(total([5]), 5);',
    '});',
    '',
  ].join('\n');
  const after = before
    .replace('  assert.equal(total([]), 0);\n  assert.equal(total([-1]), -1);\n', '')
    .replace('assert.equal(total([1, 2]), 3)', 'assert.equal(total([1, 2]), 4)')
    .replace("test('renamed'", "test('has a new name'")
    .replace("test('removed as a whole', () => {\n  assert.equal(total([5]), 5);\n});\n", '');
  const { found, risk } = change({ 'tests/total.test.mjs': before }, { 'tests/total.test.mjs': after });
  assert.deepEqual(found, [
    { file: 'tests/total.test.mjs:4', why: '2 fewer checks than before: make sure none was removed just to make the test pass' },
  ]);
  assert.match(riskBlock(risk), /\*\*Tests that may prove less than they seem\*\* \(found by rules\):\n\n- `tests\/total\.test\.mjs:4`: 2 fewer checks than before/);

  // A new test that takes an old test's name, while the old one gets a new name, is not an old test that lost checks.
  const old = "test('plugin', () => {\n  assert.equal(run('a'), 1);\n  assert.equal(run('b'), 2);\n  assert.equal(run('c'), 3);\n});\n";
  const moved = `test('plugin', () => {\n  const out = run('x');\n  assert.equal(out, 9);\n});\n\n${old.replace("'plugin'", "'plugin with sub commands'")}`;
  assert.deepEqual(change({ 'tests/plugin.test.mjs': old }, { 'tests/plugin.test.mjs': moved }).found, []);

  // A helper renamed elsewhere does not blame tests nobody edited, and client.get( is not a call to a helper named get.
  const app = [
    'def test_session(app, client):',
    '    @app.get("/")',
    '    def get():',
    '        assert flask.session.accessed',
    '        return ""',
    '    client.get("/")',
    '',
    'def test_other(client):',
    '    rv = client.get("/x")',
    '    assert rv.status_code == 200',
    '',
  ].join('\n');
  assert.deepEqual(change({ 'tests/test_app.py': app }, { 'tests/test_app.py': app.replace('def get():', 'def do_get():') }).found, []);
});

test('a change with good tests keeps the risk block exactly as before, and ignored paths are skipped', () => {
  const good = { 'tests/a.test.js': "test('adds', () => {\n  expect(add(1, 2)).toBe(3);\n});\n" };
  const { risk, info } = change({}, good);
  assert.deepEqual(risk.tests, []);
  assert.equal(
    riskBlock(risk),
    '<!-- proof-pr:risk -->\n\n**Hard to undo:** the rules found nothing. (The rules only know common patterns, so still read the change.)\n\n<!-- /proof-pr:risk -->',
  );
  assert.equal(info.riskBlock, riskBlock(risk));

  const weak = { 'vendor/lib/tests/x.test.js': 'test.only(() => {});\n' };
  assert.equal(change({}, weak, { ...DEFAULT_RULES, ignore: ['vendor/'], source: 'x' }).found.length, 0);
  assert.equal(change({}, weak).found.length, 1);
});

test('strings and comments are blanked without moving anything', () => {
  const src = 'a("x(y", `t\n${1}`) // c(\nb = \'q\' # z\n';
  const b = blank(src, 'js');
  assert.equal(b.length, src.length);
  assert.equal(b.split('\n').length, src.split('\n').length);
  assert.equal(b, 'a("   ", ` \n    `)      \nb = \' \' # z\n');
  assert.equal(blank('x = """a\n#b""" # c\n', 'py'), 'x = """ \n  """    \n');
  assert.equal(blank("#[Test]\n# note\n", 'php'), '#[Test]\n      \n');
  assert.equal(blank('let s = r#"{"}"#; x', 'rs'), 'let s = r#"   "#; x');
});
