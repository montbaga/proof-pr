import { posix } from 'node:path';
import { git, isTestFile } from './git.mjs';
import { blank, closing } from './weak-tests.mjs';

// Other code that uses what a change touched: functions this pull request changed or removed, and the files that
// still use them. Found by names in the code (rules), not by the AI.

const FAMILIES = [
  { lang: 'js', file: /\.(?:[cm]?[jt]sx?|vue|svelte)$/i, globs: ['*.js', '*.mjs', '*.cjs', '*.jsx', '*.ts', '*.mts', '*.cts', '*.tsx', '*.vue', '*.svelte'] },
  { lang: 'py', file: /\.py$/i, globs: ['*.py'] },
  { lang: 'go', file: /\.go$/i, globs: ['*.go'] },
  { lang: 'php', file: /\.php$/i, globs: ['*.php'] },
];

// Where a function is defined, up to the "(" of its parameters (or the "=>" of an arrow function).
const DEFS = {
  js: [
    /^[ \t]*(?:export[ \t]+(?:default[ \t]+)?)?(?:async[ \t]+)?function[ \t]*\*?[ \t]*([A-Za-z_$][\w$]*)[ \t]*(?:<[^>\n]*>)?[ \t]*\(/gm,
    /^[ \t]*(?:export[ \t]+)?(?:const|let|var)[ \t]+([A-Za-z_$][\w$]*)[ \t]*(?::[^=\n]+)?=[ \t]*(?:async[ \t]+)?(?:function\b[^(\n]*\(|(?:<[^>\n]*>)?\([^)]*\)[ \t]*(?::[^=\n]+)?=>|[A-Za-z_$][\w$]*[ \t]*=>)/gm,
  ],
  py: [/^(?:async[ \t]+)?def[ \t]+(\w+)[ \t]*\(/gm],
  go: [/^func[ \t]+(?:\([^)]*\)[ \t]*)?(\w+)[ \t]*(?:\[[^\]\n]*\])?\(/gm],
  php: [/^[ \t]*(?:(?:public|protected|private|static|final|abstract)[ \t]+)*function[ \t]+&?[ \t]*(\w+)[ \t]*\(/gm],
};

// Names too common to tell which code uses which: many unrelated things share them.
const COMMON = new Set(
  (
    'get set run init main handle handler render update create delete remove add process setup start stop load save ' +
    'parse format build make call apply value data index default constructor toString new next done send fetch read ' +
    'write open close reset clear check validate test describe it expect mount setUp tearDown __init__ __call__ __str__ ' +
    '__repr__ __construct __get __set __toString Error String Object'
  ).split(' '),
);
// Code that is generated, copied in, or not part of the project.
const NOT_CODE = /(^|\/)(node_modules|vendor|dist|build|out|coverage|\.next|\.nuxt|\.output|\.svelte-kit)\/|(^|\/)\.claude\/skills\/proof-pr\/|\.min\.js$/;

const MAX_NAMES = 40;
const SHOWN_PLACES = 3;

function read(root, sha, path) {
  const r = git(root, ['show', `${sha}:${path}`], { allowFail: true });
  if (r.code !== 0 || r.out.length > 500000 || r.out.includes('\0')) return null;
  return r.out.replace(/\r\n/g, '\n');
}

/**
 * The functions in this code: { name, start, sigEnd, end, sig }, lines counted from 1. sig: how it is called (its
 * name and parameters), with spaces evened out.
 */
export function functionsIn(src, lang) {
  const b = blank(src, lang);
  const starts = [0];
  for (let i = 0; i < b.length; i++) if (b[i] === '\n') starts.push(i + 1);
  const lineOf = (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const lines = b.split('\n');
  const found = [];
  for (const re of DEFS[lang]) {
    re.lastIndex = 0;
    for (const m of b.matchAll(re)) {
      const name = m[1];
      const first = m.index + /\S/.exec(m[0]).index;
      const start = lineOf(first);
      let sigEnd = start;
      let end = start;
      let at = m.index + m[0].length;
      if (lang === 'py') {
        const indent = /^[ \t]*/.exec(lines[start - 1])[0].length;
        const params = closing(b, at - 1);
        if (params > 0) at = params;
        sigEnd = lineOf(at - 1);
        end = sigEnd;
        for (let j = sigEnd; j < lines.length; j++) {
          if (!lines[j].trim()) continue;
          if (lines[j].length - lines[j].trimStart().length <= indent) break;
          end = j + 1;
        }
      } else {
        const arrow = /=>$/.test(m[0]);
        if (!arrow) {
          const params = closing(b, at - 1);
          if (params < 0) continue;
          at = params;
        }
        sigEnd = lineOf(at - 1);
        // The body: braces, or for an arrow function one expression up to the end of the statement.
        const rest = b.slice(at);
        const brace = arrow ? /^\s*\{/.exec(rest) : /^[^{;=]*\{/.exec(rest);
        if (brace) {
          const close = closing(b, at + brace[0].length - 1);
          end = close > 0 ? lineOf(close - 1) : sigEnd;
        } else if (arrow) {
          let depth = 0;
          let i = at + /^\s*/.exec(rest)[0].length;
          for (; i < b.length; i++) {
            const c = b[i];
            if ('([{'.includes(c)) depth++;
            else if (')]}'.includes(c)) depth--;
            if (depth < 0 || (depth === 0 && (c === ';' || (c === '\n' && !/^\s*[.?:+\-*/|&]/.test(b.slice(i + 1, i + 40)))))) break;
          }
          end = lineOf(Math.max(at, i - 1));
        }
      }
      const sig = src.slice(first, at).replace(/\s+/g, ' ').replace(/\s*([(),:=<>])\s*/g, '$1').trim();
      found.push({ name, start, sigEnd, end: Math.max(end, sigEnd), sig });
    }
  }
  return found.sort((x, y) => x.start - y.start);
}

/** Every place in the code at this commit that names this word: [{ path, line, text }]. */
function placesNaming(root, sha, name, globs) {
  const r = git(root, ['grep', '-n', '-I', '-w', '-F', '-e', name, sha, '--', ...globs], { allowFail: true });
  if (r.code !== 0) return [];
  const out = [];
  for (const raw of r.out.split('\n')) {
    const rest = raw.slice(sha.length + 1);
    const m = /^(.+?):(\d+):(.*)$/.exec(rest);
    if (m) out.push({ path: m[1], line: Number(m[2]), text: m[3] });
  }
  return out;
}

const definesIt = (lang, name, text) => DEFS[lang].some((re) => new RegExp(re.source, 'm').exec(text)?.[1] === name);

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
const noExt = (p) => p.replace(/\.[^./]+$/, '');

/** Does this JavaScript file import the target file by a relative path? Unknown counts as yes. */
function importsFile(root, sha, from, target) {
  const src = read(root, sha, from);
  if (src === null) return true;
  const dir = posix.dirname(from);
  const indexDir = /(?:^|\/)index\.[^/]+$/.test(target) ? posix.dirname(target) : null;
  for (const m of src.matchAll(IMPORT_RE)) {
    const p = posix.normalize(posix.join(dir, m[1])).replace(/\/$/, '');
    if (p === target || noExt(p) === noExt(target) || p === indexDir) return true;
  }
  return false;
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Functions this change touched that other code uses: [{ file: 'path:line', why, path, line, name, removed }].
 * skip(path): the project's "ignore" rules.
 */
export function findReach(root, ch, skip = () => false) {
  if (ch.baseSha === ch.headSha) return [];
  const candidates = [];
  for (const f of ch.files) {
    const family = FAMILIES.find((x) => x.file.test(f.path));
    if (!family || f.status === 'A' || isTestFile(f.path) || NOT_CODE.test(f.path) || skip(f.path)) continue;
    const { lang } = family;
    const oldPath = f.oldPath ?? f.path;
    const oldSrc = read(root, ch.baseSha, oldPath);
    if (oldSrc === null) continue;
    const newSrc = f.status === 'D' ? '' : read(root, ch.headSha, f.path);
    if (newSrc === null) continue;
    const added = ch.added.filter((l) => l.file === f.path).map((l) => l.line);
    // Removed lines are listed under the file's new name, like the added ones.
    const removed = ch.removed.filter((l) => l.file === f.path).map((l) => l.line);
    const newDefs = f.status === 'D' ? [] : functionsIn(newSrc, lang);
    const oldDefs = functionsIn(oldSrc, lang);
    const oldByName = new Map(oldDefs.map((d) => [d.name, d]));
    const newByName = new Map(newDefs.map((d) => [d.name, d]));
    const touched = new Map();
    // A function that is new in this change cannot break code that used it before, so only old ones count.
    for (const d of newDefs) {
      const old = oldByName.get(d.name);
      const mine = added.filter((n) => n >= d.start && n <= d.end);
      if (old && mine.length) touched.set(d.name, { sig: old.sig !== d.sig, line: Math.min(...mine), removed: false });
    }
    for (const d of oldDefs) {
      if (touched.has(d.name) || !removed.some((n) => n >= d.start && n <= d.end)) continue;
      const now = newByName.get(d.name);
      touched.set(d.name, now ? { sig: d.sig !== now.sig, line: now.start, removed: false } : { removed: true, line: null, sig: true });
    }
    for (const [name, t] of touched) {
      if (name.length < 4 || COMMON.has(name)) continue;
      candidates.push({ ...t, name, path: f.path, family });
    }
  }

  const out = [];
  for (const c of candidates.slice(0, MAX_NAMES)) {
    const places = placesNaming(root, ch.headSha, c.name, c.family.globs).filter((p) => !NOT_CODE.test(p.path));
    if (c.removed && places.some((p) => definesIt(c.family.lang, c.name, p.text))) continue;
    // Other files define a function with the same name too (a copy of the code, or another module), so naming it
    // does not mean using this one. In JavaScript, only files that import the changed file count.
    const sameName = places.some((p) => p.path !== c.path && definesIt(c.family.lang, c.name, p.text));
    const usesThisOne = new Map();
    const counts = (path) => {
      if (!sameName || c.family.lang !== 'js') return true;
      if (!usesThisOne.has(path)) usesThisOne.set(path, importsFile(root, ch.headSha, path, c.path));
      return usesThisOne.get(path);
    };
    const users = new Map();
    let tested = false;
    for (const p of places) {
      if (p.path !== c.path && !counts(p.path)) continue;
      if (isTestFile(p.path)) {
        tested = true;
        continue;
      }
      if (p.path === c.path && !c.removed) continue;
      if (definesIt(c.family.lang, c.name, p.text)) continue;
      const call = new RegExp(`(?<![\\w$])${c.name.replace(/\$/g, '\\$')}\\s*[(<]`).test(p.text);
      const was = users.get(p.path);
      if (!was || (call && !was.call)) users.set(p.path, { line: p.line, call });
    }
    if (!users.size) continue;
    const shown = [...users].slice(0, SHOWN_PLACES).map(([path, u]) => `${path}:${u.line}`);
    const more = users.size - shown.length;
    const where = `${shown.join(', ')}${more ? `, and ${more} more` : ''}`;
    const n = users.size;
    const why = c.removed
      ? `\`${c.name}\` was removed or renamed, but ${plural(n, 'file')} still ${n === 1 ? 'uses' : 'use'} it (${where}): ${n === 1 ? 'it' : 'they'} may break`
      : `\`${c.name}\` changed${c.sig ? ', including how it is called' : ''}, and ${plural(n, 'other file')} ${n === 1 ? 'uses' : 'use'} it (${where}). ${tested ? 'A test uses it too.' : 'No test uses it.'}`;
    out.push({ file: c.removed ? c.path : `${c.path}:${c.line}`, why, path: c.path, line: c.line, name: c.name, removed: c.removed, tested, sig: c.sig, users: n });
  }
  const order = (r) => (r.removed ? 0 : !r.tested && r.sig ? 1 : !r.tested ? 2 : 3);
  return out.sort((x, y) => order(x) - order(y) || y.users - x.users);
}
