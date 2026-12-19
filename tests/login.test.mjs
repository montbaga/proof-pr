import test from 'node:test';
import assert from 'node:assert/strict';
import { findBrowser } from '../scripts/lib/browser.mjs';
import { shots } from '../scripts/lib/shots.mjs';
import { loginPlan, hideSecrets, LOGIN_PAGE } from '../scripts/lib/login.mjs';
import { shotPlan } from '../scripts/lib/suggest.mjs';
import { makeRepo, freePort } from './helpers.mjs';

test('the "login" setting: the user, a password from a secret, or fields of its own; never a password in an error', () => {
  const env = { PROOF_PR_LOGIN_PASSWORD: 'right-horse', MY_PASS: 'other-secret' };
  const plain = loginPlan({ user: 'test@example.com' }, env);
  assert.equal(plain.page, '/login');
  assert.deepEqual(plain.fields.map((f) => [f.label, f.value]), [
    ['field for the user name or email', 'test@example.com'],
    ['password field', 'right-horse'],
  ]);
  assert.equal(plain.fields[0].find[0], 'input[type=email]');
  assert.deepEqual(loginPlan({ page: 'users/sign_in', user: 'a@example.com', password: '$MY_PASS' }, env).fields[1].value, 'other-secret');
  assert.equal(loginPlan({ page: 'users/sign_in', user: 'x' }, env).page, '/users/sign_in');

  const own = loginPlan({ page: '/enter', fill: { '#name': 'tester', '#code': '${MY_PASS}' }, click: '#go' }, env);
  assert.deepEqual(own.fields.map((f) => [f.find, f.value]), [[['#name'], 'tester'], [['#code'], 'other-secret']]);
  assert.equal(own.click, '#go');

  assert.equal(loginPlan(undefined, env), null);
  assert.match(loginPlan({ user: 'x' }, {}).error, /The password comes from PROOF_PR_LOGIN_PASSWORD, which is not set\. Add it as a secret/);
  assert.match(loginPlan({ user: 'x' }, { PROOF_PR_LOGIN_PASSWORD: '$(PROOF_PR_LOGIN_PASSWORD)' }).error, /not set/, 'Azure Pipelines: a secret that is not there');
  assert.match(loginPlan({ page: '/login' }, env).error, /needs "user"/);
  assert.equal(hideSecrets('typed right-horse into it', plain.secrets), 'typed [hidden] into it');

  for (const p of ['/login', '/users/sign_in', '/auth/callback', '/password/reset', '/signup']) assert.ok(LOGIN_PAGE.test(p), p);
  for (const p of ['/dashboard', '/', '/blog/logs', '/authors']) assert.ok(!LOGIN_PAGE.test(p), p);
});

test('a Laravel app that logs in gets its seed data, where its test user is', () => {
  const r = makeRepo();
  try {
    r.write('composer.json', JSON.stringify({ require: { 'laravel/framework': '^12.0' }, 'require-dev': { 'phpunit/phpunit': '^11' } }));
    r.write('artisan', '');
    r.write('routes/web.php', "<?php\nRoute::get('/dashboard', fn () => view('dashboard'));\n");
    r.write('resources/views/dashboard.blade.php', '<h1>Hi</h1>\n');
    r.commit('app');
    const ch = { baseSha: r.g('rev-parse', 'main').trim(), headSha: r.g('rev-parse', 'HEAD').trim(), files: [{ path: 'resources/views/dashboard.blade.php', status: 'A' }] };
    const seeded = shotPlan('auto', r.dir, ch, { seed: true }).list[0];
    assert.match(seeded.setup, /php artisan migrate --force --no-interaction --seed$/);
    assert.match(shotPlan('auto', r.dir, ch, {}).list[0].setup, /--no-interaction$/);
  } finally {
    r.cleanup();
  }
});

// A tiny app: /dashboard needs a login; /login checks the test user and gives a cookie.
const app = (title) => `import { createServer } from 'node:http';
const page = (body) => '<!doctype html><html><body style="margin:0;font:20px sans-serif">' + body + '</body></html>';
createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const html = (body) => { res.setHeader('content-type', 'text/html'); res.end(page(body)); };
  if (url.pathname === '/login' && req.method === 'POST') {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      const f = new URLSearchParams(data);
      const ok = f.get('email') === 'test@example.com' && f.get('password') === 'right-horse';
      res.writeHead(302, ok ? { location: '/dashboard', 'set-cookie': 'session=ok; Path=/' } : { location: '/login?wrong' });
      res.end();
    });
    return;
  }
  if (url.pathname === '/login') return html('<form method="post" action="/login" style="margin:20px"><input type="email" name="email"><input type="password" name="password"><button>Log in</button></form>');
  if (url.pathname === '/dashboard') {
    if (!/session=ok/.test(req.headers.cookie ?? '')) { res.writeHead(302, { location: '/login' }); return res.end(); }
    return html('<h1 style="margin:20px;color:${title.color}">${title.text}</h1><p style="margin:20px">Your orders</p>');
  }
  res.statusCode = 404;
  res.end('not found');
}).listen(Number(process.env.PORT), '127.0.0.1');
`;

const browser = findBrowser();

test('pages behind a login: the comment says so, and with a test user proof-pr logs in on each copy first', { skip: !browser && 'no Chrome or Edge on this computer' }, async () => {
  const r = makeRepo();
  try {
    r.g('checkout', '-q', 'main');
    r.write('server.mjs', app({ color: 'black', text: 'Dashboard' }));
    r.commit('app');
    r.g('checkout', '-q', 'fix');
    r.g('merge', '-q', '--no-edit', 'main');
    r.write('server.mjs', app({ color: 'crimson', text: 'Your dashboard' }));
    r.commit('new title');
    const base = { serve: 'node server.mjs', page: ['/dashboard'], base: 'main' };

    const locked = await shots(r.dir, { ...base, port: await freePort(), login: null, env: {} });
    assert.deepEqual(locked.loginWall, ['/dashboard']);
    assert.match(
      locked.block,
      /🔒 \*\*A page showed a login form instead of the page:\*\* `\/dashboard`\. proof-pr only saw the login screen\. To photograph it, give proof-pr a test user: add `"login"` to `\.proof-pr\.json` \(\[how\]\(https:\/\/github\.com\/montbaga\/proof-pr#pages-behind-a-login\)\)\./,
    );
    assert.match(locked.block, /No visible change\./, 'both copies showed the same login form');

    const env = { PROOF_PR_LOGIN_PASSWORD: 'right-horse' };
    const seen = await shots(r.dir, { ...base, port: await freePort(), login: { page: '/login', user: 'test@example.com' }, env });
    assert.deepEqual(seen.loginWall, []);
    assert.match(seen.block, /- Logged in on `\/login` first, in a browser session of its own for the old and for the new code/);
    assert.match(seen.block, /\d+ areas? changed/);
    assert.doesNotMatch(seen.block, /🔒/);

    const wrong = await shots(r.dir, { ...base, port: await freePort(), login: { page: '/login', user: 'test@example.com' }, env: { PROOF_PR_LOGIN_PASSWORD: 'wrong-horse' } });
    assert.match(wrong.block, /Could not take either picture \(old: proof-pr could not log in: After logging in, the page still shows the login form\. Check the user and password/);
    assert.doesNotMatch(wrong.block, /wrong-horse|right-horse/);
  } finally {
    r.cleanup();
  }
});
