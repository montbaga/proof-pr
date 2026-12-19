import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from './run.mjs';

// Talks to Chrome or Edge directly through the DevTools protocol. No Playwright or other package needed.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function findBrowser() {
  const own = process.env.PROOF_PR_BROWSER || process.env.CHROME_PATH;
  if (own && existsSync(own)) return own;
  let candidates = [];
  if (process.platform === 'win32') {
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const local = process.env.LOCALAPPDATA || '';
    candidates = [
      join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      local && join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];
  } else if (process.platform === 'darwin') {
    candidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
  }
  for (const c of candidates) if (c && existsSync(c)) return c;
  if (process.platform !== 'win32') {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
      try {
        const r = run('which', [name]);
        if (r.code === 0 && r.out.trim()) return r.out.trim();
      } catch {}
    }
  }
  return null;
}

export const NO_ANSWER = 'The browser did not answer';

/**
 * Talks to the browser over its DevTools connection. Nothing waits forever: every request has a time limit, and when
 * the browser goes away, everything still waiting fails at once with the reason.
 */
export class Cdp {
  constructor(ws, { timeoutMs = 60000 } = {}) {
    this.ws = ws;
    this.timeoutMs = timeoutMs;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Set();
    this.waiters = new Set();
    this.closed = null;
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString('utf8'));
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      } else {
        for (const l of this.listeners) l(msg);
      }
    });
    ws.addEventListener('close', () => this.fail('The browser closed the connection.'));
    ws.addEventListener('error', () => this.fail('The connection to the browser failed.'));
  }

  /** The browser is gone: everything still waiting fails with this reason, and so does every later request. */
  fail(reason) {
    if (this.closed) return;
    this.closed = reason;
    for (const p of this.pending.values()) p.reject(new Error(reason));
    this.pending.clear();
    for (const w of this.waiters) w(new Error(reason));
  }

  send(method, params = {}, sessionId, timeoutMs = this.timeoutMs) {
    if (this.closed) return Promise.reject(new Error(this.closed));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${NO_ANSWER} (${method}) within ${Math.round(timeoutMs / 1000)} s.`));
      }, timeoutMs);
      const settle = (fn) => (value) => {
        clearTimeout(timer);
        fn(value);
      };
      this.pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
      try {
        this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      } catch (e) {
        this.pending.delete(id);
        settle(reject)(new Error(`Could not talk to the browser: ${e.message}`));
      }
    });
  }

  waitFor(method, sessionId, timeoutMs) {
    if (this.closed) return Promise.reject(new Error(this.closed));
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        this.listeners.delete(listener);
        this.waiters.delete(gone);
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(`The page did not finish loading within ${Math.round(timeoutMs / 1000)} s.`));
      }, timeoutMs);
      const listener = (msg) => {
        if (msg.method === method && msg.sessionId === sessionId) {
          done();
          resolve(msg.params);
        }
      };
      const gone = (e) => {
        done();
        reject(e);
      };
      this.listeners.add(listener);
      this.waiters.add(gone);
    });
  }
}

// Where the page ended up, whether it shows a password field (a login form), and whether it finished loading.
const PAGE_FACTS = `(() => { const shown = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  return { path: location.pathname, loginForm: [...document.querySelectorAll('input[type=password]')].some(shown),
    ready: document.readyState === 'complete' }; })()`;

// The first field on the page that is shown and matches one of these selectors, in this order.
const FIND_FIELD = `(list) => { for (const sel of list) { for (const el of document.querySelectorAll(sel)) {
  const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0 && !el.disabled) return el; } } return null; }`;

// Stops animations, blinking cursors and smooth scrolling so the same page always gives the same picture.
const CALM_CSS =
  '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';

export async function launchBrowser(path = findBrowser()) {
  if (!path) {
    throw new Error('No Chrome or Edge found. Install one, or set PROOF_PR_BROWSER to the browser program.');
  }
  if (typeof WebSocket !== 'function') throw new Error('Screenshots need Node 22 or newer.');
  const profile = mkdtempSync(join(tmpdir(), 'proof-pr-browser-'));
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    // On a busy machine the browser slows down pages it thinks are in the background, and a picture can wait forever.
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--hide-scrollbars',
    '--mute-audio',
    '--force-color-profile=srgb',
    'about:blank',
  ];
  // Newer Linux runners block Chrome's sandbox; CI machines are throwaway, so it is safe to turn off there.
  if (process.platform === 'linux' && process.env.CI) args.unshift('--no-sandbox');
  const child = spawn(path, args, { stdio: 'ignore', windowsHide: true });
  // If starting fails half-way, the browser is stopped and its folder removed, so nothing is left running.
  const giveUp = (message) => {
    if (child.exitCode === null) child.kill();
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
    return new Error(message);
  };
  const portFile = join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 30000;
  let lines = [];
  while (lines.length < 2) {
    if (child.exitCode !== null) throw giveUp('The browser closed right after starting.');
    if (Date.now() > deadline) throw giveUp('The browser did not start within 30 s.');
    await sleep(100);
    try {
      if (existsSync(portFile)) lines = readFileSync(portFile, 'utf8').split('\n').filter(Boolean);
    } catch (e) {
      // On Windows the file can still be locked while the browser writes it: try again in a moment.
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw giveUp(`Could not read the browser's address: ${e.message}`);
    }
  }
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0]}${lines[1]}`);
  try {
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('Could not connect to the browser.')), { once: true });
    });
  } catch (e) {
    throw giveUp(e.message);
  }
  const cdp = new Cdp(ws);
  child.once('exit', () => cdp.fail('The browser stopped.'));

  /** One try at one picture. Returns { png, status, missing, path, loginForm }. */
  async function shootOnce(url, { width = 1280, height = 900, mobile = false, full = false, selector, waitMs = 400, timeoutMs = 30000 } = {}, browserContextId) {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', ...(browserContextId ? { browserContextId } : {}) });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const s = (method, params) => cdp.send(method, params, sessionId);
    let onResponse = null;
    try {
      await s('Page.enable');
      await s('Network.enable');
      await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      if (mobile) await s('Emulation.setTouchEmulationEnabled', { enabled: true });
      await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await s('Page.addScriptToEvaluateOnNewDocument', {
        source: `document.addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(CALM_CSS)};document.head.appendChild(s);});`,
      });
      let status = null;
      onResponse = (msg) => {
        if (msg.sessionId === sessionId && msg.method === 'Network.responseReceived' && msg.params.type === 'Document' && status === null) {
          status = msg.params.response.status;
        }
      };
      cdp.listeners.add(onResponse);
      const loaded = cdp.waitFor('Page.loadEventFired', sessionId, timeoutMs);
      // If opening the page fails first, nobody waits for "loaded" any more; its later failure must not crash the run.
      loaded.catch(() => {});
      const nav = await s('Page.navigate', { url });
      if (nav.errorText) throw new Error(`Could not open ${url}: ${nav.errorText}`);
      await loaded;
      await s('Runtime.evaluate', {
        expression: 'document.fonts ? document.fonts.ready.then(() => true) : true',
        awaitPromise: true,
      });
      const facts = (await s('Runtime.evaluate', { expression: PAGE_FACTS, returnByValue: true })).result.value ?? {};
      const seen = { path: facts.path ?? null, loginForm: Boolean(facts.loginForm) };
      if (status !== null && status >= 400) return { png: null, status, missing: `the page answered ${status}`, ...seen };
      if (full || selector) {
        // Scroll through the page once, so parts that only appear when scrolled into view are shown.
        await s('Runtime.evaluate', {
          awaitPromise: true,
          expression: `(async () => { const wait = (ms) => new Promise((r) => setTimeout(r, ms));
            for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 20000); y += innerHeight) { scrollTo(0, y); await wait(60); }
            scrollTo(0, 0); await wait(100); })()`,
        });
      }
      await sleep(waitMs);

      let clip;
      if (selector) {
        const r = await s('Runtime.evaluate', {
          returnByValue: true,
          expression: `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
            const b = el.getBoundingClientRect(); return { x: b.left + scrollX, y: b.top + scrollY, width: b.width, height: b.height }; })()`,
        });
        const box = r.result.value;
        if (!box || box.width < 1 || box.height < 1) return { png: null, status, missing: `nothing matches ${selector}`, ...seen };
        clip = {
          x: Math.max(0, Math.floor(box.x)),
          y: Math.max(0, Math.floor(box.y)),
          width: Math.ceil(box.width),
          height: Math.min(Math.ceil(box.height), 8000),
          scale: 1,
        };
      } else if (full) {
        const m = await s('Page.getLayoutMetrics');
        const size = m.cssContentSize ?? m.contentSize;
        clip = { x: 0, y: 0, width, height: Math.min(Math.ceil(size.height), 8000), scale: 1 };
      }
      const shot = await s('Page.captureScreenshot', {
        format: 'png',
        ...(clip ? { clip, captureBeyondViewport: true } : {}),
      });
      return { png: Buffer.from(shot.data, 'base64'), status, missing: null, ...seen };
    } finally {
      if (onResponse) cdp.listeners.delete(onResponse);
      await cdp.send('Target.closeTarget', { targetId }, undefined, 10000).catch(() => {});
    }
  }

  /** When the browser does not answer, the picture is tried once more in a new tab. */
  async function shoot(url, options, browserContextId) {
    try {
      return await shootOnce(url, options, browserContextId);
    } catch (e) {
      if (cdp.closed || !e.message.startsWith(NO_ANSWER)) throw e;
      return shootOnce(url, options, browserContextId);
    }
  }

  /** Log in on the page at url in this browser session, the way a person would. The password is never shown. */
  async function login(browserContextId, { url, fields, click, timeoutMs = 20000 }) {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const s = (method, params) => cdp.send(method, params, sessionId);
    const evaluate = async (expression) => (await s('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    try {
      await s('Page.enable');
      const loaded = cdp.waitFor('Page.loadEventFired', sessionId, timeoutMs);
      loaded.catch(() => {});
      const nav = await s('Page.navigate', { url });
      if (nav.errorText) throw new Error(`Could not open the login page ${url}: ${nav.errorText}`);
      await loaded;
      const loginPath = (await evaluate(PAGE_FACTS))?.path;
      for (const f of fields) {
        // The field gets the text as if typed, so apps that listen to typing (React, Vue) see it too.
        const found = await evaluate(`(() => { const el = (${FIND_FIELD})(${JSON.stringify(f.find)}); if (!el) return false;
          el.focus(); if (el.select) el.select(); return true; })()`);
        if (!found) throw new Error(`The login page has no ${f.label} (looked for ${f.find.map((x) => `"${x}"`).join(', ')}). Say which with "fill" in the "login" setting.`);
        await s('Input.insertText', { text: f.value });
        await evaluate(`(() => { const el = document.activeElement; if (el) el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      }
      // A mark on this page: when it is gone, the browser has loaded a new page since.
      await evaluate('window.__proofPrLogin = true');
      const clicked = await evaluate(`(() => { const want = ${JSON.stringify(click ?? null)};
        const pw = document.querySelector('input[type=password]'); const form = (pw ?? document.activeElement)?.form;
        const button = want ? document.querySelector(want) : form?.querySelector('button[type=submit], input[type=submit], button:not([type])');
        if (button) { button.click(); return true; }
        if (want) return false;
        if (form) { form.requestSubmit ? form.requestSubmit() : form.submit(); return true; }
        return false; })()`);
      if (!clicked) throw new Error(click ? `The login page has no "${click}" to click.` : 'The login page has no button to log in with. Say which with "click" in the "login" setting.');
      // Wait until the app moved on: the login form is gone, or the browser is on another page (which may have a
      // password field of its own, like a settings page).
      // A new page that shows the same login form again means the app said no; give it a moment to move on first.
      const deadline = Date.now() + timeoutMs;
      let refused = 0;
      for (;;) {
        await sleep(300);
        let now = null;
        try {
          now = await evaluate(`({ ...${PAGE_FACTS}, fresh: !window.__proofPrLogin })`);
        } catch {}
        if (now?.ready && (!now.loginForm || now.path !== loginPath)) return { path: now.path };
        refused = now?.ready && now.fresh ? refused + 1 : 0;
        if (refused >= 6 || Date.now() > deadline) {
          throw new Error('After logging in, the page still shows the login form. Check the user and password, and that this user exists in the app that proof-pr starts.');
        }
      }
    } finally {
      await cdp.send('Target.closeTarget', { targetId }, undefined, 10000).catch(() => {});
    }
  }

  return {
    /**
     * Take one picture. Returns { png, status, missing, path, loginForm }: path is where the page ended up, and
     * loginForm says whether it shows a password field. When the browser is gone, it fails with the reason.
     */
    shoot: (url, options) => shoot(url, options),

    /**
     * A browser session of its own: cookies and stored data are kept between its pictures, and never shared with
     * another session. Used for one copy of an app, so the old and the new app never see each other's login.
     */
    async session() {
      const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
      return {
        shoot: (url, options) => shoot(url, options, browserContextId),
        login: (spec) => login(browserContextId, spec),
        close: () => cdp.send('Target.disposeBrowserContext', { browserContextId }, undefined, 10000).catch(() => {}),
      };
    },

    async close() {
      try {
        await cdp.send('Browser.close', {}, undefined, 5000);
      } catch {}
      ws.close();
      for (let i = 0; i < 50 && child.exitCode === null; i++) await sleep(100);
      if (child.exitCode === null) child.kill();
      for (let i = 0; i < 20; i++) {
        try {
          rmSync(profile, { recursive: true, force: true });
          break;
        } catch {
          await sleep(200);
        }
      }
    },
  };
}
