import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { prove } from '../scripts/lib/prove.mjs';
import { gatherInfo } from '../scripts/lib/info.mjs';

/**
 * A tiny project: on main, addNumbers subtracts (a bug).
 * On branch "fix", addNumbers adds, and a new test checks it.
 */
export function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'proof-pr-fixture-'));
  const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  const write = (path, text) => {
    const f = join(dir, path);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, text);
  };
  const commit = (msg) => {
    g('add', '-A');
    g('commit', '-q', '-m', msg);
  };
  g('init', '-q', '-b', 'main');
  for (const [k, v] of [
    ['user.email', 'test@example.com'],
    ['user.name', 'Test'],
    ['commit.gpgsign', 'false'],
    ['core.autocrlf', 'false'],
  ]) {
    g('config', k, v);
  }
  write('math.mjs', 'export function addNumbers(a, b) {\n  return a - b;\n}\n');
  write('tests/basic.test.mjs', "import test from 'node:test';\nimport assert from 'node:assert';\n\ntest('always true', () => assert.ok(true));\n");
  commit('first');
  g('checkout', '-q', '-b', 'fix');
  write('math.mjs', 'export function addNumbers(a, b) {\n  return a + b;\n}\n');
  write(
    'tests/math.test.mjs',
    "import test from 'node:test';\nimport assert from 'node:assert';\nimport { addNumbers } from '../math.mjs';\n\ntest('adds', () => assert.equal(addNumbers(2, 3), 5));\n",
  );
  commit('Fix addNumbers');
  return { dir, g, write, commit, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A note that should pass every check, built from real prove and info output. */
export function goodNote(r, { extra = '', risk = 'Easy to undo: it is one line in `math.mjs`.' } = {}) {
  const p = prove(r.dir, { test: 'node --test tests/math.test.mjs', base: 'main' });
  const i = gatherInfo(r.dir, { base: 'main' });
  const text = [
    '## What changed',
    '',
    '`addNumbers` subtracted instead of adding.',
    '',
    '```diff',
    ' math.mjs',
    '-  return a - b',
    '+  return a + b',
    '```',
    '',
    '## Proof',
    '',
    p.block,
    '',
    '## Risk',
    '',
    i.riskBlock,
    '',
    risk,
    '',
    '## Where to start reading',
    '',
    '- `math.mjs`: the fix',
    '- `tests/math.test.mjs`: the new test',
    extra,
  ].join('\n');
  return { text, proof: p, info: i };
}

export const freePort = () =>
  new Promise((ok) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

// A tiny API. Every answer also has parts that change on every ask: a time, a new ID, a counter.
const apiServer = (price, extra = '') => `import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
let count = 0;
const json = (res, body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  count++;
  if (url.pathname === '/api/price') return json(res, { item: url.searchParams.get('item'), price: ${price}, at: new Date().toISOString(), requestId: randomUUID(), count });
  if (url.pathname === '/api/cart') return json(res, { items: [{ id: 1, name: 'shoes | red' }], total: 1 });
  ${extra}
  if (url.pathname === '/') return res.end('ok');
  res.statusCode = 404;
  res.end('not found');
}).listen(Number(process.env.PORT), '127.0.0.1');
`;

export function apiRepo() {
  const r = makeRepo();
  r.g('checkout', '-q', 'main');
  r.write('server.mjs', apiServer(100));
  r.commit('API');
  r.g('checkout', '-q', 'fix');
  r.g('rebase', '-q', 'main');
  r.write('server.mjs', apiServer(90, "if (url.pathname === '/api/new') return json(res, { ok: true });"));
  r.commit('Cheaper shoes, and a new question');
  return r;
}
