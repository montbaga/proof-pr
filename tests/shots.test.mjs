import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePng, decodePng, comparePng, cropRows } from '../scripts/lib/png.mjs';
import { resolveInside } from '../scripts/lib/serve.mjs';
import { findBrowser, launchBrowser } from '../scripts/lib/browser.mjs';
import { shots } from '../scripts/lib/shots.mjs';
import { checkNote } from '../scripts/lib/check.mjs';
import { renderNote } from '../scripts/lib/preview.mjs';
import { makeRepo, goodNote } from './helpers.mjs';

function picture(width, height, paint) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y);
      data.set([r, g, b, 255], (y * width + x) * 4);
    }
  }
  return encodePng({ width, height, data });
}

test('pictures survive saving and reading back', () => {
  const png = picture(7, 5, (x, y) => [x * 30, y * 40, 200]);
  const img = decodePng(png);
  assert.equal(img.width, 7);
  assert.equal(img.height, 5);
  assert.deepEqual([...img.data.subarray((2 * 7 + 3) * 4, (2 * 7 + 3) * 4 + 4)], [90, 80, 200, 255]);
});

test('the comparison finds the changed rows, and cropping keeps only those rows', () => {
  const a = picture(20, 40, () => [255, 255, 255]);
  const b = picture(20, 40, (x, y) => (y >= 10 && y < 15 ? [0, 0, 0] : [255, 255, 255]));
  const d = comparePng(a, b);
  assert.equal(d.changed, 20 * 5);
  assert.deepEqual(d.rows, { top: 10, bottom: 14 });
  assert.equal(comparePng(a, a).changed, 0);
  assert.equal(decodePng(cropRows(b, 10, 14)).height, 5);
});

test('the difference picture keeps the page in full colour and draws a red box around each changed area', () => {
  const blue = () => [20, 40, 160];
  const a = picture(300, 200, blue);
  // Two separate changes: a word near the top left, and a button near the bottom right.
  const b = picture(300, 200, (x, y) =>
    (x >= 20 && x < 60 && y >= 20 && y < 30) || (x >= 220 && x < 270 && y >= 150 && y < 170) ? [250, 250, 250] : blue(),
  );
  const d = comparePng(a, b);
  assert.equal(d.boxes.length, 2);
  const img = decodePng(d.png);
  const at = (x, y) => [...img.data.subarray((y * 300 + x) * 4, (y * 300 + x) * 4 + 3)];
  assert.deepEqual(at(150, 100), [20, 40, 160], 'unchanged parts keep their real colour, not faded');
  assert.deepEqual(at(40, 25), [250, 250, 250], 'the changed area itself is shown as it is now');
  const box = d.boxes[0];
  assert.deepEqual(at(box.x, box.y + 5), [235, 28, 64], 'the box edge is red');
  assert.ok(box.x <= 20 && box.right >= 59 && box.y <= 20 && box.bottom >= 29, 'the box surrounds the change');
});

test('content that only moved down is not boxed: only the part that was added is', () => {
  // Stripes of different colours, like sections of a page.
  const stripe = (y) => [(y * 37) % 256, (y * 91) % 256, (y * 53) % 256];
  const a = picture(200, 300, (x, y) => stripe(y));
  // The new page has a 40 px band inserted at y = 100; everything under it moved down by 40.
  const b = picture(200, 340, (x, y) => (y < 100 ? stripe(y) : y < 140 ? [255, 255, 255] : stripe(y - 40)));
  const d = comparePng(a, b);
  assert.equal(d.boxes.length, 1, JSON.stringify(d.boxes));
  assert.ok(d.boxes[0].y >= 90 && d.boxes[0].bottom <= 150, 'the box is around the new band only');
});

test('a shorter new page: the bottom that only moved up is not boxed, the changed word is', () => {
  const stripe = (y) => [(y * 37) % 256, (y * 91) % 256, (y * 53) % 256];
  const a = picture(200, 300, (x, y) => stripe(y));
  // A word changed at y = 20, and a 40 px band at y = 100 removed: everything under it moved up by 40.
  const b = picture(200, 260, (x, y) => (y >= 20 && y < 30 && x < 60 ? [255, 255, 255] : y < 100 ? stripe(y) : stripe(y + 40)));
  const d = comparePng(a, b);
  assert.equal(d.boxes.length, 1, JSON.stringify(d.boxes));
  assert.ok(d.boxes[0].y >= 10 && d.boxes[0].bottom <= 40, 'the box is around the changed word, not the bottom of the page');
});

test('content that moved by different amounts in two places is not boxed either', () => {
  const stripe = (y) => [(y * 37) % 256, (y * 91) % 256, (y * 53) % 256];
  const a = picture(200, 300, (x, y) => stripe(y));
  // A 20 px band added at y = 60 and a 30 px band at y = 200 (old y = 180): two different moves.
  const b = picture(200, 350, (x, y) => {
    if (y < 60) return stripe(y);
    if (y < 80) return [255, 255, 255];
    if (y < 200) return stripe(y - 20);
    if (y < 230) return [250, 250, 250];
    return stripe(y - 50);
  });
  const d = comparePng(a, b);
  assert.equal(d.boxes.length, 2, JSON.stringify(d.boxes));
  assert.ok(d.boxes[0].y >= 45 && d.boxes[0].bottom <= 100, 'first box: the first new band');
  assert.ok(d.boxes[1].y >= 180 && d.boxes[1].bottom <= 245, 'second box: the second new band');
});

test('parts that differ between two pictures of the same new page (live timings) are not boxed', () => {
  const plain = () => [30, 30, 30];
  const a = picture(200, 100, plain);
  const digits = (seed) => (x, y) => (y >= 40 && y < 50 && x >= 20 && x < 60 && (x + seed) % 5 === 0 ? [255, 255, 255] : plain());
  const after = picture(200, 100, digits(1));
  const afterAgain = picture(200, 100, digits(3));
  assert.equal(comparePng(a, after).boxes.length, 1, 'without a second picture, the timing looks changed');
  const d = comparePng(a, after, { afterAgain });
  assert.equal(d.boxes.length, 0);
  assert.equal(d.unstable, true);

  const firstDigit = (x, y) => y >= 40 && y < 50 && x >= 8 && x < 14;
  const oldPage = picture(200, 100, (x, y) => (firstDigit(x, y) ? [120, 120, 120] : plain()));
  const load1 = picture(200, 100, (x, y) => (firstDigit(x, y) ? [255, 255, 255] : digits(1)(x, y)));
  const load2 = picture(200, 100, (x, y) => (firstDigit(x, y) ? [255, 255, 255] : digits(3)(x, y)));
  assert.equal(comparePng(oldPage, load1, { afterAgain: load2 }).boxes.length, 0);
});

test('changes close together share one box, so a changed sentence is one box, not one per letter', () => {
  const a = picture(400, 60, () => [255, 255, 255]);
  // Letters 6 px apart along one line.
  const b = picture(400, 60, (x, y) => (y >= 20 && y < 30 && x >= 30 && x < 330 && x % 6 < 3 ? [0, 0, 0] : [255, 255, 255]));
  assert.equal(comparePng(a, b).boxes.length, 1);
});

test('the built-in web server never serves files outside its folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proof-pr-serve-'));
  try {
    mkdirSync(join(dir, 'site', 'docs'), { recursive: true });
    writeFileSync(join(dir, 'secret.txt'), 'no');
    writeFileSync(join(dir, 'site', 'index.html'), 'hi');
    writeFileSync(join(dir, 'site', 'docs', 'index.html'), 'docs');
    const site = join(dir, 'site');
    assert.equal(resolveInside(site, '/'), join(site, 'index.html'));
    assert.equal(resolveInside(site, '/docs/'), join(site, 'docs', 'index.html'));
    assert.equal(resolveInside(site, '/../secret.txt'), null);
    assert.equal(resolveInside(site, '/%2e%2e/secret.txt'), null);
    assert.equal(resolveInside(site, '/..%5csecret.txt'), null);
    assert.equal(resolveInside(site, '/nope.html'), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the preview page shows tables, pictures and folded parts, and escapes everything else', () => {
  const html = renderNote(
    [
      '## What changed',
      '',
      'Uses `a<b>` and **bold** <script>alert(1)</script>',
      '',
      '| Before | After |',
      '|---|---|',
      '| ![Before](proof-pr-shot://aaaaaaaaaaaa/x.png) | ![After](javascript:alert(1)) |',
      '',
      '<details><summary>Show <b>it</b></summary>',
      '',
      '```text',
      '<img src=x onerror=alert(1)>',
      '```',
      '',
      '</details>',
      '<!-- proof-pr:risk -->',
      '',
      '---',
      '',
      '<sub>Written by <b>a model</b></sub>',
    ].join('\n'),
    (url) => (url.startsWith('proof-pr-shot://') ? 'file:///pictures/x.png' : null),
  );
  assert.match(html, /<h2>What changed<\/h2>/);
  assert.match(html, /<code>a&lt;b&gt;<\/code>/);
  assert.match(html, /<strong>bold<\/strong> &lt;script&gt;/);
  assert.match(html, /<td><img alt="Before" src="file:\/\/\/pictures\/x\.png"><\/td><td>\[picture: After\]\)?<\/td>/);
  assert.match(html, /<details><summary>Show &lt;b&gt;it&lt;\/b&gt;<\/summary>/);
  assert.match(html, /<pre><code>&lt;img src=x onerror=alert\(1\)&gt;<\/code><\/pre>/);
  assert.match(html, /<hr>\n<p><sub>Written by &lt;b&gt;a model&lt;\/b&gt;<\/sub><\/p>/, 'a divider and the small print, the way GitHub shows them');
  assert.doesNotMatch(html, /<script|onerror=alert\(1\)>|javascript:/);
});

const browser = findBrowser();

test('a browser that fails to start is stopped and reported, so nothing is left running', async () => {
  // Node is not a browser: it exits at once on the browser options.
  const started = Date.now();
  await assert.rejects(launchBrowser(process.execPath), /The browser closed right after starting/);
  assert.ok(Date.now() - started < 15000);
});

test('screenshots of the old and new page, with the change marked', { skip: !browser && 'no Chrome or Edge on this computer' }, async () => {
  const r = makeRepo();
  try {
    const page = (color, words) =>
      `<!doctype html><html><body style="margin:0;font:20px sans-serif"><h1 id="title" style="color:${color};margin:20px">${words}</h1><p style="margin:20px">Same text on both.</p></body></html>\n`;
    r.g('checkout', '-q', 'main');
    r.write('site/index.html', page('black', 'Hello'));
    r.commit('page');
    r.g('checkout', '-q', 'fix');
    r.g('merge', '-q', '--no-edit', 'main');
    r.write('site/index.html', page('crimson', 'Hello there'));
    r.write('site/new.html', page('green', 'Brand new page'));
    r.commit('change the page');

    const s = await shots(r.dir, { page: ['index.html', 'new.html'], root: 'site', base: 'main', phone: true, env: {} });
    assert.equal(s.cleaned, true);
    assert.match(s.block, /^\| Before: `main` at `[0-9a-f]{7}` \| After: this PR at `[0-9a-f]{7}` \|\n\|---\|---\|\n\| !\[before\]/m, 'side by side');
    assert.match(s.block, /^<!-- proof-pr:shots id=[0-9a-f]{12} -->/);
    assert.match(s.block, /\*\*Page `index\.html`, 1280 px wide\*\*/);
    assert.match(s.block, /\*\*Page `index\.html`, 390 px wide \(phone\)\*\*/);
    assert.match(s.block, /\d+ areas? changed \(.+ of the picture\), between \d+ px and \d+ px from the top/);
    assert.match(s.block, /Show where it changed \(red boxes\)/);
    assert.match(s.block, /New: this was not on the old page \(the file is not in this version of the code\)/);
    for (const f of s.files) assert.ok(existsSync(f), f);
    const after = decodePng(readFileSync(s.files.find((f) => f.endsWith('index-html-desktop-after.png'))));
    assert.equal(after.width, 1280);

    // A note that carries the pictures passes the check.
    const { text } = goodNote(r);
    const c = checkNote(r.dir, `${text}\n\n## Screenshots\n\n${s.block}\n`, { base: 'main' });
    assert.deepEqual(c.errors, []);
    assert.ok(c.warnings.some((w) => /will become public/.test(w)));

    // An edited picture block is caught.
    const edited = checkNote(r.dir, `${text}\n\n${s.block.replace('of the picture), between', 'of the picture, roughly), between')}\n`, {
      base: 'main',
    });
    assert.ok(edited.errors.some((e) => /Screenshot block .* was changed/.test(e)));
  } finally {
    r.cleanup();
  }
});

test('many pages: a table of every page, and pictures only of the pages that look different', { skip: !browser && 'no Chrome or Edge on this computer' }, async () => {
  const r = makeRepo();
  try {
    r.g('checkout', '-q', 'main');
    for (let i = 1; i <= 8; i++) {
      const promo = i === 3 || i === 6 ? '<p class="promo" style="margin:20px">Sale</p>' : '';
      r.write(`site/p${i}.html`, `<!doctype html><link rel="stylesheet" href="look.css"><body style="margin:0;font:20px sans-serif"><h1 style="margin:20px">Page ${i}</h1>${promo}</body>\n`);
    }
    r.write('site/look.css', '.promo { color: black }\n');
    r.commit('site');
    r.g('checkout', '-q', 'fix');
    r.g('merge', '-q', '--no-edit', 'main');
    r.write('site/look.css', '.promo { color: red; font-size: 40px }\n');
    r.commit('a bigger promo');

    const pages = Array.from({ length: 8 }, (_, i) => `p${i + 1}.html`);
    const s = await shots(r.dir, { page: pages, root: 'site', base: 'main', env: {} });
    assert.match(s.block, /\*\*8 pages checked:\*\* 2 look different, 6 do not\./);
    assert.match(s.block, /\| `p3\.html` \| \d+ areas? changed \|/);
    assert.match(s.block, /\| `p1\.html` \| no visible change \|/);
    assert.ok(s.block.indexOf('`p3.html`') < s.block.indexOf('`p1.html`'), 'the changed pages come first');
    assert.equal((s.block.match(/\*\*Page `/g) ?? []).length, 2, 'pictures only for the 2 pages that look different');
    assert.equal(s.files.length, 6, 'before, after and the red boxes, for each of the 2');
    for (const f of s.files) assert.ok(existsSync(f), f);
  } finally {
    r.cleanup();
  }
});

test('a selector photographs just one part of the page', { skip: !browser && 'no Chrome or Edge on this computer' }, async () => {
  const r = makeRepo();
  try {
    r.write('site/index.html', '<!doctype html><body style="margin:0"><div id="card" style="width:300px;height:120px;background:teal"></div></body>\n');
    r.commit('card');
    // On Azure DevOps the comment column is narrow, so the pictures go one under the other.
    r.g('remote', 'add', 'origin', 'https://dev.azure.com/acme/Widgets/_git/widgets');
    const s = await shots(r.dir, { page: ['index.html'], root: 'site', base: 'main', selector: '#card', env: {} });
    const img = decodePng(readFileSync(s.files.find((f) => f.endsWith('-after.png'))));
    assert.deepEqual([img.width, img.height], [300, 120]);
    assert.doesNotMatch(s.block, /\|---\|---\|/);
    assert.match(s.block, /^Before: `main` at `[0-9a-f]{7}`\n\nNot on this version \(.+\)\n\nAfter: this PR at `[0-9a-f]{7}`\n\n!\[after\]\(proof-pr-shot:\/\//m);
  } finally {
    r.cleanup();
  }
});

test('on Bitbucket, Gitea and Forgejo the pictures also go one under the other, because their comment column is narrow too', { skip: !browser && 'no Chrome or Edge on this computer' }, async () => {
  const r = makeRepo();
  try {
    r.write('site/index.html', '<!doctype html><body style="margin:0"><div id="card" style="width:300px;height:120px;background:teal"></div></body>\n');
    r.commit('card');
    r.g('remote', 'add', 'origin', 'https://bitbucket.org/acme/widgets.git');
    const s = await shots(r.dir, { page: ['index.html'], root: 'site', base: 'main', selector: '#card', env: {} });
    assert.doesNotMatch(s.block, /\|---\|---\|/);
    assert.match(s.block, /^After: this PR at `[0-9a-f]{7}`\n\n!\[after\]\(proof-pr-shot:\/\//m);
    const side = await shots(r.dir, { page: ['index.html'], root: 'site', base: 'main', selector: '#card', env: {}, layout: 'side' });
    assert.match(side.block, /\|---\|---\|/, '"layout": "side" still puts them side by side');

    r.g('remote', 'set-url', 'origin', 'https://codeberg.org/acme/widgets.git');
    const forgejo = await shots(r.dir, { page: ['index.html'], root: 'site', base: 'main', selector: '#card', env: {} });
    assert.doesNotMatch(forgejo.block, /\|---\|---\|/, 'Codeberg runs Forgejo');
  } finally {
    r.cleanup();
  }
});
