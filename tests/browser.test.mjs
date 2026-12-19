import test from 'node:test';
import assert from 'node:assert/strict';
import { Cdp, NO_ANSWER } from '../scripts/lib/browser.mjs';

// A stand-in for the browser's DevTools connection: keeps what was sent, and answers only when told to.
class FakeSocket extends EventTarget {
  sent = [];
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  answer(msg) {
    const e = new Event('message');
    e.data = JSON.stringify(msg);
    this.dispatchEvent(e);
  }
  drop() {
    this.dispatchEvent(new Event('close'));
  }
}

test('a request the browser answers comes back with its result', async () => {
  const ws = new FakeSocket();
  const cdp = new Cdp(ws);
  const asked = cdp.send('Page.enable', {}, 'S1');
  assert.deepEqual(ws.sent, [{ id: 1, method: 'Page.enable', params: {}, sessionId: 'S1' }]);
  ws.answer({ id: 1, result: { ok: true } });
  assert.deepEqual(await asked, { ok: true });
});

test('a request the browser never answers fails after its time limit, instead of waiting forever', async () => {
  const cdp = new Cdp(new FakeSocket(), { timeoutMs: 50 });
  await assert.rejects(cdp.send('Page.captureScreenshot'), (e) => e.message.startsWith(NO_ANSWER) && /Page\.captureScreenshot/.test(e.message));
  assert.equal(cdp.pending.size, 0);
});

test('when the browser goes away, everything still waiting fails at once with the reason, and so does every later request', async () => {
  const ws = new FakeSocket();
  const cdp = new Cdp(ws, { timeoutMs: 60000 });
  const asked = cdp.send('Page.navigate', { url: 'http://127.0.0.1/' });
  const loaded = cdp.waitFor('Page.loadEventFired', 'S1', 60000);
  const started = Date.now();
  ws.drop();
  await assert.rejects(asked, /The browser closed the connection/);
  await assert.rejects(loaded, /The browser closed the connection/);
  assert.ok(Date.now() - started < 1000, 'no waiting for the time limit');
  await assert.rejects(cdp.send('Page.enable'), /The browser closed the connection/);
  await assert.rejects(cdp.waitFor('Page.loadEventFired', 'S1', 60000), /The browser closed the connection/);
});

test('waiting for a page to load ends with its own time limit, and leaves no listener behind', async () => {
  const ws = new FakeSocket();
  const cdp = new Cdp(ws);
  await assert.rejects(cdp.waitFor('Page.loadEventFired', 'S1', 30), /did not finish loading/);
  assert.equal(cdp.listeners.size, 0);
  assert.equal(cdp.waiters.size, 0);
  const loaded = cdp.waitFor('Page.loadEventFired', 'S1', 60000);
  ws.answer({ method: 'Page.loadEventFired', sessionId: 'S1', params: { timestamp: 1 } });
  assert.deepEqual(await loaded, { timestamp: 1 });
  assert.equal(cdp.waiters.size, 0);
});
