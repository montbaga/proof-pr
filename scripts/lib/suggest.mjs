import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { git, listFiles, isTestFile } from './git.mjs';
import { phpProject, phpSetup, nodeInstall } from './packages.mjs';

// Files that are tests you can run (not helpers or fixtures that live next to them).
const RUNNABLE = /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.py$|_test\.(go|py)$|_spec\.rb$|Tests?\.(java|cs|kt)$|Test\.php$/;
const IN_TEST_DIR = /(^|\/)(tests?|__tests__|specs?)\/[^/]+\.([cm]?[jt]sx?|py|rb)$/;
const HELPER = /(^|\/)(helpers?|fixtures?|utils?|setup|conftest|support|mocks?|__mocks__)([./]|$)/i;
const SOURCE = /\.([cm]?[jt]sx?|py|go|rb|rs|java|kt|cs|php|vue|svelte|swift)$/i;
// Names too common to say anything about which test uses a file.
const GENERIC = new Set(
  'index main app server utils util helpers helper types config constants styles style init mod lib common shared test tests src'.split(' '),
);
const WEIGHT = { changed: 3, uses: 2, named: 1 };

export const isRunnableTest = (p) => RUNNABLE.test(p) || (IN_TEST_DIR.test(p) && !HELPER.test(p));
const quote = (p) => (/[\s"']/.test(p) ? `"${p}"` : p);

export function detectRunner(root, files) {
  const pkgFile = join(root, 'package.json');
  if (existsSync(pkgFile)) {
    let script = '';
    try {
      script = JSON.parse(readFileSync(pkgFile, 'utf8')).scripts?.test ?? '';
    } catch {}
    const npm = (name, make) => ({ name, whole: 'npm test', make });
    const nodeTest = /(?:^|[&|;]\s*)([^&|;]*?\bnode\b[^&|;]*?--test)\b/.exec(script);
    if (nodeTest) {
      const cmd = nodeTest[1].trim().replace(/\s+/g, ' ');
      return npm('node --test', (f) => `${cmd} ${f.join(' ')}`);
    }
    if (/\btsx\b[^&|;]*--test\b/.test(script)) return npm('tsx --test', (f) => `npx tsx --test ${f.join(' ')}`);
    if (/\bvitest\b/.test(script)) return npm('vitest', (f) => `npx vitest run ${f.join(' ')}`);
    if (/\bjest\b/.test(script)) return npm('jest', (f) => `npx jest ${f.join(' ')}`);
    if (/\bmocha\b/.test(script)) return npm('mocha', (f) => `npx mocha ${f.join(' ')}`);
    if (/\bplaywright test\b/.test(script)) return npm('playwright', (f) => `npx playwright test ${f.join(' ')}`);
    if (script && !/no test specified/.test(script)) return npm('npm test', null);
  }
  // PHP with Composer. "php ..." works in sh and in the Windows command prompt, where vendor/bin/... would not.
  const php = phpProject(root);
  if (php && (php.phpunit || php.pest)) {
    const cmd = php.laravel ? 'php artisan test' : php.pest ? 'php vendor/bin/pest' : 'php vendor/bin/phpunit';
    return { name: cmd, whole: cmd, make: (f) => `${cmd} ${f.join(' ')}` };
  }
  if (files.some((f) => /(^|\/)(conftest\.py|pytest\.ini)$/.test(f) || /(^|\/)test_[^/]*\.py$|_test\.py$/.test(f))) {
    return { name: 'pytest', whole: 'python -m pytest', make: (f) => `python -m pytest ${f.join(' ')}` };
  }
  if (files.includes('go.mod')) {
    return {
      name: 'go test',
      whole: 'go test ./...',
      make: (f) => `go test ${[...new Set(f.map((x) => `./${posix.dirname(x.replace(/"/g, ''))}`))].join(' ')}`,
    };
  }
  if (files.includes('Cargo.toml')) return { name: 'cargo test', whole: 'cargo test', make: null };
  if (files.some((f) => /_spec\.rb$/.test(f))) {
    return { name: 'rspec', whole: 'bundle exec rspec', make: (f) => `bundle exec rspec ${f.join(' ')}` };
  }
  return null;
}

/** Which tests prove this change best, and the command that runs just those. */
export function suggestTests(root, ch) {
  const files = listFiles(root, ch.headSha);
  const tests = new Set(files.filter(isRunnableTest));
  const picks = new Map();
  const add = (file, kind, why) => {
    const p = picks.get(file) ?? { file, score: 0, why: [] };
    if (!p.why.includes(why)) {
      p.why.push(why);
      p.score += WEIGHT[kind];
    }
    picks.set(file, p);
  };

  for (const f of ch.files) if (f.status !== 'D' && tests.has(f.path)) add(f.path, 'changed', 'changed in this PR');

  for (const s of ch.files.filter((f) => f.status !== 'D' && !isTestFile(f.path) && SOURCE.test(f.path))) {
    const stem = posix.basename(s.path).replace(/\.[^.]+$/, '');
    if (stem.length < 3 || GENERIC.has(stem.toLowerCase())) continue;
    for (const t of tests) {
      if (posix.basename(t).toLowerCase().includes(stem.toLowerCase())) add(t, 'named', `named like ${s.path}`);
    }
    const hits = git(root, ['grep', '-l', '-I', '-w', '-F', '-e', stem, ch.headSha, '--'], { allowFail: true });
    for (const line of hits.out.split('\n')) {
      const p = line.slice(ch.headSha.length + 1).trim();
      if (tests.has(p)) add(p, 'uses', `uses ${s.path}`);
    }
  }

  const ranked = [...picks.values()].sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  const chosen = ranked.slice(0, 8);
  const runner = detectRunner(root, files);
  const subset = Boolean(runner?.make && chosen.length);
  const command = subset ? runner.make(chosen.map((t) => quote(t.file))) : (runner?.whole ?? null);
  return {
    tests: chosen.map((t) => ({ file: t.file, why: t.why.join('; ') })),
    more: Math.max(0, ranked.length - chosen.length),
    command,
    subset,
    whole: runner?.whole ?? null,
    runner: runner?.name ?? null,
  };
}

const PAGE = /\.html?$/i;
const STYLE_OR_COMPONENT = /\.(css|scss|sass|less|jsx|tsx|vue|svelte)$/i;
const ASSET = /\.(css|scss|sass|less|m?js|jsx|tsx?|vue|svelte)$/i;
const NOT_A_PAGE = /(^|\/)(node_modules|\.claude|dist|build|out|vendor|coverage)\//;

/**
 * Which pages a change can make look different: pages it edits, and every page that loads a changed file
 * (a page naming styles.css, app.js, ...). One changed stylesheet used by 100 pages finds all 100. Test files
 * and code no page loads do not count. Null when no page can look different.
 */
export function suggestPages(root, ch) {
  const live = ch.files.filter((f) => f.status !== 'D' && !isTestFile(f.path) && !NOT_A_PAGE.test(f.path));
  const changedPages = live.filter((f) => PAGE.test(f.path)).map((f) => f.path);
  const assets = live.filter((f) => ASSET.test(f.path)).map((f) => f.path);
  if (!changedPages.length && !assets.length) return null;
  const pages = new Set(changedPages);

  // Pages that load a changed file, found by its name. A stylesheet written as .scss is loaded as .css, and a
  // .ts or .jsx file as .js.
  const names = new Set();
  for (const a of assets) {
    const name = posix.basename(a);
    const stem = name.replace(/\.[^.]+$/, '');
    names.add(name);
    if (/\.(scss|sass|less)$/i.test(name)) names.add(`${stem}.css`);
    if (/\.(tsx?|jsx|mjs)$/i.test(name)) names.add(`${stem}.js`);
  }
  if (names.size) {
    const r = git(root, ['grep', '-l', '-F', ...[...names].flatMap((n) => ['-e', n]), ch.headSha, '--', '*.html', '*.htm'], { allowFail: true });
    for (const line of r.code === 0 ? r.out.split('\n') : []) {
      const p = line.slice(ch.headSha.length + 1).trim();
      if (p && !NOT_A_PAGE.test(p)) pages.add(p);
    }
  }

  // Styles or components that no page names (a bundled app): the nearest index.html above them.
  const unnamed = assets.filter((a) => STYLE_OR_COMPONENT.test(a));
  if (!pages.size && unnamed.length) {
    const all = new Set(listFiles(root, ch.headSha));
    for (const a of unnamed) {
      for (let d = posix.dirname(a); ; d = posix.dirname(d)) {
        const candidate = d === '.' ? 'index.html' : `${d}/index.html`;
        if (all.has(candidate)) {
          pages.add(candidate);
          break;
        }
        if (d === '.' || d === '/') break;
      }
    }
  }
  if (!pages.size && !unnamed.length) return null;

  const list = [...pages].sort();
  return { changed: [...changedPages, ...assets], pages: list, total: list.length, serve: devServer(root) };
}

/**
 * An app that runs on its own server ("npm run dev" with Vite, Next.js, ...): { command, port }, or null. Not for
 * PHP apps: there "npm run dev" only serves the styles and scripts, and the pages come from PHP.
 */
export function devServer(root) {
  const pkgFile = join(root, 'package.json');
  if (!existsSync(pkgFile) || existsSync(join(root, 'composer.json'))) return null;
  try {
    const scripts = JSON.parse(readFileSync(pkgFile, 'utf8')).scripts ?? {};
    const dev = scripts.dev ?? scripts.start ?? '';
    // Vite first: "remix vite:dev" runs on Vite's port.
    const tool = ['vite', 'astro', 'next', 'react-scripts', 'nuxt', 'remix'].find((t) => new RegExp(`\\b${t}\\b`).test(dev));
    if (!tool) return null;
    const command = `npm run ${scripts.dev ? 'dev' : 'start'}`;
    return { command, port: { vite: 5173, astro: 4321 }[tool] ?? 3000, tool, install: nodeInstall(root)?.copy ?? null };
  } catch {
    return null;
  }
}

/**
 * The address of the page a Next.js file draws: app/blog/page.tsx and pages/blog.tsx are /blog. Null for other
 * files, and for pages with a [parameter] in their address, which need real values to show anything.
 */
export function nextRoute(path) {
  const app = /^(?:src\/)?app\/(?:(.*)\/)?page\.(?:[cm]?[jt]sx?|mdx?)$/.exec(path);
  const pages = /^(?:src\/)?pages\/(.+)\.(?:[cm]?[jt]sx?|mdx?)$/.exec(path);
  let parts;
  if (app) parts = (app[1] ?? '').split('/').filter((p) => p && !/^\(.*\)$/.test(p) && !p.startsWith('@'));
  else if (pages && !/^api\//.test(pages[1]) && !/(^|\/)_[^/]*$/.test(pages[1])) parts = pages[1].split('/').filter((p) => p !== 'index');
  else return null;
  if (parts.some((p) => p.includes('['))) return null;
  return `/${parts.join('/')}`;
}

/** The addresses to open on an app's own server: the pages this change draws, else the home page. */
function serverPages(s, ch) {
  const routes = new Set();
  for (const f of s.serve.tool === 'next' ? ch.files : []) {
    const r = f.status !== 'D' ? nextRoute(f.path) : null;
    if (r) routes.add(r);
  }
  for (const p of s.pages) routes.add(`/${p.replace(/(^|\/)index\.html?$/i, '$1')}`);
  // Shared styles or components (globals.css, a layout, a button) change other pages too: the home page shows them.
  if (!routes.size || s.changed.some((f) => STYLE_OR_COMPONENT.test(f) && !nextRoute(f))) routes.add('/');
  return [...routes].sort();
}

/** A Laravel app runs on PHP's own server: { command, port }, or null. */
export function laravelServer(root) {
  if (!phpProject(root)?.laravel) return null;
  return { command: 'php artisan serve --host=127.0.0.1 --port=8000', port: 8000, tool: 'laravel' };
}

/** The simple GET pages in a routes/web.php: { uri, view, controller }. Pages with a {parameter} are left out. */
export function laravelRoutes(text) {
  const routes = [];
  for (const part of String(text ?? '').split(/(?=Route::)/)) {
    const m = /^Route::(get|view)\(\s*['"]([^'"]*)['"]\s*,\s*([\s\S]*)/.exec(part);
    if (!m || m[2].includes('{')) continue;
    const view = (m[1] === 'view' ? /^['"]([\w./-]+)['"]/ : /\bview\(\s*['"]([\w./-]+)['"]/).exec(m[3])?.[1] ?? null;
    const controller = (/^\[\s*\\?([\w\\]+)::class/.exec(m[3]) ?? /^['"]([\w\\]+)@\w+['"]/.exec(m[3]))?.[1].split('\\').pop() ?? null;
    routes.push({ uri: `/${m[2].replace(/^\/+|\/+$/g, '')}`, view, controller });
  }
  return routes;
}

// Laravel files that can change how a page looks.
const LARAVEL_LOOK = /^(resources\/(views|css|js|sass|scss)\/|public\/|lang\/|routes\/web\.php$|app\/Http\/Controllers\/|app\/View\/|app\/Livewire\/|(tailwind|vite)\.config\.)/;

/**
 * The pages of a Laravel app this change can make look different, or null when it changes none. A changed view or
 * controller gives the pages that use it, a new route its page, and anything else (a layout, a component, the
 * styles) the home page.
 */
export function laravelPages(root, ch) {
  const changed = ch.files.filter((f) => f.status !== 'D' && !isTestFile(f.path) && LARAVEL_LOOK.test(f.path)).map((f) => f.path);
  if (!changed.length) return null;
  const read = (sha) => {
    const r = git(root, ['show', `${sha}:routes/web.php`], { allowFail: true });
    return r.code === 0 ? laravelRoutes(r.out) : [];
  };
  const routes = read(ch.headSha);
  const before = new Set(read(ch.baseSha).map((r) => r.uri));
  const pages = new Set();
  const explained = new Set();
  for (const r of routes) {
    const viewFile = r.view && `resources/views/${r.view.replace(/\./g, '/')}.blade.php`;
    const controllerFile = r.controller && changed.find((f) => f.startsWith('app/Http/Controllers/') && posix.basename(f) === `${r.controller}.php`);
    if (viewFile && changed.includes(viewFile)) explained.add(viewFile);
    if (controllerFile) explained.add(controllerFile);
    if (explained.has(viewFile) || controllerFile || !before.has(r.uri)) pages.add(r.uri);
  }
  if (changed.some((f) => !explained.has(f))) pages.add('/');
  return [...pages].sort();
}

/**
 * How each copy of a Laravel app gets ready to show its pages: the project's setup (Composer, .env, key), its styles
 * and scripts built when it has a build script, and its database tables.
 */
function laravelSetup(root, link, setup, committed, seed = false) {
  const php = phpProject(root);
  let scripts = {};
  try {
    scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {};
  } catch {}
  const node = nodeInstall(root, { committed });
  const build = node && !node.pnp && scripts.build ? `${node.copy} && npm run build` : null;
  return {
    link: build ? [].concat(link).filter((l) => l !== 'node_modules') : [].concat(link),
    // With a login, the database also gets its seed data, where a Laravel app keeps its test user.
    setup: [setup ?? phpSetup(php), build, `php artisan migrate --force --no-interaction${seed ? ' --seed' : ''}`].filter(Boolean).join(' && '),
  };
}

// "auto" photographs every page a change can make look different, up to MAX_AUTO_PAGES. Phone-size pictures
// too when there are no more than PHONE_UP_TO pages, so a change to 100 pages still finishes in a few minutes.
export const MAX_AUTO_PAGES = 100;
export const PHONE_UP_TO = 10;

// The copies hold only what is committed: a lock file the pipeline just wrote is not there.
const committedFiles = (root, ch) => (ch ? new Set(listFiles(root, ch.headSha)) : undefined);

/**
 * A dev server or a build follows a linked node_modules back to the project folder: Next.js refuses it, and Vite
 * would write its cache there. So each copy installs its own packages instead of the linked node_modules.
 */
function ownPackages(root, ch, link, setup) {
  const install = nodeInstall(root, { committed: committedFiles(root, ch) })?.copy;
  if (!install || ![].concat(link).includes('node_modules')) return { link: [].concat(link), setup };
  return { link: [].concat(link).filter((l) => l !== 'node_modules'), setup: [install, setup].filter(Boolean).join(' && ') };
}

/**
 * What to photograph for this change. setting: the "shots" setting.
 * - a list: exactly those pages;  - false: nothing;
 * - "auto": the pages this change can make look different (see suggestPages). Nothing when no page can, so a
 *   site with thousands of pages is still quick.
 * An app with its own server (Vite, Next.js, ...) is started in each copy of the code, unless servers is false.
 * link and setup are the project's settings; seed: the project logs in first (a Laravel app gets its seed data).
 */
export function shotPlan(setting, root, ch, { link = [], setup, servers = true, seed = false } = {}) {
  // An app's own server installs its own packages in each copy, unless the entry says how itself.
  const withPackages = (shot) => {
    if (!shot.serve || shot.link !== undefined || shot.setup !== undefined) return shot;
    const own = ownPackages(root, ch, link, setup);
    return own.setup === setup ? shot : { ...shot, ...own };
  };
  if (setting === false) return { list: [], off: true };
  if (setting !== 'auto') return { list: [].concat(setting ?? []).map(withPackages) };
  const laravel = servers ? laravelServer(root) : null;
  if (laravel) {
    const all = laravelPages(root, ch);
    if (!all) return { list: [], noPage: true };
    const pages = all.slice(0, MAX_AUTO_PAGES);
    const shot = { serve: laravel.command, port: laravel.port, page: pages, phone: pages.length <= PHONE_UP_TO, ...laravelSetup(root, link, setup, committedFiles(root, ch), seed) };
    return { list: [shot], more: all.length - pages.length };
  }
  const s = suggestPages(root, ch);
  if (s?.serve && servers) {
    const all = serverPages(s, ch);
    const pages = all.slice(0, MAX_AUTO_PAGES);
    return { list: [withPackages({ serve: s.serve.command, port: s.serve.port, page: pages, phone: pages.length <= PHONE_UP_TO })], more: all.length - pages.length };
  }
  if (!s?.pages.length) return { list: [], noPage: true };
  if (s.serve) return { list: [], serve: s.serve };
  const pages = s.pages.slice(0, MAX_AUTO_PAGES);
  return { list: [{ page: pages, phone: pages.length <= PHONE_UP_TO }], more: s.total - pages.length };
}

/** Does the project have web pages? Then setup-ci turns automatic screenshots on. */
export function hasWebPages(files) {
  return files.some((f) => PAGE.test(f) && !NOT_A_PAGE.test(f));
}

const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/**
 * How to ask an app's API for this change. setting: the "api" setting, a list of questions ("/api/price") or
 * { "ask": [...], "serve", "port", "setup", "link", "ignore" }. The app is started the way its screenshots are:
 * "serve" when set, else Laravel's own server, else the dev server (Next.js, Nuxt, Remix, Astro, Vite).
 * Returns { ask, ignore, serve, port, setup, link }, or { error }.
 */
export function apiPlan(setting, root, ch, { link = [], setup } = {}) {
  const s = Array.isArray(setting) || typeof setting === 'string' ? { ask: setting } : object(setting);
  const ask = [].concat(s.ask ?? []).filter(Boolean);
  if (!ask.length) return { error: 'No questions to ask. Add them in .proof-pr.json, for example "api": ["/api/health"].' };
  const base = { ask, ignore: [].concat(s.ignore ?? []) };
  const ownLink = s.link ?? link;
  const ownSetup = s.setup ?? setup;
  if (s.serve) return { ...base, serve: s.serve, port: Number(s.port ?? 3000), setup: ownSetup, link: [].concat(ownLink) };
  const laravel = laravelServer(root);
  if (laravel) return { ...base, serve: laravel.command, port: laravel.port, ...laravelSetup(root, ownLink, ownSetup, committedFiles(root, ch)) };
  const dev = devServer(root);
  if (dev) {
    const packages = s.link !== undefined || s.setup !== undefined ? { link: [].concat(ownLink), setup: ownSetup } : ownPackages(root, ch, link, setup);
    return { ...base, serve: dev.command, port: Number(s.port ?? dev.port), ...packages };
  }
  return { error: 'proof-pr does not know how to start this app. Add "serve" (the command that starts it) and "port" to "api" in .proof-pr.json.' };
}

// Where each build tool puts what the browser downloads. The first folder that exists after the build is measured.
const OUT = {
  next: ['.next/static'],
  nuxt: ['.output/public', 'dist'],
  astro: ['dist'],
  'react-scripts': ['build'],
  remix: ['build/client', 'public/build'],
  vite: ['dist', 'build', '.svelte-kit/output/client', 'public/build'],
  parcel: ['dist'],
};
const ANY_OUT = ['dist', 'build', 'out', 'public/build'];

/** A Node project's build: { build, out, tool }, or null when package.json has no build script. */
export function buildTool(root) {
  const pkgFile = join(root, 'package.json');
  if (!existsSync(pkgFile)) return null;
  let script = '';
  try {
    script = JSON.parse(readFileSync(pkgFile, 'utf8')).scripts?.build ?? '';
  } catch {}
  if (!script) return null;
  const found = ['next', 'nuxi', 'nuxt', 'astro', 'react-scripts', 'remix', 'vite', 'parcel'].find((t) => new RegExp(`\\b${t}\\b`).test(script));
  const tool = found === 'nuxi' ? 'nuxt' : (found ?? null);
  // Laravel builds its styles and scripts into public/build.
  const out = phpProject(root)?.laravel ? ['public/build'] : (OUT[tool] ?? ANY_OUT);
  return { build: 'npm run build', out, tool };
}

/**
 * How to build the old and the new code for the download size. setting: the "size" setting, "auto" or
 * { "build", "out", "setup", "link" }. Each copy installs its own packages, because a build writes its cache there.
 * Returns { build, out, setup, link }, or { error }.
 */
export function sizePlan(setting, root, ch, { link = [], setup } = {}) {
  const s = object(setting);
  const found = buildTool(root);
  const build = s.build ?? found?.build;
  if (!build) {
    return { error: 'No build command found. Add one in .proof-pr.json, for example "size": { "build": "npm run build", "out": "dist" }.' };
  }
  const out = [].concat(s.out ?? found?.out ?? ANY_OUT);
  if (s.link !== undefined || s.setup !== undefined) return { build, out, setup: s.setup ?? setup, link: [].concat(s.link ?? link) };
  const install = nodeInstall(root, { committed: committedFiles(root, ch) })?.copy;
  const ownLink = [].concat(link).filter((l) => l !== 'node_modules');
  // A Laravel app's styles and scripts are built with Node alone: no PHP packages needed.
  if (phpProject(root)?.laravel) return { build, out, setup: install, link: ownLink };
  const steps = setup && install && setup.includes(install) ? [setup] : [install, setup];
  return { build, out, setup: steps.filter(Boolean).join(' && ') || undefined, link: ownLink };
}
