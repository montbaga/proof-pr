import { resolve } from 'node:path';
import { run } from './run.mjs';

export function git(cwd, args, { allowFail = false, input, raw = false } = {}) {
  const r = run('git', ['-c', 'core.quotePath=false', ...args], { cwd, input, raw });
  if (r.code !== 0 && !allowFail) {
    const why = (r.err || (raw ? '' : r.out) || '').trim();
    throw new Error(`git ${args[0]} failed: ${why}`);
  }
  return allowFail ? r : r.out;
}

export const gitOk = (cwd, args) => git(cwd, args, { allowFail: true }).code === 0;

export function repoRoot(cwd) {
  const r = git(cwd, ['rev-parse', '--show-toplevel'], { allowFail: true });
  if (r.code !== 0) throw new Error('This folder is not inside a git project.');
  return r.out.trim();
}

/** The shared .git folder (the same for every worktree). */
export function commonDir(root) {
  return resolve(root, git(root, ['rev-parse', '--git-common-dir']).trim());
}

export function currentBranch(root) {
  const r = git(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowFail: true });
  return r.code === 0 ? r.out.trim() : null;
}

/** Find the branch the PR goes into: the one given, or origin's default, or main/master. */
export function resolveBase(root, base) {
  const candidates = [];
  if (base) {
    candidates.push(base);
  } else {
    const r = git(root, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'], { allowFail: true });
    if (r.code === 0 && r.out.trim()) candidates.push(r.out.trim().replace(/^refs\/remotes\//, ''));
    candidates.push('origin/main', 'origin/master', 'main', 'master');
  }
  for (const c of candidates) {
    if (gitOk(root, ['rev-parse', '--verify', '-q', `${c}^{commit}`])) return c;
  }
  throw new Error(
    base ? `Cannot find the branch "${base}".` : 'Cannot find the main branch. Say which one with --base <branch>.',
  );
}

export const short = (sha) => String(sha).slice(0, 7);
export const shownBase = (baseRef) => baseRef.replace(/^origin\//, '');

/** "main at 3dcc781", or just "3dcc781" when the base was given as a commit id. */
export function baseLabel(baseRef, sha, code = (s) => s) {
  const name = shownBase(baseRef);
  if (/^[0-9a-f]{7,40}$/i.test(name) && sha.startsWith(name.toLowerCase())) return code(short(sha));
  return `${code(name)} at ${code(short(sha))}`;
}

export function isTestFile(path) {
  return (
    /(^|\/)(tests?|__tests__|specs?|e2e)\//i.test(path) ||
    /\.(test|spec)\.[a-z0-9]+$/i.test(path) ||
    /(^|\/)test_[^/]*\.py$/.test(path) ||
    /_test\.(go|py|rb)$/.test(path) ||
    /Tests?\.(java|cs|kt)$/.test(path) ||
    /Test\.php$/.test(path)
  );
}

export function parseNameStatus(out) {
  const parts = out.split('\0');
  const files = [];
  for (let i = 0; i < parts.length; ) {
    const st = parts[i++];
    if (!st) continue;
    const code = st[0];
    if (code === 'R' || code === 'C') files.push({ status: code, oldPath: parts[i++], path: parts[i++] });
    else files.push({ status: code, path: parts[i++] });
  }
  return files;
}

function diffPath(raw) {
  let p = raw.trim();
  if (p === '/dev/null') return null;
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1).replace(/\\(.)/g, '$1');
  return p.replace(/^[ab]\//, '');
}

/** Read a zero-context unified diff: line counts per file, plus every added and removed line. */
export function parseDiff(text) {
  const counts = new Map();
  const added = [];
  const removed = [];
  let inHeader = false;
  let oldPath = null;
  let cur = null;
  let newLine = 0;
  let oldLine = 0;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (line.startsWith('diff --git ')) {
      inHeader = true;
      cur = null;
      oldPath = null;
      continue;
    }
    if (inHeader) {
      if (line.startsWith('--- ')) {
        oldPath = diffPath(line.slice(4));
        continue;
      }
      if (line.startsWith('+++ ')) {
        const path = diffPath(line.slice(4)) ?? oldPath;
        cur = counts.get(path) ?? { path, added: 0, removed: 0 };
        counts.set(path, cur);
        continue;
      }
      if (!line.startsWith('@@')) continue;
      inHeader = false;
    }
    if (line.startsWith('@@')) {
      const m = /-(\d+)(?:,\d+)? \+(\d+)/.exec(line);
      oldLine = m ? Number(m[1]) : 0;
      newLine = m ? Number(m[2]) : 0;
      continue;
    }
    if (!cur) continue;
    if (line.startsWith('+')) {
      cur.added++;
      added.push({ file: cur.path, line: newLine, text: line.slice(1) });
      newLine++;
    } else if (line.startsWith('-')) {
      cur.removed++;
      removed.push({ file: cur.path, line: oldLine, text: line.slice(1) });
      oldLine++;
    } else if (line.startsWith(' ')) {
      newLine++;
      oldLine++;
    }
  }
  return { counts, added, removed };
}

/** Everything that changed between the base branch and HEAD, the way GitHub shows a PR. */
export function changeSet(root, baseRef) {
  const headSha = git(root, ['rev-parse', 'HEAD']).trim();
  const mb = git(root, ['merge-base', baseRef, 'HEAD'], { allowFail: true });
  if (mb.code !== 0) throw new Error(`This branch and ${baseRef} have no shared history.`);
  const baseSha = mb.out.trim();
  const files = parseNameStatus(git(root, ['diff', '--name-status', '-M', '-z', baseSha, headSha]));
  const diff = git(root, ['diff', '--no-color', '--no-ext-diff', '-U0', '-M', baseSha, headSha]);
  const { counts, added, removed } = parseDiff(diff);
  for (const f of files) {
    const c = counts.get(f.path);
    f.added = c?.added ?? 0;
    f.removed = c?.removed ?? 0;
  }
  return { baseRef, baseSha, headSha, files, added, removed };
}

export function listFiles(root, sha) {
  return git(root, ['ls-tree', '-r', '--name-only', '-z', sha]).split('\0').filter(Boolean);
}

/** The project's files as they are now: committed ones, plus new ones git does not ignore. Works before the first commit. */
export function projectFiles(root) {
  return git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean);
}

/** Does this exact word appear anywhere in the code at this commit? */
export function grepHas(root, sha, word) {
  return gitOk(root, ['grep', '-q', '-I', '-w', '-F', '-e', word, sha, '--']);
}

export function dirtyFiles(root) {
  return git(root, ['status', '--porcelain'])
    .split('\n')
    .map((l) => l.trimEnd())
    .filter(Boolean);
}
