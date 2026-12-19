import { createHash } from 'node:crypto';
import { repoRoot, resolveBase, changeSet, short, shownBase, baseLabel } from './git.mjs';
import { openWorktrees } from './worktrees.mjs';
import { startServer } from './serve.mjs';
import { runShell } from './run.mjs';
import { hashText, codeSpan, fence } from './blocks.mjs';
import { saveRecord, newId } from './prove.mjs';

// Compares what an app's API answers on the old and the new code. The app runs on this computer only, one copy at a
// time, and is only asked GET questions, so its data is never changed. Each question is asked twice on each copy:
// a part that differs between two asks of the same code (a time, a new ID) is not compared.

export const MAX_QUESTIONS = 30;
const MAX_BODY = 1024 * 1024;
const MAX_PARTS = 5000;
const SHOW_CHANGED = 5;
const SHOW_PARTS = 10;
const ASK_TIMEOUT_MS = 30000;
const WHOLE = '(the whole answer)';

/** "GET /api/price?item=shoes" or "/api/price?item=shoes": the path to ask. Only GET, and only this app. */
export function parseQuestion(text) {
  const shown = String(text ?? '').trim();
  const m = /^(?:([A-Za-z]+)\s+)?(\S+)$/.exec(shown);
  if (!m) throw new Error(`Not a question proof-pr can ask: "${shown}". Write it like "/api/price" or "GET /api/price".`);
  const method = (m[1] ?? 'GET').toUpperCase();
  if (method !== 'GET') throw new Error(`Only GET questions are asked, so the app's data is never changed: "${shown}".`);
  const path = m[2];
  const home = 'http://127.0.0.1:1';
  let same = false;
  try {
    same = new URL(path, home).origin === home;
  } catch {}
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || !same) {
    throw new Error(`A question must be a path on the app itself, starting with "/": "${shown}".`);
  }
  return path;
}

async function readCapped(res) {
  const hash = createHash('sha256');
  const parts = [];
  let size = 0;
  const reader = res.body?.getReader();
  for (;;) {
    const { done, value } = reader ? await reader.read() : { done: true };
    if (done) break;
    hash.update(value);
    if (size + value.length <= MAX_BODY) parts.push(value);
    size += value.length;
  }
  return { buf: Buffer.concat(parts), size, big: size > MAX_BODY, hash: hash.digest('hex') };
}

/** One answer: { status, type, location, text, json, big, hash }, or { error }. */
async function askOnce(base, path) {
  try {
    const res = await fetch(new URL(path, base), {
      redirect: 'manual',
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
      headers: { accept: 'application/json, text/plain;q=0.9, */*;q=0.8' },
    });
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const body = await readCapped(res);
    const text = body.big ? '' : body.buf.toString('utf8').replace(/\r\n/g, '\n');
    let json;
    if (!body.big && (/json/.test(type) || /^\s*[[{]/.test(text))) {
      try {
        json = JSON.parse(text);
      } catch {}
    }
    return { status: res.status, type, location: res.headers.get('location'), text, json, big: body.big, hash: body.hash };
  } catch (e) {
    return { error: e.name === 'TimeoutError' ? `no answer within ${ASK_TIMEOUT_MS / 1000} s` : `no answer (${e.cause?.code ?? e.message})` };
  }
}

const NAME = /^[A-Za-z_$][\w$]*$/;

/** Every value inside a JSON answer, by its place: { "price" => "100", "items[0].id" => "3" }. */
export function flatten(value, out = new Map(), path = '') {
  if (out.size > MAX_PARTS) return out;
  if (Array.isArray(value)) {
    if (!value.length) out.set(path, '[]');
    value.forEach((v, i) => flatten(v, out, `${path}[${i}]`));
  } else if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (!keys.length) out.set(path, '{}');
    for (const k of keys) flatten(value[k], out, NAME.test(k) ? (path ? `${path}.${k}` : k) : `${path}[${JSON.stringify(k)}]`);
  } else {
    out.set(path, JSON.stringify(value));
  }
  return out;
}

/** The last name in a place: "meta.requestId" and "items[2].requestId" are both "requestId". */
export function lastName(path) {
  const m = /(?:^|\.)([A-Za-z_$][\w$]*)(?:\[\d+\])*$|\[("(?:[^"\\]|\\.)*")\](?:\[\d+\])*$/.exec(path);
  if (!m) return path;
  return m[1] ?? JSON.parse(m[2]);
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JWT = /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/;
const TIME_NAME = /(time|date|stamp|_at|At|now|expires?|updated|created)$/;

/** Two values that differ only because they are made new on every start: times, IDs, login tokens. */
export function changesEveryStart(path, before, after) {
  let a;
  let b;
  try {
    a = JSON.parse(before);
    b = JSON.parse(after);
  } catch {
    return false;
  }
  if (typeof a === 'string' && typeof b === 'string') return [ISO_TIME, UUID, JWT].some((re) => re.test(a) && re.test(b));
  const epoch = (n) => (n > 1e9 && n < 1e10) || (n > 1e12 && n < 1e13);
  return typeof a === 'number' && typeof b === 'number' && TIME_NAME.test(lastName(path)) && epoch(a) && epoch(b);
}

/** The parts that differ between two asks of the same code. whole: the answer itself differs (not JSON, or the status). */
function unstableParts(a, b) {
  const parts = new Set();
  if (!a || !b || a.error || b.error) return { parts, whole: false };
  if (a.status !== b.status || a.type !== b.type) return { parts, whole: true };
  if (a.json !== undefined && b.json !== undefined) {
    const x = flatten(a.json);
    const y = flatten(b.json);
    for (const k of new Set([...x.keys(), ...y.keys()])) if (x.get(k) !== y.get(k)) parts.add(k);
    return { parts, whole: false };
  }
  return { parts, whole: a.hash !== b.hash };
}

const ignoredBy = (list) => {
  const names = list.map((n) => String(n).replace(/^\$\.?/, '')).filter(Boolean);
  return (path) => names.some((n) => n === path || n === lastName(path));
};

// A long line is shown from a little before its first changed character, so the change is in view.
const around = (x, y) => {
  if (x === undefined || y === undefined || Math.max(x.length, y.length) <= 80) return [x, y];
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  const from = Math.max(0, i - 20);
  return from ? [`...${x.slice(from)}`, `...${y.slice(from)}`] : [x, y];
};

const firstDifference = (x, y) => {
  const a = x.split('\n');
  const b = y.split('\n');
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      const [before, after] = around(a[i], b[i]);
      return { line: i + 1, before, after };
    }
  }
  return null;
};

/**
 * Compare one question's answers. before and after: the two asks on each copy, [first, second], or { error }.
 * result: "same", "changed", "new" (missing before), "gone" (missing after) or "error".
 */
export function compareAnswers(before, after, { ignore = [] } = {}) {
  const isIgnored = ignoredBy(ignore);
  const out = { result: 'same', parts: [], unstable: new Set(), ignored: new Set(), note: null };
  const [b1, b2] = before.error ? [before] : before;
  const [a1, a2] = after.error ? [after] : after;
  out.before = b1.error ? { error: b1.error } : { status: b1.status };
  out.after = a1.error ? { error: a1.error } : { status: a1.status };
  if (b1.error || a1.error) {
    out.result = 'error';
    out.note = [b1.error && `old code: ${b1.error}`, a1.error && `new code: ${a1.error}`].filter(Boolean).join('; ');
    return out;
  }
  const missing = (s) => s === 404 || s === 410;
  if (b1.status !== a1.status) {
    if (missing(b1.status) && a1.status < 400) out.result = 'new';
    else if (b1.status < 400 && missing(a1.status)) out.result = 'gone';
    else {
      out.result = 'changed';
      out.parts.push({ path: '(status)', before: String(b1.status), after: String(a1.status) });
      out.note = 'The status changed, so the rest of the answer was not compared.';
    }
    return out;
  }
  const noiseBefore = unstableParts(b1, b2);
  const noiseAfter = unstableParts(a1, a2);
  const noise = new Set([...noiseBefore.parts, ...noiseAfter.parts]);
  const add = (path, x, y) => out.parts.push({ path, before: x, after: y });
  if (b1.type !== a1.type) add('(type)', b1.type || '(none)', a1.type || '(none)');
  if ((b1.location ?? null) !== (a1.location ?? null)) add('(sends to)', b1.location ?? '(none)', a1.location ?? '(none)');

  if (noiseBefore.whole || noiseAfter.whole) {
    if (b1.hash !== a1.hash) out.unstable.add(WHOLE);
  } else if (b1.json !== undefined && a1.json !== undefined) {
    const x = flatten(b1.json);
    const y = flatten(a1.json);
    if (x.size > MAX_PARTS || y.size > MAX_PARTS) {
      if (b1.hash !== a1.hash) add(WHOLE, 'too big to compare part by part', 'different');
    } else {
      for (const k of new Set([...x.keys(), ...y.keys()])) {
        const v = x.get(k);
        const w = y.get(k);
        if (v === w) continue;
        const shown = k || WHOLE;
        if (isIgnored(k)) out.ignored.add(shown);
        else if (noise.has(k) || (v !== undefined && w !== undefined && changesEveryStart(k, v, w))) out.unstable.add(shown);
        else add(shown, v ?? '(none)', w ?? '(none)');
      }
    }
  } else if (b1.hash !== a1.hash) {
    if (b1.big || a1.big) add(WHOLE, `${b1.big ? 'over 1 MB' : 'text'}`, `${a1.big ? 'over 1 MB' : 'text'}, different`);
    else if ((b1.json === undefined) !== (a1.json === undefined)) add(WHOLE, b1.json === undefined ? 'text' : 'JSON', a1.json === undefined ? 'text' : 'JSON');
    else {
      const d = firstDifference(b1.text, a1.text);
      if (d) add(`line ${d.line}`, d.before ?? '(none)', d.after ?? '(none)');
    }
  }
  if (out.parts.length) out.result = 'changed';
  return out;
}

const cut = (s, n = 80) => {
  const t = String(s).replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n - 3)}...` : t;
};
// A value in a table cell: inline code, with | escaped so the table holds.
const cell = (s, clean) => codeSpan(cut(clean(String(s)))).replace(/\|/g, '\\|');

const RESULT = {
  same: () => 'Same',
  changed: (c) => `**Changed** (${c.parts.length} part${c.parts.length === 1 ? '' : 's'})`,
  new: () => '**New**',
  gone: () => '**Gone**',
  error: () => 'Could not ask',
};

function outputDetails(title, text, clean) {
  const lines = clean(text).split('\n').filter((l, i, all) => l.trim() || i < all.length - 1);
  const body = lines.slice(-30).join('\n').trim() || '(no output)';
  const f = fence(body);
  return [`<details><summary>${title}: last lines of output</summary>`, '', `${f}text`, body, f, '', '</details>'].join('\n');
}

/**
 * Start the app from the old code and from the new code, ask each question twice on each, and compare.
 * opts: ask (questions), serve and port (how to start the app), setup, link, ignore, base, timeout, keep.
 */
export async function api(cwd, opts = {}) {
  const asked = [...new Set([].concat(opts.ask ?? []).filter(Boolean).map((q) => parseQuestion(q)))];
  if (!asked.length) throw new Error('Say which questions to ask: --ask "/api/price", or "api" in .proof-pr.json.');
  if (asked.length > MAX_QUESTIONS) throw new Error(`Too many questions (${asked.length}). Ask at most ${MAX_QUESTIONS}.`);
  if (!opts.serve) throw new Error('Say how to start the app: --serve "<command>" --port <n>, or "serve" and "port" in "api" in .proof-pr.json.');
  const port = Number(opts.port ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`"${opts.port}" is not a port number.`);
  const root = repoRoot(cwd);
  const baseRef = resolveBase(root, opts.base);
  const ch = changeSet(root, baseRef);
  if (ch.baseSha === ch.headSha) throw new Error(`Nothing to compare: this branch has nothing that ${shownBase(baseRef)} does not have.`);
  const timeoutMs = Math.max(1, Number(opts.timeout ?? 600)) * 1000;
  const ignore = [].concat(opts.ignore ?? []);

  const wt = openWorktrees(root, ch, { link: opts.link ?? [] });
  const answers = { before: {}, after: {} };
  const failed = {};
  let cleaned = false;
  try {
    for (const side of ['before', 'after']) {
      const dir = wt.sides[side].dir;
      const words = side === 'before' ? 'old' : 'new';
      if (opts.setup) {
        const r = runShell(opts.setup, { cwd: dir, timeoutMs });
        if (r.code !== 0 || r.timedOut) {
          failed[side] = { why: `the setup command failed on the ${words} code`, output: r.output };
          continue;
        }
      }
      let server;
      try {
        server = await startServer(opts.serve, { cwd: dir, port });
      } catch (e) {
        if (/already running/.test(e.message)) throw e;
        failed[side] = { why: `the app did not start on the ${words} code (${e.message.replace(/\.$/, '')})` };
        continue;
      }
      try {
        const base = `http://${server.host}:${server.port}`;
        for (const path of asked) answers[side][path] = [await askOnce(base, path), await askOnce(base, path)];
      } finally {
        await server.close();
      }
    }
  } finally {
    cleaned = wt.close({ keep: opts.keep }).cleaned;
  }

  const results = asked.map((path) => {
    const side = (s) => (failed[s] ? { error: failed[s].why } : answers[s][path]);
    return { path, ...compareAnswers(side('before'), side('after'), { ignore }) };
  });
  const changed = results.filter((r) => ['changed', 'new', 'gone'].includes(r.result));
  const errors = results.filter((r) => r.result === 'error');

  const q = (path) => codeSpan(`GET ${path}`);
  let headline;
  if (errors.length === results.length) headline = '**API answers: could not compare.**';
  else if (!changed.length) headline = `**API answers: ${results.length === 1 ? 'the same' : `all ${results.length} the same`}.**`;
  else headline = `**API answers: ${changed.length} of ${results.length} changed.**`;

  const facts = [`- Started with ${codeSpan(opts.serve)} on port ${port}, on the computer that ran this check`];
  if (opts.setup) facts.push(`- Setup command (run on both): ${codeSpan(opts.setup)}`);
  if (wt.linked.length) facts.push(`- Linked from the project folder (the same for both): ${wt.linked.map(codeSpan).join(', ')}`);

  const table = [
    '| Question | Before | After | Result |',
    '|---|---|---|---|',
    ...results.map((r) => {
      const status = (s) => (s.error ? 'no answer' : String(s.status));
      return `| ${q(r.path)} | ${status(r.before)} | ${status(r.after)} | ${RESULT[r.result](r)} |`;
    }),
  ];

  const sections = [];
  for (const r of changed.filter((c) => c.parts.length).slice(0, SHOW_CHANGED)) {
    const rows = r.parts.slice(0, SHOW_PARTS).map((p) => `| ${cell(p.path, wt.clean)} | ${cell(p.before, wt.clean)} | ${cell(p.after, wt.clean)} |`);
    const more = r.parts.length > SHOW_PARTS ? ['', `...and ${r.parts.length - SHOW_PARTS} more changed parts.`] : [];
    sections.push([`**${q(r.path)}**`, '', '| Part | Before | After |', '|---|---|---|', ...rows, ...more, ...(r.note ? ['', r.note] : [])].join('\n'));
  }
  const notShown = changed.filter((c) => c.parts.length).length - SHOW_CHANGED;
  if (notShown > 0) sections.push(`${notShown} more changed answer${notShown === 1 ? ' is' : 's are'} listed in the table without details.`);
  const newOrGone = changed.filter((c) => !c.parts.length);
  if (newOrGone.length) {
    sections.push(newOrGone.map((r) => `- ${q(r.path)}: ${r.result === 'new' ? 'not found on the old code, answers on the new code' : 'answers on the old code, not found on the new code'}.`).join('\n'));
  }
  if (errors.length) {
    sections.push(errors.map((r) => `- ${q(r.path)}: could not ask (${wt.clean(r.note)}).`).join('\n'));
  }
  for (const [side, f] of Object.entries(failed)) {
    if (f.output) sections.push(outputDetails(`Setup on the ${side === 'before' ? 'old' : 'new'} code`, f.output, wt.clean));
  }
  const names = (set) => [...new Set([...set].map((p) => (p === WHOLE ? p : lastName(p))))];
  const unstable = names(new Set(results.flatMap((r) => [...r.unstable])));
  if (unstable.length) {
    const shown = unstable.slice(0, 8).map(codeSpan).join(', ');
    sections.push(`Not compared, because they change on every ask or every start (like times and IDs): ${shown}${unstable.length > 8 ? `, and ${unstable.length - 8} more` : ''}.`);
  }
  const ignored = names(new Set(results.flatMap((r) => [...r.ignored])));
  if (ignored.length) sections.push(`Left out by the "ignore" setting: ${ignored.slice(0, 8).map(codeSpan).join(', ')}${ignored.length > 8 ? ', and more' : ''}.`);

  const inner = [
    `${headline} The app was started from the old code and from the new code, one at a time. Each question was asked twice on each, and the answers were compared part by part.`,
    '',
    ...facts,
    '',
    `Before: ${baseLabel(baseRef, ch.baseSha, codeSpan)}. After: this PR at ${codeSpan(short(ch.headSha))}.`,
    '',
    ...table,
    ...sections.flatMap((s) => ['', s]),
  ].join('\n');
  const id = newId();
  const block = `<!-- proof-pr:api id=${id} -->\n\n${inner}\n\n<!-- /proof-pr:api -->`;
  const summary = results.map((r) => {
    if (r.result === 'error') return `GET ${r.path}: could not ask`;
    const first = r.parts[0];
    return `GET ${r.path}: ${r.result}${first ? ` (${first.path}: ${cut(wt.clean(first.before), 40)} -> ${cut(wt.clean(first.after), 40)})` : ''}`;
  });
  const record = {
    id,
    kind: 'api',
    baseRef,
    baseSha: ch.baseSha,
    headSha: ch.headSha,
    questions: asked,
    changed: changed.length,
    total: results.length,
    headline: headline.replace(/\*/g, ''),
    summary,
    block,
    blockHash: hashText(inner),
    createdAt: new Date().toISOString(),
  };
  saveRecord(root, record);
  return { id, block, headline: record.headline, changed: changed.length, total: results.length, notes: wt.notes, cleaned, record };
}
