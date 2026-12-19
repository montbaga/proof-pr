import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api, parseQuestion, compareAnswers, flatten, lastName, changesEveryStart } from '../scripts/lib/api.mjs';
import { apiPlan } from '../scripts/lib/suggest.mjs';
import { checkNote } from '../scripts/lib/check.mjs';
import { gatherInfo, formatInfo } from '../scripts/lib/info.mjs';
import { changeSet, resolveBase } from '../scripts/lib/git.mjs';
import { apiRepo, freePort } from './helpers.mjs';

test('a question is a GET path on the app itself, nothing else', () => {
  assert.equal(parseQuestion('/api/price?item=shoes'), '/api/price?item=shoes');
  assert.equal(parseQuestion('  get /api/cart '), '/api/cart');
  assert.throws(() => parseQuestion('POST /api/cart'), /Only GET questions are asked/);
  assert.throws(() => parseQuestion('DELETE /api/cart'), /Only GET/);
  for (const bad of ['http://example.com/x', '//example.com/x', '/\\example.com', 'api/price', 'GET']) {
    assert.throws(() => parseQuestion(bad), /a path on the app itself|Not a question/, bad);
  }
});

test('answers are compared part by part, by their place in the answer', () => {
  const m = flatten({ price: 90, items: [{ id: 1 }], 'odd key': true, empty: [], none: {} });
  assert.deepEqual([...m.entries()], [
    ['price', '90'],
    ['items[0].id', '1'],
    ['["odd key"]', 'true'],
    ['empty', '[]'],
    ['none', '{}'],
  ]);
  assert.equal(lastName('meta.requestId'), 'requestId');
  assert.equal(lastName('items[2].requestId'), 'requestId');
  assert.equal(lastName('["odd key"]'), 'odd key');
  assert.equal(lastName('items[0]'), 'items');

  assert.equal(changesEveryStart('at', '"2026-12-19T10:00:00.000Z"', '"2026-12-19T10:05:00.000Z"'), true);
  assert.equal(changesEveryStart('id', '"0b8e7f5c-2a8f-4c1e-9b7a-1f2e3d4c5b6a"', '"9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f"'), true);
  assert.equal(changesEveryStart('createdAt', '1766138400000', '1766138700000'), true);
  assert.equal(changesEveryStart('price', '1766138400000', '1766138700000'), false, 'a number is a time only when its name says so');
  assert.equal(changesEveryStart('day', '"2026-12-19"', '"2026-12-20"'), false, 'a date without a time is a real value');
  assert.equal(changesEveryStart('price', '100', '90'), false);
});

test('compareAnswers: status, new and gone, text, ignored and unstable parts', () => {
  const ask = (status, body, type = 'application/json') => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { status, type, text, json: typeof body === 'string' ? undefined : body, hash: text };
  };
  const twice = (a) => [a, a];

  const price = compareAnswers(twice(ask(200, { price: 100, updatedAt: 'x' })), twice(ask(200, { price: 90, updatedAt: 'y' })), { ignore: ['$.updatedAt'] });
  assert.equal(price.result, 'changed');
  assert.deepEqual(price.parts, [{ path: 'price', before: '100', after: '90' }]);
  assert.deepEqual([...price.ignored], ['updatedAt']);

  assert.equal(compareAnswers(twice(ask(404, 'not found', 'text/plain')), twice(ask(200, { ok: true }))).result, 'new');
  assert.equal(compareAnswers(twice(ask(200, { ok: true })), twice(ask(404, 'not found', 'text/plain'))).result, 'gone');

  const broke = compareAnswers(twice(ask(200, { ok: true })), twice(ask(500, 'boom', 'text/plain')));
  assert.equal(broke.result, 'changed');
  assert.deepEqual(broke.parts[0], { path: '(status)', before: '200', after: '500' });

  const text = compareAnswers(twice(ask(200, 'a\nb\nc', 'text/plain')), twice(ask(200, 'a\nB\nc', 'text/plain')));
  assert.deepEqual(text.parts, [{ path: 'line 2', before: 'b', after: 'B' }]);
  // A long line is shown from just before the change, not from its start (found on a real page).
  const start = `<p>${'Paste an address. '.repeat(6)}Agent Customs runs `;
  const page = compareAnswers(twice(ask(200, `${start}my test bed check now.</p>`, 'text/html')), twice(ask(200, `${start}five checks now.</p>`, 'text/html')));
  assert.deepEqual(page.parts, [{ path: 'line 1', before: '... Agent Customs runs my test bed check now.</p>', after: '... Agent Customs runs five checks now.</p>' }]);

  // A part that differs between two asks of the same code is not compared.
  const noisy = compareAnswers([ask(200, { n: 1, price: 5 }), ask(200, { n: 2, price: 5 })], [ask(200, { n: 3, price: 5 }), ask(200, { n: 4, price: 5 })]);
  assert.equal(noisy.result, 'same');
  assert.deepEqual([...noisy.unstable], ['n']);

  const failed = compareAnswers({ error: 'the app did not start on the old code' }, twice(ask(200, {})));
  assert.equal(failed.result, 'error');
  assert.match(failed.note, /old code: the app did not start/);
});

test('api: starts the old and the new app, asks twice, and shows only what really changed', async () => {
  const r = apiRepo();
  try {
    const port = await freePort();
    const res = await api(r.dir, { ask: ['/api/price?item=shoes', 'GET /api/cart', '/api/new'], serve: 'node server.mjs', port, base: 'main' });
    assert.equal(res.changed, 2);
    assert.equal(res.headline, 'API answers: 2 of 3 changed.');
    assert.ok(res.cleaned, 'the temporary copies are removed');
    const b = res.block;
    assert.match(b, /^<!-- proof-pr:api id=[0-9a-f]{12} -->/);
    assert.ok(b.includes('| `GET /api/price?item=shoes` | 200 | 200 | **Changed** (1 part) |'));
    assert.ok(b.includes('| `price` | `100` | `90` |'));
    assert.ok(b.includes('| `GET /api/cart` | 200 | 200 | Same |'));
    assert.ok(b.includes('| `GET /api/new` | 404 | 200 | **New** |'));
    assert.ok(b.includes('`GET /api/new`: not found on the old code, answers on the new code.'));
    assert.match(b, /Not compared, because they change on every ask or every start \(like times and IDs\): .*`at`/);
    assert.ok(b.includes('`requestId`'));
    // Each copy starts from zero and gets the same questions in the same order, so the counter is equal: not a change.
    assert.ok(!b.includes('`count`'));
    assert.ok(!/\| `at` \|/.test(b), 'the time is not shown as a change');
    assert.ok(b.includes(`Started with \`node server.mjs\` on port ${port}`));

    // The block is checked like the proof: it must be pasted as it was made.
    const note = (block) => `## What changed\n\nCheaper shoes.\n\n## API answers\n\n${block}\n`;
    const ok = checkNote(r.dir, note(b), { base: 'main' });
    assert.ok(!ok.errors.some((e) => /API answers/.test(e)), ok.errors.join('\n'));
    const edited = checkNote(r.dir, note(b.replace('`90`', '`80`')), { base: 'main' });
    assert.ok(edited.errors.some((e) => /API answers block [0-9a-f]+ was changed/.test(e)));
    const made = checkNote(r.dir, note(b.replace(/id=[0-9a-f]+/, 'id=000000000000')), { base: 'main' });
    assert.ok(made.errors.some((e) => /was not made by "api" on this computer/.test(e)));
  } finally {
    r.cleanup();
  }
});

test('api: an app that does not start says so, for each question', async () => {
  const r = apiRepo();
  try {
    const res = await api(r.dir, { ask: ['/api/cart'], serve: 'node missing.mjs', port: await freePort(), base: 'main' });
    assert.equal(res.headline, 'API answers: could not compare.');
    assert.match(res.block, /\| `GET \/api\/cart` \| no answer \| no answer \| Could not ask \|/);
    assert.match(res.block, /the app did not start on the old code \(The server command stopped before it answered/);
  } finally {
    r.cleanup();
  }
});

test('api: refuses anything but GET, and needs a way to start the app', async () => {
  const r = apiRepo();
  try {
    await assert.rejects(api(r.dir, { ask: ['POST /api/cart'], serve: 'node server.mjs', port: 3000, base: 'main' }), /Only GET/);
    await assert.rejects(api(r.dir, { ask: ['/api/cart'], base: 'main' }), /Say how to start the app/);
    await assert.rejects(api(r.dir, { serve: 'node server.mjs', base: 'main' }), /Say which questions to ask/);
  } finally {
    r.cleanup();
  }
});

test('apiPlan: questions from the setting, and how to start the app', () => {
  const r = apiRepo();
  try {
    const ch = changeSet(r.dir, resolveBase(r.dir, 'main'));
    assert.match(apiPlan(['/api/cart'], r.dir, ch).error, /does not know how to start this app/);
    assert.match(apiPlan({}, r.dir, ch).error, /No questions to ask/);
    const p = apiPlan({ ask: ['/api/cart'], serve: 'node server.mjs', port: 4000, ignore: 'updatedAt' }, r.dir, ch, { setup: 'npm ci', link: ['node_modules'] });
    assert.deepEqual(p, { ask: ['/api/cart'], ignore: ['updatedAt'], serve: 'node server.mjs', port: 4000, setup: 'npm ci', link: ['node_modules'] });

    // A Next.js app: its dev server, and its own packages in each copy.
    r.write('package.json', JSON.stringify({ scripts: { dev: 'next dev' }, dependencies: { next: '15' } }));
    r.write('package-lock.json', '{}');
    r.commit('next');
    const next = apiPlan('/api/cart', r.dir, changeSet(r.dir, resolveBase(r.dir, 'main')), { link: ['node_modules'] });
    assert.deepEqual(next, { ask: ['/api/cart'], ignore: [], serve: 'npm run dev', port: 3000, link: [], setup: 'npm ci' });
  } finally {
    r.cleanup();
  }
});

test('info: a change to API code says how to compare the answers', () => {
  const r = apiRepo();
  try {
    r.write('routes/api.mjs', 'export const price = 90;\n');
    r.commit('route');
    let text = formatInfo(gatherInfo(r.dir, { base: 'main' }));
    assert.match(text, /This PR changes API code \(routes\/api\.mjs, server\.mjs\)\./);
    assert.match(text, /API answers: api --ask "\/a\/path\/to\/ask"/);
    r.write('.proof-pr.json', JSON.stringify({ api: { ask: ['/api/price', '/api/cart'], serve: 'node server.mjs', port: 3000 } }));
    r.commit('settings');
    text = formatInfo(gatherInfo(r.dir, { base: 'main' }));
    assert.match(text, /API answers: api {3}\(asks the 2 questions in \.proof-pr\.json\)/);
  } finally {
    r.cleanup();
  }
});

test('a plain folder that is not a project gives a clear error', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'proof-pr-none-'));
  try {
    await assert.rejects(api(dir, { ask: ['/x'], serve: 'node x.mjs', port: 3000 }), /git/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
