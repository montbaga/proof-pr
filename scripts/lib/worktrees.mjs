import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
  lstatSync,
  unlinkSync,
  rmdirSync,
  symlinkSync,
  realpathSync,
} from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { git, gitOk } from './git.mjs';
import { redact } from './secrets.mjs';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every way a folder can show up in tool output: as written, with / or doubled \\ (inside quoted text), and in file:// links. */
function pathForms(p) {
  const paths = new Set([p]);
  try {
    paths.add(realpathSync.native(p));
  } catch {}
  const forms = new Set();
  for (const f of paths) {
    forms.add(f);
    forms.add(f.replace(/\\/g, '/'));
    if (f.includes('\\')) forms.add(f.replace(/\\/g, '\\\\'));
    try {
      forms.add(pathToFileURL(f).pathname);
    } catch {}
  }
  return [...forms].filter((f) => f.length > 3).sort((a, b) => b.length - a.length);
}

/** Remove our links first, so cleaning up can never reach into the user's real folders. */
function removeLinks(links) {
  let allGone = true;
  for (const l of links) {
    try {
      if (!lstatSync(l).isSymbolicLink()) {
        allGone = false;
        continue;
      }
      try {
        unlinkSync(l);
      } catch {
        rmdirSync(l);
      }
    } catch (e) {
      if (e.code !== 'ENOENT') allGone = false;
    }
  }
  return allGone;
}

/**
 * Two temporary copies of the project: "before" (the old code) and "after" (this PR).
 * - bring: files copied from the PR into the old code
 * - link: folders from the user's project linked into both (like node_modules)
 * - extra: files that are in neither version, written into both: [{ path, text }] (a test written by AI)
 * Always call close() in a finally block.
 */
export function openWorktrees(root, ch, { bring = [], remove = [], link = [], extra = [] } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'proof-pr-'));
  const sides = {
    before: { dir: join(tmp, 'before'), sha: ch.baseSha, label: '<old code>' },
    after: { dir: join(tmp, 'after'), sha: ch.headSha, label: '<new code>' },
  };
  const links = [];
  const linked = [];
  const notes = [];
  let swaps = [];

  const close = ({ keep = false } = {}) => {
    if (keep) return { cleaned: false };
    if (!removeLinks(links)) {
      notes.push(`Could not remove a linked folder safely, so the temporary folder was left in place: ${tmp}`);
      return { cleaned: false };
    }
    for (const s of Object.values(sides)) git(root, ['worktree', 'remove', '--force', s.dir], { allowFail: true });
    git(root, ['worktree', 'prune'], { allowFail: true });
    rmSync(tmp, { recursive: true, force: true });
    return { cleaned: true };
  };

  try {
    for (const s of Object.values(sides)) git(root, ['worktree', 'add', '--detach', '-q', s.dir, s.sha]);
    swaps = [
      ...Object.values(sides).map((s) => [pathForms(s.dir), s.label]),
      [pathForms(tmp), '<temp>'],
      [pathForms(root), '<project>'],
      [pathForms(homedir()), '~'],
    ];
    for (const p of remove) {
      rmSync(join(sides.before.dir, p), { force: true });
    }
    for (const p of bring) {
      if (!gitOk(root, ['cat-file', '-e', `${ch.headSha}:${p}`])) throw new Error(`--bring ${p}: this file is not in the PR's code.`);
      const dest = join(sides.before.dir, p);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, git(root, ['show', `${ch.headSha}:${p}`], { raw: true }));
    }
    for (const f of extra) {
      for (const s of Object.values(sides)) {
        const dest = resolve(s.dir, f.path);
        if (!dest.startsWith(resolve(s.dir) + sep) || existsSync(dest)) throw new Error(`Cannot add ${f.path}: it must be a new file inside the project.`);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, f.text);
      }
    }
    for (const l of link) {
      const src = resolve(root, l);
      if (!existsSync(src)) {
        notes.push(`${l} was not linked: it does not exist in your project.`);
        continue;
      }
      let used = false;
      for (const s of Object.values(sides)) {
        const dest = join(s.dir, l);
        if (existsSync(dest)) {
          notes.push(`${l} is part of the code, so it was not linked into the ${s === sides.before ? 'old' : 'new'} code.`);
          continue;
        }
        mkdirSync(dirname(dest), { recursive: true });
        symlinkSync(src, dest, process.platform === 'win32' ? 'junction' : 'dir');
        links.push(dest);
        used = true;
      }
      if (used) linked.push(l);
    }
  } catch (e) {
    close();
    throw e;
  }

  /** Make tool output safe to post: no temp or home folder paths, no secrets. */
  const clean = (text) => {
    let t = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r\n?/g, '\n');
    for (const [forms, label] of swaps) {
      for (const f of forms) t = t.replace(new RegExp(escapeRe(f), process.platform === 'win32' ? 'gi' : 'g'), label);
    }
    return redact(t);
  };

  return { tmp, sides, linked, notes, clean, close };
}
