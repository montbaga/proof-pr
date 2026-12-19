import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { makeRepo } from './helpers.mjs';
import { toArgs, TOOLS } from '../scripts/lib/mcp.mjs';

const CLI = fileURLToPath(new URL('../scripts/proof-pr.mjs', import.meta.url));
const MODERN = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };

/** Starts "proof-pr mcp" the way an AI tool does, and talks to it one line at a time. */
function connect(cwd, ...extra) {
  const child = spawn(process.execPath, [CLI, 'mcp', ...extra], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  const waiting = new Map();
  createInterface({ input: child.stdout }).on('line', (l) => {
    lines.push(l);
    const m = JSON.parse(l);
    waiting.get(m.id)?.(m);
  });
  let n = 0;
  const write = (msg) => child.stdin.write(`${typeof msg === 'string' ? msg : JSON.stringify(msg)}\n`);
  const reply = (id) => new Promise((done) => waiting.set(id, done));
  const ask = (method, params) => {
    const id = ++n;
    const answer = reply(id);
    write({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
    return answer;
  };
  const close = () =>
    new Promise((done) => {
      child.on('close', (code) => done(code));
      child.stdin.end();
    });
  return { ask, write, reply, close, lines };
}

const text = (m) => m.result.content.map((c) => c.text).join('\n');

test('MCP, the older way: "initialize" first, then the tools prove a change for real', async () => {
  const r = makeRepo();
  const mcp = connect(r.dir);
  try {
    const init = await mcp.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.deepEqual(init.result.capabilities, { tools: {} });
    assert.equal(init.result.serverInfo.name, 'proof-pr');
    assert.match(init.result.instructions, /FIXED/);
    mcp.write({ jsonrpc: '2.0', method: 'notifications/initialized' });

    const list = await mcp.ask('tools/list');
    assert.deepEqual(list.result.tools.map((t) => t.name), ['change_info', 'prove', 'screenshots', 'api_answers', 'download_size', 'check_note', 'post_note']);
    assert.equal(list.result.resultType, undefined, 'older clients get the older shape');
    for (const t of list.result.tools) {
      assert.equal(t.command, undefined);
      assert.equal(t.inputSchema.type, 'object');
    }

    const info = await mcp.ask('tools/call', { name: 'change_info', arguments: { base: 'main' } });
    assert.equal(info.result.isError, false);
    assert.match(text(info), /M math\.mjs/);
    assert.match(text(info), /<!-- proof-pr:risk -->/);

    const proof = await mcp.ask('tools/call', { name: 'prove', arguments: { test: 'node --test tests/math.test.mjs', base: 'main' } });
    assert.equal(proof.result.isError, false);
    assert.match(text(proof), /^Verdict: FIXED\./);
    assert.match(text(proof), /<!-- proof-pr:proof id=[0-9a-f]{12} -->/);

    // A failed command comes back as an error the agent can read.
    const missing = await mcp.ask('tools/call', { name: 'check_note', arguments: { file: 'no-such-note.md' } });
    assert.equal(missing.result.isError, true);
    assert.match(text(missing), /no-such-note\.md/);

    assert.deepEqual((await mcp.ask('ping')).result, {});
  } finally {
    assert.equal(await mcp.close(), 0);
    r.cleanup();
  }
  // Nothing else ever reaches the AI tool's side of the pipe: every line is a protocol message.
  for (const l of mcp.lines) assert.equal(JSON.parse(l).jsonrpc, '2.0');
});

test('MCP 2026-07-28: no handshake, the version in every request, and clear errors', async () => {
  const r = makeRepo();
  const mcp = connect(r.dir);
  try {
    const d = await mcp.ask('server/discover', { _meta: MODERN });
    assert.equal(d.result.resultType, 'complete');
    assert.deepEqual(d.result.supportedVersions, ['2026-07-28']);
    assert.deepEqual(d.result.capabilities, { tools: {} });
    assert.equal(d.result._meta['io.modelcontextprotocol/serverInfo'].name, 'proof-pr');
    assert.equal(typeof d.result.ttlMs, 'number');

    const list = await mcp.ask('tools/list', { _meta: MODERN });
    assert.equal(list.result.resultType, 'complete');
    assert.equal(list.result.tools.length, 7);
    assert.equal(list.result.cacheScope, 'public');

    const info = await mcp.ask('tools/call', { _meta: MODERN, name: 'change_info', arguments: { folder: r.dir, base: 'main' } });
    assert.equal(info.result.resultType, 'complete');
    assert.equal(info.result.isError, false);
    assert.match(text(info), /tests\/math\.test\.mjs/);

    const old = await mcp.ask('tools/list', { _meta: { ...MODERN, 'io.modelcontextprotocol/protocolVersion': '2030-01-01' } });
    assert.equal(old.error.code, -32022);
    assert.deepEqual(old.error.data, { supported: ['2026-07-28'], requested: '2030-01-01' });

    const noCaps = await mcp.ask('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } });
    assert.equal(noCaps.error.code, -32602);
    const noMeta = await mcp.ask('tools/list');
    assert.equal(noMeta.error.code, -32602, 'neither a version nor "initialize"');

    assert.equal((await mcp.ask('tools/call', { _meta: MODERN, name: 'deploy', arguments: {} })).error.code, -32602);
    assert.equal((await mcp.ask('resources/list', { _meta: MODERN })).error.code, -32601);

    mcp.write('{not json');
    assert.equal((await mcp.reply(null)).error.code, -32700);
  } finally {
    await mcp.close();
    r.cleanup();
  }
});

test('MCP tool arguments become the same command line a person would type, and wrong ones are refused', () => {
  const tool = (name) => TOOLS.find((t) => t.name === name);
  const dir = process.cwd();
  assert.deepEqual(toArgs(tool('prove'), { test: 'FOO=1 npm test', link: ['node_modules'], timeout: 90, base: 'dev' }).args, [
    'prove',
    '--test=FOO=1 npm test',
    '--link=node_modules',
    '--timeout=90',
    '--base=dev',
  ]);
  assert.deepEqual(toArgs(tool('screenshots'), { page: ['/', '/about'], phone: true, serve: 'npm run dev', port: 5173 }).args, [
    'shots',
    '--page=/',
    '--page=/about',
    '--phone',
    '--serve=npm run dev',
    '--port=5173',
  ]);
  assert.deepEqual(toArgs(tool('api_answers'), { ask: ['/api/price', 'GET /api/cart'], port: 3000, ignore: ['updatedAt'] }).args, [
    'api',
    '--ask=/api/price',
    '--ask=GET /api/cart',
    '--port=3000',
    '--ignore=updatedAt',
  ]);
  assert.deepEqual(toArgs(tool('download_size'), { build: 'npm run build', out: ['dist'] }).args, ['size', '--build=npm run build', '--out=dist']);
  assert.equal(toArgs(tool('download_size'), { out: 'dist' }).error, '"out" must be a list.');
  assert.deepEqual(toArgs(tool('post_note'), { yes: false, pr: 7 }).args, ['post', '--pr=7'], 'posting needs yes: true');
  assert.equal(toArgs(tool('check_note'), { file: 'note.md' }).args[1], join(dir, 'note.md'));
  assert.equal(toArgs(tool('prove'), {}).error, '"test" is required.');
  assert.equal(toArgs(tool('prove'), { test: 'x', keep: true }).error, 'Unknown argument "keep".');
  assert.equal(toArgs(tool('screenshots'), { page: '/' }).error, '"page" must be a list.');
});

test('MCP outside a git project: the agent is told to pass the folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'proof-pr-nogit-'));
  writeFileSync(join(dir, 'a.txt'), 'x');
  const mcp = connect(dir);
  try {
    await mcp.ask('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
    const r = await mcp.ask('tools/call', { name: 'change_info', arguments: {} });
    assert.equal(r.result.isError, true);
    assert.match(text(r), /not inside a git project[\s\S]*Pass "folder"/);
    const gone = await mcp.ask('tools/call', { name: 'change_info', arguments: { folder: join(dir, 'nope') } });
    assert.match(text(gone), /There is no folder/);
  } finally {
    await mcp.close();
  }

  // Started elsewhere, but set up with --folder: the project is found without asking.
  const r = makeRepo();
  const set = connect(dir, '--folder', r.dir);
  try {
    await set.ask('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
    const info = await set.ask('tools/call', { name: 'change_info', arguments: { base: 'main' } });
    assert.equal(info.result.isError, false);
    assert.match(text(info), /M math\.mjs/);
  } finally {
    await set.close();
    r.cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});
