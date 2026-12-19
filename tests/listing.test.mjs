import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../scripts/lib/version.mjs';
import { githubWorkflow } from '../scripts/lib/setup.mjs';
import { askText } from '../scripts/lib/plan.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

test('GitHub Action: the AI key reaches only the note step, which runs none of the pull request code', () => {
  const yml = read('action.yml');
  const steps = yml.split('\n    - name: ').slice(1);
  const step = (start) => steps.find((s) => s.startsWith(start));

  const withKey = steps.filter((s) => s.includes('${{ inputs.ai-key }}'));
  assert.equal(withKey.length, 1);
  assert.match(withKey[0], /^Write the note/);
  assert.match(withKey[0], /node "\$GITHUB_ACTION_PATH\/scripts\/proof-pr\.mjs" note --reuse-only --base "\$BASE" \$auto\n/);
  assert.match(withKey[0], /if \[ "\$NOTE" = auto \]; then auto=--auto; else auto=; fi/, 'a note asked for by hand is written even when one exists');
  assert.doesNotMatch(withKey[0], /GH_TOKEN|github-token/);

  const checks = step('Run the checks');
  assert.match(checks, /refresh --pr "\$PR" --base "\$BASE" --note "\$NOTE"/);
  assert.match(checks, /PROOF_PR_AI_KEY_SET: \$\{\{ inputs\.ai-key != '' \}\}/, 'the checks learn only yes or no');
  assert.match(checks, /PROOF_PR_ACTION: 'true'/);
  assert.match(step('Post the note'), /if: \$\{\{ !cancelled\(\) && steps\.check\.outputs\.note != 'skip' \}\}/, 'it says so when the AI failed');
  assert.match(step('Post the note'), /post --yes --if-note --into-checks --pr "\$PR" --base "\$BASE"/);
  assert.match(step('Get the code'), /persist-credentials: false/);
  assert.match(step('Get the code'), /fetch-depth: 0/);
  assert.match(step('Look at this run'), /if \[ "\$EVENT" != pull_request \]/, 'never pull_request_target, which runs the PR code with secrets');
  assert.match(step('Check the code'), /elif \[ "\$\{GITHUB_RUN_ATTEMPT:-1\}" -gt 1 \]; then note=request;/, 'Re-run asks for a new AI note');
  assert.match(askText('github', { PROOF_PR_ACTION: 'true' }), /click Re-run all jobs on proof-pr/, 'the comment says how, since the Action hears no comments');
  assert.match(askText('github', {}), /comment `\/proof-pr`/);

  for (const s of steps.filter((x) => x.includes('run: '))) {
    assert.doesNotMatch(s.slice(s.indexOf('run: ')), /\$\{\{/, 'values reach the scripts through env, never pasted into them');
  }
  // The same versions as the workflow setup-ci writes, so both are updated together.
  const wf = githubWorkflow({ install: null, shots: false });
  for (const a of ['actions/checkout@v\\d+', 'actions/setup-node@v\\d+']) {
    assert.equal(yml.match(new RegExp(a))[0], wf.match(new RegExp(a))[0]);
  }
  assert.ok(/^description: (.+)$/m.exec(yml)[1].length <= 125, 'GitHub Marketplace shows up to 125 characters');
});

test('MCP Registry: server.json matches package.json and the version in the code', () => {
  const server = JSON.parse(read('server.json'));
  const pkg = JSON.parse(read('package.json'));
  assert.equal(server.name, pkg.mcpName);
  assert.equal(server.version, pkg.version);
  assert.equal(server.version, VERSION);
  assert.ok(server.description.length <= 100, 'the registry takes up to 100 characters');
  assert.equal(server.repository.url, 'https://github.com/montbaga/proof-pr');
  assert.equal(server.packages.length, 1);
  const [p] = server.packages;
  assert.deepEqual([p.registryType, p.identifier, p.version, p.runtimeHint, p.transport.type], ['npm', pkg.name, pkg.version, 'npx', 'stdio']);
  assert.deepEqual(p.packageArguments, [{ type: 'positional', value: 'mcp' }]);
});
