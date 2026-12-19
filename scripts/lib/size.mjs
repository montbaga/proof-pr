import { readdirSync, readFileSync, lstatSync, existsSync } from 'node:fs';
import { join, resolve, sep, extname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { repoRoot, resolveBase, changeSet, short, shownBase, baseLabel } from './git.mjs';
import { openWorktrees } from './worktrees.mjs';
import { runShell } from './run.mjs';
import { hashText, codeSpan, fence } from './blocks.mjs';
import { saveRecord, newId } from './prove.mjs';

// Compares what a browser downloads, built from the old and the new code. Sizes are gzip-compressed, the way most
// servers send them. Files are matched by name without the build's hash (index-BxK3a9Zq.js is index.js), so a
// file that only got a new hash is not shown as gone and new.

const MAX_FILES = 20000;
const SHOW_FILES = 8;
const KINDS = [
  ['js', 'JavaScript', /\.(m?js|cjs)$/i],
  ['css', 'Styles', /\.css$/i],
  ['html', 'Pages', /\.html?$/i],
  ['media', 'Images and fonts', /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|woff2?|ttf|otf|eot)$/i],
  ['other', 'Other files', /./],
];
// Files that are compressed already: servers send them as they are.
const PACKED = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|mp4|webm|mp3|ogg|zip|gz|br)$/i;

/** A built file's name without its hash: "assets/index-BxK3a9Zq.js" is "assets/index.js". */
export function stableName(rel) {
  const parts = rel.split('/');
  const file = parts.pop();
  const hashy = (t) => t.length >= 8 && (/\d/.test(t) || (/[a-z]/.test(t) && /[A-Z]/.test(t)));
  const dirs = parts.map((d) => (d.length >= 16 && /^[\w-]+$/.test(d) && hashy(d) ? '*' : d));
  const m = /^(.+)[.-]([\w-]{8,})((?:\.chunk)?\.[A-Za-z0-9]+)$/.exec(file);
  return [...dirs, m && hashy(m[2]) ? `${m[1]}${m[3]}` : file].join('/');
}

export function formatBytes(n) {
  const abs = Math.abs(n);
  if (abs < 1024) return `${n} B`;
  if (abs < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

const signed = (n) => (n > 0 ? `+${formatBytes(n)}` : n < 0 ? `-${formatBytes(-n)}` : '0 B');
const percent = (from, to) => (from > 0 ? `${to >= from ? '+' : ''}${(((to - from) / from) * 100).toFixed(1)}%` : null);

/** Every file in a built folder: totals by kind, and each file by its stable name. Links are never followed. */
export function measure(dir) {
  const files = new Map();
  const kinds = Object.fromEntries(KINDS.map(([k]) => [k, { raw: 0, gzip: 0 }]));
  const total = { raw: 0, gzip: 0 };
  let count = 0;
  let cutShort = false;
  const walk = (d, rel) => {
    for (const name of readdirSync(d).sort()) {
      if (count >= MAX_FILES) {
        cutShort = true;
        return;
      }
      const full = join(d, name);
      const st = lstatSync(full);
      const r = rel ? `${rel}/${name}` : name;
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        walk(full, r);
        continue;
      }
      if (!st.isFile() || /\.map$/i.test(name)) continue;
      count++;
      const buf = readFileSync(full);
      const gzip = PACKED.test(name) ? buf.length : gzipSync(buf).length;
      const kind = KINDS.find(([, , re]) => re.test(extname(name) || name))[0];
      for (const t of [kinds[kind], total]) {
        t.raw += buf.length;
        t.gzip += gzip;
      }
      const key = stableName(r);
      const f = files.get(key) ?? { raw: 0, gzip: 0 };
      files.set(key, { raw: f.raw + buf.length, gzip: f.gzip + gzip });
    }
  };
  walk(dir, '');
  return { total, kinds, files, count, cutShort };
}

function outputDetails(title, text, clean) {
  const body = clean(text).split('\n').slice(-30).join('\n').trim() || '(no output)';
  const f = fence(body);
  return [`<details><summary>${title}: last lines of output</summary>`, '', `${f}text`, body, f, '', '</details>'].join('\n');
}

/** A folder name from the settings, inside the copy of the code: "dist", ".next/static". */
function insideFolder(dir, out) {
  const full = resolve(dir, out);
  return full === resolve(dir) || !full.startsWith(resolve(dir) + sep) ? null : full;
}

/**
 * Build the old code and the new code, each in a temporary copy, and compare what a browser downloads.
 * opts: build (command), out (folder, or folders to try in order), setup, link, base, timeout, keep.
 */
export function size(cwd, opts = {}) {
  if (!opts.build) throw new Error('Say how to build the project: --build "npm run build" --out dist, or "size" in .proof-pr.json.');
  const outs = [].concat(opts.out ?? ['dist', 'build', 'out']).filter(Boolean);
  for (const o of outs) if (!insideFolder('/x', o)) throw new Error(`"${o}" must be a folder inside the project, like "dist".`);
  const root = repoRoot(cwd);
  const baseRef = resolveBase(root, opts.base);
  const ch = changeSet(root, baseRef);
  if (ch.baseSha === ch.headSha) throw new Error(`Nothing to compare: this branch has nothing that ${shownBase(baseRef)} does not have.`);
  const timeoutMs = Math.max(1, Number(opts.timeout ?? 600)) * 1000;

  const wt = openWorktrees(root, ch, { link: opts.link ?? [] });
  const sides = { before: {}, after: {} };
  let out = null;
  let cleaned = false;
  try {
    for (const [side, s] of Object.entries(sides)) {
      const dir = wt.sides[side].dir;
      if (opts.setup) {
        s.setup = runShell(opts.setup, { cwd: dir, timeoutMs });
        if (s.setup.code !== 0 || s.setup.timedOut) continue;
      }
      s.build = runShell(opts.build, { cwd: dir, timeoutMs });
    }
    // The folder to measure: the first one that the new code's build made (else the old code's).
    const built = (side) => outs.find((o) => existsSync(insideFolder(wt.sides[side].dir, o)));
    out = built('after') ?? built('before') ?? null;
    for (const [side, s] of Object.entries(sides)) {
      const ok = s.build && s.build.code === 0 && !s.build.timedOut;
      const folder = out && insideFolder(wt.sides[side].dir, out);
      if (ok && folder && existsSync(folder)) s.size = measure(folder);
    }
  } finally {
    cleaned = wt.close({ keep: opts.keep }).cleaned;
  }

  const words = (side) => (side === 'before' ? 'old' : 'new');
  const problems = [];
  const details = [];
  for (const [side, s] of Object.entries(sides)) {
    if (s.size) continue;
    if (s.setup && (s.setup.code !== 0 || s.setup.timedOut)) {
      problems.push(`the setup command failed on the ${words(side)} code`);
      details.push(outputDetails(`Setup on the ${words(side)} code`, s.setup.output, wt.clean));
    } else if (s.build?.timedOut) {
      problems.push(`the build took too long on the ${words(side)} code and was stopped`);
    } else if (s.build?.code !== 0) {
      problems.push(`the build failed on the ${words(side)} code`);
      details.push(outputDetails(`Build on the ${words(side)} code`, s.build.output, wt.clean));
    } else {
      problems.push(`the build on the ${words(side)} code made none of these folders: ${outs.map(codeSpan).join(', ')}`);
    }
  }

  const { before, after } = sides;
  let headline;
  let change = null;
  if (before.size && after.size) {
    change = after.size.total.gzip - before.size.total.gzip;
    const pct = percent(before.size.total.gzip, after.size.total.gzip);
    const small = Math.abs(change) < 512 || (before.size.total.gzip && Math.abs(change) / before.size.total.gzip < 0.005);
    headline = small
      ? `**Download size: about the same (${signed(change)}).**`
      : `**Download size: ${change > 0 ? 'grew' : 'shrank'} by ${formatBytes(Math.abs(change))}${pct ? ` (${pct})` : ''}.**`;
  } else {
    headline = '**Download size: could not compare.**';
  }

  const facts = [`- Build command (run on both): ${codeSpan(opts.build)}`];
  if (opts.setup) facts.push(`- Setup command (run on both): ${codeSpan(opts.setup)}`);
  if (out) facts.push(`- Measured folder: ${codeSpan(out)}, without source maps (\`.map\` files)`);
  if (wt.linked.length) facts.push(`- Linked from the project folder (the same for both): ${wt.linked.map(codeSpan).join(', ')}`);

  const L = [
    `${headline} What a browser downloads, built from the old code and from the new code. Sizes are gzip-compressed, the way most servers send them.`,
    '',
    ...facts,
    '',
  ];
  if (problems.length) L.push(`Could not measure: ${problems.join('; ')}.`, '');
  const amount = (s, pick) => (s.size ? formatBytes(pick(s.size)) : '-');
  if (before.size || after.size) {
    L.push(`| | Before: ${baseLabel(baseRef, ch.baseSha, codeSpan)} | After: this PR at ${codeSpan(short(ch.headSha))} | Change |`, '|---|---|---|---|');
    for (const [k, label] of KINDS) {
      const b = before.size?.kinds[k].gzip ?? 0;
      const a = after.size?.kinds[k].gzip ?? 0;
      if (!b && !a) continue;
      L.push(`| ${label} | ${amount(before, (x) => x.kinds[k].gzip)} | ${amount(after, (x) => x.kinds[k].gzip)} | ${before.size && after.size ? signed(a - b) : '-'} |`);
    }
    const pct = before.size && after.size ? percent(before.size.total.gzip, after.size.total.gzip) : null;
    L.push(
      `| **Total** | **${amount(before, (x) => x.total.gzip)}** | **${amount(after, (x) => x.total.gzip)}** | **${change === null ? '-' : `${signed(change)}${pct ? ` (${pct})` : ''}`}** |`,
    );
  }
  if (before.size && after.size) {
    const names = new Set([...before.size.files.keys(), ...after.size.files.keys()]);
    const moved = [...names]
      .map((n) => ({ n, b: before.size.files.get(n), a: after.size.files.get(n) }))
      .map((f) => ({ ...f, d: (f.a?.gzip ?? 0) - (f.b?.gzip ?? 0) }))
      .filter((f) => f.d !== 0)
      .sort((x, y) => Math.abs(y.d) - Math.abs(x.d) || x.n.localeCompare(y.n));
    if (moved.length) {
      L.push('', 'The files that changed most:', '', '| File | Before | After | Change |', '|---|---|---|---|');
      for (const f of moved.slice(0, SHOW_FILES)) {
        const tag = !f.b ? ' (new)' : !f.a ? ' (gone)' : '';
        L.push(`| ${codeSpan(f.n).replace(/\|/g, '\\|')}${tag} | ${f.b ? formatBytes(f.b.gzip) : '-'} | ${f.a ? formatBytes(f.a.gzip) : '-'} | ${signed(f.d)} |`);
      }
      if (moved.length > SHOW_FILES) L.push('', `${moved.length - SHOW_FILES} more files changed size.`);
    }
    L.push('', `<sub>Not compressed: ${formatBytes(before.size.total.raw)} before, ${formatBytes(after.size.total.raw)} after. ${before.size.count} file${before.size.count === 1 ? '' : 's'} before, ${after.size.count} after.</sub>`);
    if (before.size.cutShort || after.size.cutShort) L.push('', `Only the first ${MAX_FILES} files were measured.`);
  }
  for (const d of details) L.push('', d);

  const inner = L.join('\n').trimEnd();
  const id = newId();
  const block = `<!-- proof-pr:size id=${id} -->\n\n${inner}\n\n<!-- /proof-pr:size -->`;
  const record = {
    id,
    kind: 'size',
    baseRef,
    baseSha: ch.baseSha,
    headSha: ch.headSha,
    build: opts.build,
    out,
    before: before.size?.total ?? null,
    after: after.size?.total ?? null,
    change,
    headline: headline.replace(/\*/g, ''),
    summary: [headline.replace(/\*/g, '')],
    block,
    blockHash: hashText(inner),
    createdAt: new Date().toISOString(),
  };
  saveRecord(root, record);
  return { id, block, headline: record.headline, change, out, problems, notes: wt.notes, cleaned, record };
}
