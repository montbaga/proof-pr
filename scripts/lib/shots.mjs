import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, resolveBase, changeSet, commonDir, short, shownBase, baseLabel } from './git.mjs';
import { openWorktrees } from './worktrees.mjs';
import { launchBrowser } from './browser.mjs';
import { serveFolder, startServer, resolveInside } from './serve.mjs';
import { runShell } from './run.mjs';
import { comparePng, cropRows, pngSize } from './png.mjs';
import { hashText, codeSpan } from './blocks.mjs';
import { saveRecord, newId } from './prove.mjs';
import { detect } from './scm.mjs';
import { loadConfig } from './config.mjs';
import { loginPlan, hideSecrets, LOGIN_PAGE } from './login.mjs';

const LOGIN_HELP = 'https://github.com/montbaga/proof-pr#pages-behind-a-login';

export const SHOT_LINK = /proof-pr-shot:\/\/([0-9a-f]{12})\/([\w.-]+\.png)/g;
export const shotsDir = (root, id) => join(commonDir(root), 'proof-pr', 'shots', id);

const VIEWS = { desktop: { width: 1280, height: 900, mobile: false }, phone: { width: 390, height: 844, mobile: true } };
const MARGIN = 120;
const MAX_TALL = 1600;

const slug = (s) =>
  s
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 50) || 'home';

function describe(diff, before, after) {
  if (!before.png && !after.png) return `Could not take either picture (old: ${before.missing}; new: ${after.missing}).`;
  if (!before.png) return `New: this was not on the old page (${before.missing}).`;
  if (!after.png) return `Gone: this is no longer on the new page (${after.missing}).`;
  if (!diff) return 'Could not compare the two pictures.';
  if (diff.changed === 0) return 'No visible change.';
  const pct = diff.percent < 0.1 ? 'less than 0.1%' : `about ${diff.percent.toFixed(1)}%`;
  const areas = diff.boxes?.length ?? 0;
  let text = `${areas} area${areas === 1 ? '' : 's'} changed (${pct} of the picture), between ${diff.rows.top} px and ${diff.rows.bottom} px from the top of the page.`;
  if (diff.sizeChanged) text += ` The page size changed too (${before.size.width}×${before.size.height} → ${after.size.width}×${after.size.height}).`;
  const skipped = [];
  if (diff.moved) skipped.push(`${diff.moved} area${diff.moved === 1 ? '' : 's'} that only moved`);
  if (diff.unstable) skipped.push('parts that change on every load, like live timings');
  if (skipped.length) text += ` Not boxed: ${skipped.join(', and ')}.`;
  return text;
}

// Up to this many page-and-width pairs, every one is shown with its pictures. With more, a table lists them all
// and pictures show only the biggest changes, so a change to 100 pages still gives a comment people can read.
const SHOW_ALL = 6;
const SHOW_CHANGED = 10;

function shortStatus(e) {
  if (e.loginWall) return 'login form';
  if (e.before.missing && e.after.missing) return 'not found';
  if (e.before.missing) return 'new page';
  if (e.after.missing) return 'gone';
  if (!e.diff) return 'could not compare';
  if (!e.diff.changed) return 'no visible change';
  return `${e.diff.boxes} area${e.diff.boxes === 1 ? '' : 's'} changed`;
}

export async function shots(cwd, opts = {}) {
  const pages = [...new Set([].concat(opts.page ?? []).filter(Boolean))];
  if (!pages.length) throw new Error('Say which page to photograph: --page <file or path>, for example --page index.html');
  const root = repoRoot(cwd);
  const baseRef = resolveBase(root, opts.base);
  const ch = changeSet(root, baseRef);
  if (ch.baseSha === ch.headSha) throw new Error(`Nothing to compare: this branch has nothing that ${shownBase(baseRef)} does not have.`);
  // Pages behind a login: an app with its own server can be logged in to first (the "login" setting).
  const loginSetting = opts.login !== undefined ? opts.login : opts.serve ? loadConfig(root).login : undefined;
  const login = opts.serve && loginSetting ? loginPlan(loginSetting, opts.env ?? process.env) : null;
  if (login?.error) throw new Error(login.error);

  // Azure DevOps, Bitbucket, Gitea and Forgejo show comments in a narrow column, where two pictures side by side
  // become small. There they go one under the other, each as wide as the comment. "layout": "side" or "stacked" chooses.
  let stacked = opts.layout === 'stacked';
  if (!opts.layout) {
    try {
      stacked = ['azure', 'bitbucket', 'gitea'].includes(detect(root, opts.env ?? process.env)?.kind);
    } catch {}
  }

  const views = [['desktop', { ...VIEWS.desktop, width: Number(opts.width ?? 1280) }]];
  if (opts.phone) views.push(['phone', VIEWS.phone]);
  const siteRoot = opts.root ?? '.';
  const timeoutMs = Math.max(1, Number(opts.timeout ?? 600)) * 1000;
  const id = newId();
  const outDir = shotsDir(root, id);
  mkdirSync(outDir, { recursive: true });
  const many = pages.length * views.length > SHOW_ALL;
  const beforeLabel = `Before: ${baseLabel(baseRef, ch.baseSha, codeSpan)}`;
  const afterLabel = `After: this PR at ${codeSpan(short(ch.headSha))}`;
  const usedNames = new Set();

  // Compare one page at one width right away, crop to the part that changed, and save its pictures. Only what the
  // note needs is kept, so many pages never pile up in memory. In a long list, pages with no visible change get a
  // line in the table, not pictures.
  const finish = (page, viewName, view, before, after, afterAgain) => {
    for (const r of [before, after]) if (r.png) r.size = pngSize(r.png);
    let diff = null;
    if (before.png && after.png) {
      try {
        diff = comparePng(before.png, after.png, { afterAgain });
      } catch {}
    }
    const e = {
      page,
      viewName,
      before: { missing: before.png ? null : before.missing },
      after: { missing: after.png ? null : after.missing },
      diff: diff && { changed: diff.changed, percent: diff.percent, boxes: diff.boxes?.length ?? 0 },
      text: describe(diff, before, after),
      changed: !diff || diff.changed > 0,
      // The page showed a login form, but it is not a login page itself: it needs a login to be seen.
      loginWall: Boolean(before.loginForm || after.loginForm) && !LOGIN_PAGE.test(page),
      names: [],
      lines: null,
    };
    if (many && !e.changed) return e;

    // Long pages are cut to the changed part (or the top, if nothing changed), so the pictures stay readable.
    const fullHeight = Math.max(before.size?.height ?? 0, after.size?.height ?? 0);
    let top = 0;
    let bottom = fullHeight - 1;
    let outsideCut = 0;
    if (!opts.selector && !opts.noCrop && bottom + 1 > MAX_TALL) {
      if (diff?.rows) {
        if (diff.rows.bottom - diff.rows.top + 2 * MARGIN <= MAX_TALL) {
          top = Math.max(0, diff.rows.top - MARGIN);
          bottom = Math.min(bottom, diff.rows.bottom + MARGIN, top + MAX_TALL - 1);
        } else {
          const boxes = diff.boxes ?? [];
          const area = (b) => (b.right - b.x + 1) * (b.bottom - b.y + 1);
          let bestScore = -1;
          for (const anchor of boxes) {
            const wTop = Math.max(0, Math.min(fullHeight - MAX_TALL, anchor.y - MARGIN));
            const wBottom = Math.min(fullHeight - 1, wTop + MAX_TALL - 1);
            const inside = boxes.filter((b) => b.y >= wTop && b.bottom <= wBottom);
            const score = inside.reduce((n, b) => n + area(b), 0);
            if (score > bestScore) {
              bestScore = score;
              top = wTop;
              const lastBottom = inside.length ? Math.max(...inside.map((b) => b.bottom)) : anchor.bottom;
              bottom = Math.min(wBottom, Math.max(top, lastBottom + MARGIN));
            }
          }
          outsideCut = boxes.filter((b) => b.bottom < top || b.y > bottom).length;
        }
      } else {
        bottom = view.height - 1;
      }
    }
    if (outsideCut) {
      e.text += ` (${outsideCut} other changed area${outsideCut === 1 ? ' is' : 's are'} outside this ${top}-${bottom} px cut.)`;
    }
    const cut = (buf) => (top === 0 && bottom + 1 >= pngSize(buf).height ? buf : cropRows(buf, top, bottom));
    let base = `${slug(page)}${opts.selector ? '-part' : ''}-${viewName}`;
    for (let n = 2; usedNames.has(base); n++) base = `${slug(page)}-${n}${opts.selector ? '-part' : ''}-${viewName}`;
    usedNames.add(base);
    const save = (name, buf) => {
      writeFileSync(join(outDir, name), buf);
      e.names.push(name);
      return `proof-pr-shot://${id}/${name}`;
    };
    const cell = (r, side) => (r.png ? `![${side}](${save(`${base}-${side}.png`, cut(r.png))})` : `Not on this version (${r.missing})`);
    const beforeCell = cell(before, 'before');
    const afterCell = cell(after, 'after');
    const wasCut = top > 0 || bottom + 1 < fullHeight;
    const pictures = stacked
      ? [beforeLabel, '', beforeCell, '', afterLabel, '', afterCell]
      : [`| ${beforeLabel} | ${afterLabel} |`, '|---|---|', `| ${beforeCell} | ${afterCell} |`];
    e.lines = [
      `**Page ${codeSpan(page)}, ${view.width} px wide${viewName === 'phone' ? ' (phone)' : ''}**` +
        `${opts.selector ? `, only ${codeSpan(opts.selector)}` : ''}${wasCut ? `, cut to ${top}-${bottom} px from the top` : ''}`,
      '',
      ...pictures,
      '',
      `**What changed:** ${e.text}`,
    ];
    if (diff && diff.changed > 0) {
      e.lines.push('', '<details><summary>Show where it changed (red boxes)</summary>', '', `![Difference](${save(`${base}-diff.png`, cut(diff.png))})`, '', '</details>');
    }
    return e;
  };

  const wt = openWorktrees(root, ch, { bring: opts.bring ?? [], link: opts.link ?? [] });
  const entries = [];
  let browser;
  let cleaned = false;
  try {
    browser = await launchBrowser();
    const sides = ['before', 'after'];
    if (opts.setup) {
      for (const side of sides) {
        const r = runShell(opts.setup, { cwd: wt.sides[side].dir, timeoutMs });
        if (r.code !== 0) throw new Error(`The setup command failed on the ${side === 'before' ? 'old' : 'new'} code:\n${wt.clean(r.output).slice(-1500)}`);
      }
    }
    const shotOptions = (view) => ({ ...view, full: !opts.selector, selector: opts.selector, waitMs: Number(opts.wait ?? 400) });
    if (opts.serve) {
      // An app with its own server: one copy at a time, on its port, each in a browser session of its own, so the
      // old and the new app never see each other's cookies or login.
      const raw = {};
      for (const side of sides) {
        const server = await startServer(opts.serve, { cwd: wt.sides[side].dir, port: Number(opts.port ?? 3000) });
        const session = await browser.session();
        try {
          let notLoggedIn = null;
          if (login) {
            try {
              await session.login({ url: `http://${server.host}:${server.port}${login.page}`, fields: login.fields, click: login.click });
            } catch (e) {
              notLoggedIn = { png: null, missing: `proof-pr could not log in: ${hideSecrets(e.message, login.secrets).replace(/\.$/, '')}` };
            }
          }
          for (const page of pages) {
            for (const [viewName, view] of views) {
              const key = `${page}|${viewName}`;
              raw[key] ??= {};
              const url = `http://${server.host}:${server.port}/${page.replace(/^\/+/, '')}`;
              raw[key][side] = notLoggedIn ?? (await session.shoot(url, shotOptions(view)));
              // The new page is photographed twice: what differs between the two changes on every load.
              if (side === 'after' && raw[key].after.png) raw[key].afterAgain = (await session.shoot(url, shotOptions(view))).png;
            }
          }
        } finally {
          await session.close();
          await server.close();
        }
      }
      for (const page of pages) {
        for (const [viewName, view] of views) {
          const r = raw[`${page}|${viewName}`];
          entries.push(finish(page, viewName, view, r.before, r.after, r.afterAgain));
        }
      }
    } else {
      // Plain files: both copies are served at once, so each page is photographed old and new back to back.
      const servers = {};
      for (const side of sides) servers[side] = await serveFolder(join(wt.sides[side].dir, siteRoot));
      try {
        for (const page of pages) {
          for (const [viewName, view] of views) {
            const shot = async (side) => {
              if (!resolveInside(join(wt.sides[side].dir, siteRoot), page)) return { png: null, missing: 'the file is not in this version of the code' };
              return browser.shoot(`http://127.0.0.1:${servers[side].port}/${page.replace(/^\/+/, '')}`, shotOptions(view));
            };
            const before = await shot('before');
            const after = await shot('after');
            const afterAgain = after.png ? (await shot('after')).png : null;
            entries.push(finish(page, viewName, view, before, after, afterAgain));
          }
        }
      } finally {
        for (const s of Object.values(servers)) await s.close();
      }
    }
  } finally {
    if (browser) await browser.close();
    cleaned = wt.close({ keep: opts.keep }).cleaned;
  }

  // A few pages: every one with its pictures. Many: a table of all of them, and pictures of the biggest changes.
  let shown = entries;
  const table = [];
  if (many) {
    const size = (e) => (e.diff ? e.diff.percent : 100);
    const changed = entries.filter((e) => e.changed).sort((a, b) => size(b) - size(a));
    shown = changed.slice(0, SHOW_CHANGED);
    for (const e of changed.slice(SHOW_CHANGED)) for (const n of e.names.splice(0)) rmSync(join(outDir, n), { force: true });
    const changedPages = new Set(changed.map((e) => e.page));
    const order = [...new Set([...changed.map((e) => e.page), ...pages])];
    const status = new Map(entries.map((e) => [`${e.page}|${e.viewName}`, shortStatus(e)]));
    const cols = views.map(([n]) => (n === 'phone' ? 'Phone' : 'Desktop'));
    table.push(
      `**${pages.length} pages checked:** ${changedPages.size} look different, ${pages.length - changedPages.size} do not.`,
      '',
      `| Page | ${cols.join(' | ')} |`,
      `|---|${cols.map(() => '---').join('|')}|`,
      ...order.map((p) => `| ${codeSpan(p)} | ${views.map(([n]) => status.get(`${p}|${n}`)).join(' | ')} |`),
      '',
    );
    if (shown.length) table.push(`Pictures of the ${shown.length === 1 ? 'one change' : `${shown.length} biggest changes`}:`);
    if (changed.length > shown.length) table.push('', `${changed.length - shown.length} more changed page views are listed in the table without pictures.`);
  }
  const sections = shown.map((e) => e.lines.join('\n'));
  const files = shown.flatMap((e) => e.names);

  const facts = [];
  if (opts.serve) facts.push(`- Served with ${codeSpan(opts.serve)} on port ${Number(opts.port ?? 3000)}`);
  else if (siteRoot !== '.') facts.push(`- Pages served from ${codeSpan(siteRoot)}`);
  if (login) facts.push(`- Logged in on ${codeSpan(login.page)} first, in a browser session of its own for the old and for the new code`);
  if (opts.setup) facts.push(`- Setup command (run on both): ${codeSpan(opts.setup)}`);
  if (wt.linked.length) facts.push(`- Linked from the project folder (the same for both): ${wt.linked.map(codeSpan).join(', ')}`);
  facts.push('- Animations were turned off so both pictures are taken the same way, and the new page was photographed twice to spot parts that change on every load.');

  // Pages that only showed a login form: say so, and how to let proof-pr in.
  const walls = [...new Set(entries.filter((e) => e.loginWall).map((e) => e.page))];
  const lock = [];
  if (walls.length && opts.serve) {
    const n = walls.length;
    const list = `${walls.slice(0, 8).map(codeSpan).join(', ')}${n > 8 ? `, and ${n - 8} more` : ''}`;
    const which = n === 1 ? 'A page' : `${n} pages`;
    lock.push(
      login
        ? `🔒 **${which} still showed a login form after proof-pr logged in:** ${list}. Check the \`"login"\` setting in \`.proof-pr.json\`.`
        : `🔒 **${which} showed a login form instead of the page:** ${list}. proof-pr only saw the login screen. To photograph ${n === 1 ? 'it' : 'them'}, give proof-pr a test user: add \`"login"\` to \`.proof-pr.json\` ([how](${LOGIN_HELP})).`,
      '',
    );
  }

  const inner = [...facts, '', ...lock, ...(table.length ? [table.join('\n'), ''] : []), sections.join('\n\n')].join('\n').trimEnd();
  const block = `<!-- proof-pr:shots id=${id} -->\n\n${inner}\n\n<!-- /proof-pr:shots -->`;
  const record = {
    id,
    kind: 'shots',
    baseRef,
    baseSha: ch.baseSha,
    headSha: ch.headSha,
    pages,
    files,
    loginWall: walls,
    summary: entries.filter((e) => e.changed).slice(0, 20).map((e) => `${e.page} (${e.viewName}): ${e.text}`),
    block,
    blockHash: hashText(inner),
    createdAt: new Date().toISOString(),
  };
  saveRecord(root, record);
  return {
    id,
    block,
    files: files.map((f) => join(outDir, f)),
    changed: sections.length,
    loginWall: walls,
    notes: wt.notes,
    cleaned,
    record,
  };
}

/** Local files behind every picture link in a note, and the ones that are missing. */
export function shotFiles(root, md) {
  const found = [];
  const missing = [];
  const seen = new Set();
  for (const m of md.matchAll(SHOT_LINK)) {
    if (seen.has(m[0])) continue;
    seen.add(m[0]);
    const file = join(shotsDir(root, m[1]), m[2]);
    (existsSync(file) ? found : missing).push({ link: m[0], id: m[1], name: m[2], file });
  }
  return { found, missing };
}
