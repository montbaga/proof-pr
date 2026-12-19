import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { changeSet } from '../scripts/lib/git.mjs';
import { findReach, functionsIn } from '../scripts/lib/reach.mjs';
import { findRisks, riskBlock, DEFAULT_RULES } from '../scripts/lib/rules.mjs';

/** A git project: "before" on main, "after" on a branch (null deletes a file). Returns what the rules found. */
function change(before, after) {
  const dir = mkdtempSync(join(tmpdir(), 'proof-pr-reach-'));
  const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  const write = (files) => {
    for (const [f, text] of Object.entries(files)) {
      if (text === null) {
        rmSync(join(dir, f));
        continue;
      }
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
    const rules = { ...DEFAULT_RULES, source: 'built-in rules' };
    return { found: findReach(dir, ch), risk: findRisks(ch, rules, dir) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const shop = {
  'src/price.js': 'export function applyDiscount(total, percent) {\n  return total - (total * percent) / 100;\n}\n\nexport const roundCents = (n) => Math.round(n * 100) / 100;\n',
  'src/cart.js': "import { applyDiscount } from './price.js';\n\nexport function cartTotal(items) {\n  return applyDiscount(items.reduce((a, b) => a + b, 0), 10);\n}\n",
  'src/checkout.js': "import { applyDiscount, roundCents } from './price.js';\n\nexport const pay = (t) => roundCents(applyDiscount(t, 5));\n",
};

test('a changed function: the other files that use it, whether a test does, and a changed way of calling it', () => {
  const { found, risk } = change(shop, {
    'src/price.js': shop['src/price.js'].replace('applyDiscount(total, percent)', 'applyDiscount(total, percent, cap = Infinity)').replace('return total -', 'return total - Math.min(cap,'),
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].file, 'src/price.js:1');
  assert.equal(
    found[0].why,
    '`applyDiscount` changed, including how it is called, and 2 other files use it (src/cart.js:4, src/checkout.js:3). No test uses it.',
  );
  assert.match(riskBlock(risk), /\*\*Other code that uses what changed\*\* \(found by rules\):\n\n- `src\/price\.js:1`: `applyDiscount` changed/);
});

test('only the inside of a function changed: no word about how it is called; a test that uses it is named', () => {
  const { found } = change(
    { ...shop, 'tests/price.test.js': "import { applyDiscount } from '../src/price.js';\n" },
    { 'src/price.js': shop['src/price.js'].replace('(total * percent) / 100', '(total * percent) / 100.0') },
  );
  assert.equal(found.length, 1);
  assert.equal(found[0].file, 'src/price.js:2');
  assert.match(found[0].why, /^`applyDiscount` changed, and 2 other files use it \(.*\)\. A test uses it too\.$/);
});

test('a removed function that other files still use is listed first, as something that may break', () => {
  const { found } = change(shop, {
    'src/price.js': 'export const roundCents = (n) => Math.round(n * 100) / 100 + 0;\n',
  });
  assert.equal(found[0].file, 'src/price.js');
  assert.equal(found[0].why, '`applyDiscount` was removed or renamed, but 2 files still use it (src/cart.js:4, src/checkout.js:3): they may break');
  assert.match(found[1].why, /^`roundCents` changed, and 1 other file uses it \(src\/checkout\.js:3\)\. No test uses it\.$/);
});

test('a function moved to another file, a function only its own file uses, and common names are not listed', () => {
  const moved = change(shop, {
    'src/price.js': shop['src/price.js'].split('\n\n')[1],
    'src/discount.js': shop['src/price.js'].split('\n\n')[0],
  });
  assert.deepEqual(moved.found.map((f) => f.name), []);

  const own = change(
    { 'src/util.js': 'function helperOnly(a) {\n  return a;\n}\nexport function get(a) {\n  return helperOnly(a);\n}\n', 'src/a.js': "import { get } from './util.js';\nget(1);\n" },
    { 'src/util.js': 'function helperOnly(a) {\n  return a + 1;\n}\nexport function get(a) {\n  return helperOnly(a) + 1;\n}\n' },
  );
  assert.deepEqual(own.found, []);
});

test('copies of the code with the same function: only files that import the changed copy count', () => {
  const copy = (dir) => ({
    [`${dir}/price.js`]: shop['src/price.js'],
    [`${dir}/cart.js`]: shop['src/cart.js'],
  });
  const before = { ...copy('site'), ...copy('extension'), ...copy('practice'), 'site/pay.mjs': "import { applyDiscount } from './price';\nexport const pay = (t) => applyDiscount(t, 5);\n" };
  const { found } = change(before, { 'site/price.js': shop['src/price.js'].replace('return total -', 'return 0 + total -') });
  const discount = found.find((f) => f.name === 'applyDiscount');
  assert.match(discount.why, /^`applyDiscount` changed, and 2 other files use it \(site\/cart\.js:\d+, site\/pay\.mjs:\d+\)\./);
});

test('a deleted file: the functions in it that other files still use', () => {
  const { found } = change(shop, { 'src/price.js': null });
  assert.deepEqual(found.map((f) => f.name).sort(), ['applyDiscount', 'roundCents']);
  assert.ok(found.every((f) => f.removed && /may break$/.test(f.why)));
});

test('Python and Go functions, and functions found in each language', () => {
  const py = change(
    { 'shop/prices.py': 'def unit_price(item):\n    return item.price\n\n\ndef other():\n    pass\n', 'shop/orders.py': 'from shop.prices import unit_price\n\nprint(unit_price(x))\n' },
    { 'shop/prices.py': 'def unit_price(item, qty=1):\n    return item.price * qty\n\n\ndef other():\n    pass\n' },
  );
  assert.equal(py.found.length, 1);
  assert.match(py.found[0].why, /^`unit_price` changed, including how it is called, and 1 other file uses it \(shop\/orders\.py:3\)\./);

  const go = change(
    { 'pkg/tax/tax.go': 'package tax\n\nfunc AddTax(v float64) float64 {\n\treturn v * 1.2\n}\n', 'cmd/main.go': 'package main\n\nfunc run() { _ = tax.AddTax(1) }\n' },
    { 'pkg/tax/tax.go': 'package tax\n\nfunc AddTax(v float64) float64 {\n\treturn v * 1.21\n}\n' },
  );
  assert.match(go.found[0]?.why ?? '', /^`AddTax` changed, and 1 other file uses it \(cmd\/main\.go:3\)/);

  assert.deepEqual(
    functionsIn('export const a = async (x) => {\n  return x;\n};\nconst b = (y) =>\n  y + 1;\nfunction c(z) { return z; }\n', 'js').map((f) => [f.name, f.start, f.end]),
    [['a', 1, 3], ['b', 4, 5], ['c', 6, 6]],
  );
  assert.deepEqual(functionsIn('class A {\n  public function total($a) {\n    return $a;\n  }\n}\n', 'php').map((f) => [f.name, f.start, f.end]), [['total', 2, 4]]);
});
