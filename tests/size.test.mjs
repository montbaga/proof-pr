import test from 'node:test';
import assert from 'node:assert/strict';
import { size, stableName, formatBytes, measure } from '../scripts/lib/size.mjs';
import { sizePlan, buildTool } from '../scripts/lib/suggest.mjs';
import { checkNote } from '../scripts/lib/check.mjs';
import { gatherInfo, formatInfo } from '../scripts/lib/info.mjs';
import { changeSet, resolveBase } from '../scripts/lib/git.mjs';
import { makeRepo } from './helpers.mjs';

// A stand-in build: writes dist/ with file names that carry a hash of their content, like real build tools.
// The text is made from a hash chain, so gzip cannot shrink it to nothing.
const BUILD = `import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parts } from './app.mjs';
const text = (n, seed) => { let h = seed, out = ''; while (out.length < n) { h = createHash('sha256').update(h).digest('hex'); out += h; } return out.slice(0, n); };
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 8);
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/assets', { recursive: true });
for (const [name, n] of Object.entries(parts)) {
  const body = 'const x = "' + text(n, name) + '";';
  writeFileSync('dist/assets/' + name + '-' + hash(body) + '.js', body);
  writeFileSync('dist/assets/' + name + '-' + hash(body) + '.js.map', 'map');
}
writeFileSync('dist/assets/style-Ab12Cd34.css', 'body { color: red; }');
writeFileSync('dist/index.html', '<!doctype html><title>Shop</title>');
`;

function sizeRepo() {
  const r = makeRepo();
  r.g('checkout', '-q', 'main');
  r.write('build.mjs', BUILD);
  r.write('app.mjs', 'export const parts = { app: 4000, vendor: 2000 };\n');
  r.write('package.json', JSON.stringify({ scripts: { build: 'node build.mjs' } }));
  r.commit('build');
  r.g('checkout', '-q', 'fix');
  r.g('rebase', '-q', 'main');
  r.write('app.mjs', 'export const parts = { app: 4500, vendor: 2000, chart: 30000 };\n');
  r.commit('Add a chart');
  return r;
}

test('stableName: a built file is matched without its hash', () => {
  const cases = [
    ['assets/index-BxK3a9Zq.js', 'assets/index.js'],
    ['assets/index-D_3k-9aB.js', 'assets/index.js'],
    ['static/js/main.3f2a1b9c.js', 'static/js/main.js'],
    ['static/js/123.abcdef12.chunk.js', 'static/js/123.chunk.js'],
    ['static/chunks/framework-64ad27b21261a9ce.js', 'static/chunks/framework.js'],
    ['static/AbCdEf123456GhIjKl789/_buildManifest.js', 'static/*/_buildManifest.js'],
    ['assets/my-component-a1b2c3d4.css', 'assets/my-component.css'],
    ['assets/react-dom.production.min.js', 'assets/react-dom.production.min.js'],
    ['assets/component.js', 'assets/component.js'],
    ['index.html', 'index.html'],
  ];
  for (const [from, to] of cases) assert.equal(stableName(from), to, from);
});

test('formatBytes', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(-1536), '-1.5 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3.00 MB');
});

test('size: builds the old and the new code, and shows what grew', () => {
  const r = sizeRepo();
  try {
    const res = size(r.dir, { build: 'node build.mjs', out: 'dist', base: 'main' });
    assert.ok(res.change > 10000, `grew by ${res.change}`);
    assert.match(res.headline, /^Download size: grew by \d+\.\d KB \(\+\d+\.\d%\)\.$/);
    assert.ok(res.cleaned);
    const b = res.block;
    assert.match(b, /^<!-- proof-pr:size id=[0-9a-f]{12} -->/);
    assert.match(b, /\| JavaScript \| [\d.]+ KB \| [\d.]+ KB \| \+[\d.]+ KB \|/);
    assert.match(b, /\| Styles \| \d+ B \| \d+ B \| 0 B \|/);
    assert.match(b, /\| `assets\/chart\.js` \(new\) \| - \| [\d.]+ KB \| \+[\d.]+ KB \|/);
    assert.match(b, /\| `assets\/app\.js` \| [\d.]+ KB \| [\d.]+ KB \| \+[\d.]+ (KB|B) \|/, 'the same file with a new hash is matched');
    assert.ok(!b.includes('vendor.js'), 'a file that did not change is not listed');
    assert.ok(!/\| `[^`]*\.map`/.test(b), 'source maps are not counted');
    assert.match(b, /Measured folder: `dist`/);
    assert.match(b, /<sub>Not compressed: [\d.]+ KB before, [\d.]+ KB after\. \d+ files before, \d+ after\.<\/sub>/);
    const one = size(r.dir, { build: `node -e "require('fs').mkdirSync('one');require('fs').writeFileSync('one/a.js','let a = 1;')"`, out: 'one', base: 'main' });
    assert.match(one.block, /1 file before, 1 after\./);

    const note = (block) => `## What changed\n\nA chart.\n\n## Download size\n\n${block}\n`;
    const ok = checkNote(r.dir, note(b), { base: 'main' });
    assert.ok(!ok.errors.some((e) => /Download size/.test(e)), ok.errors.join('\n'));
    const edited = checkNote(r.dir, note(b.replace('(new)', '(old)')), { base: 'main' });
    assert.ok(edited.errors.some((e) => /Download size block [0-9a-f]+ was changed/.test(e)));
  } finally {
    r.cleanup();
  }
});

test('size: a build that fails or makes no folder says so', () => {
  const r = sizeRepo();
  try {
    const none = size(r.dir, { build: 'node build.mjs', out: ['nope', 'gone'], base: 'main' });
    assert.equal(none.headline, 'Download size: could not compare.');
    assert.match(none.block, /made none of these folders: `nope`, `gone`/);

    const failed = size(r.dir, { build: 'node -e "console.log(\'boom\'); process.exit(3)"', out: 'dist', base: 'main' });
    assert.match(failed.block, /Could not measure: the build failed on the old code; the build failed on the new code\./);
    assert.match(failed.block, /<summary>Build on the old code: last lines of output<\/summary>[\s\S]*boom/);

    assert.throws(() => size(r.dir, { build: 'node build.mjs', out: '../outside', base: 'main' }), /must be a folder inside the project/);
    assert.throws(() => size(r.dir, { base: 'main' }), /Say how to build the project/);
  } finally {
    r.cleanup();
  }
});

test('measure: totals by kind, gzip for text, as-is for pictures, links never followed', () => {
  const r = makeRepo();
  try {
    r.write('out/a.js', 'x'.repeat(5000));
    r.write('out/b.png', 'p'.repeat(300));
    r.write('out/a.js.map', 'm'.repeat(9000));
    const m = measure(`${r.dir}/out`);
    assert.equal(m.count, 2);
    assert.equal(m.kinds.js.raw, 5000);
    assert.ok(m.kinds.js.gzip < 200, 'text is counted gzip-compressed');
    assert.equal(m.kinds.media.gzip, 300, 'a picture is sent as it is');
  } finally {
    r.cleanup();
  }
});

test('sizePlan and buildTool: the build and the folder for each tool', () => {
  const r = sizeRepo();
  try {
    const ch = () => changeSet(r.dir, resolveBase(r.dir, 'main'));
    assert.deepEqual(buildTool(r.dir), { build: 'npm run build', out: ['dist', 'build', 'out', 'public/build'], tool: null });
    const tools = [
      ['vite build', 'vite', 'dist'],
      ['next build', 'next', '.next/static'],
      ['nuxi build', 'nuxt', '.output/public'],
      ['react-scripts build', 'react-scripts', 'build'],
      ['astro build', 'astro', 'dist'],
    ];
    for (const [script, tool, out] of tools) {
      r.write('package.json', JSON.stringify({ scripts: { build: script } }));
      const t = buildTool(r.dir);
      assert.equal(t.tool, tool, script);
      assert.equal(t.out[0], out, script);
    }
    // Each copy installs its own packages, instead of the linked node_modules.
    r.write('package.json', JSON.stringify({ scripts: { build: 'vite build' }, devDependencies: { vite: '7' } }));
    r.write('package-lock.json', '{}');
    r.commit('vite');
    assert.deepEqual(sizePlan('auto', r.dir, ch(), { link: ['node_modules'] }), {
      build: 'npm run build',
      out: ['dist', 'build', '.svelte-kit/output/client', 'public/build'],
      setup: 'npm ci',
      link: [],
    });
    assert.deepEqual(sizePlan({ build: 'make web', out: 'web' }, r.dir, ch(), { setup: 'npm ci' }), { build: 'make web', out: ['web'], setup: 'npm ci', link: [] });
    r.write('package.json', JSON.stringify({ scripts: {} }));
    r.commit('no build');
    assert.match(sizePlan('auto', r.dir, ch()).error, /No build command found/);
  } finally {
    r.cleanup();
  }
});

test('info: a change to scripts or styles says how to compare the download size', () => {
  const r = sizeRepo();
  try {
    const text = formatInfo(gatherInfo(r.dir, { base: 'main' }));
    assert.match(text, /This PR can change what browsers download \(app\.mjs, math\.mjs\)\./);
    assert.match(text, /Download size: size {3}\(builds the old and the new code with "npm run build", so it takes a few minutes\)/);
  } finally {
    r.cleanup();
  }
});
