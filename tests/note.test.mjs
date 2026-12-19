import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { writeNote, relatedLinks, writingProblems } from '../scripts/lib/note.mjs';
import { prove } from '../scripts/lib/prove.mjs';
import { checkNote } from '../scripts/lib/check.mjs';
import { api } from '../scripts/lib/api.mjs';
import { makeRepo, apiRepo, freePort } from './helpers.mjs';

const GOOD = {
  why: 'The add function subtracted instead of adding.',
  notes: ['Callers that relied on the old wrong result will now get a different number.'],
  drawing: ' math.mjs\n-  return a - b\n+  return a + b',
  flow: '',
  door: 'two-way',
  door_why: 'A revert of this one line undoes it.',
  blast_radius: 'callers of addNumbers',
  blast_why: 'Anything that used the wrong sum gets the right one now.',
  start_here: [{ file: 'math.mjs', why: 'the fix is here' }],
};

/** A stand-in AI model: answers from a list, and remembers what it was asked. */
function fakeModel(...answers) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    asked.push(body.messages.at(-1).content);
    const a = answers[Math.min(asked.length - 1, answers.length - 1)];
    const text = typeof a === 'string' ? a : `Here it is:\n\`\`\`json\n${JSON.stringify(a)}\n\`\`\``;
    return { ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }) };
  };
  return { asked, fetchImpl };
}

const env = { PROOF_PR_AI_KEY: 'sk-ant-test-key' };

test('any model writes the explanation; the proof comes from the tool and is reused, not run again', async () => {
  const r = makeRepo();
  try {
    prove(r.dir, { test: 'node --test tests/math.test.mjs', base: 'main' });
    const m = fakeModel(GOOD);
    const res = await writeNote(r.dir, { base: 'main', env, fetchImpl: m.fetchImpl, reuseOnly: true, noShots: true });
    assert.deepEqual(res.errors, []);
    assert.equal(res.model, 'claude-opus-5-5');
    assert.equal(res.proof, 'FIXED');
    assert.equal(m.asked.length, 1);
    assert.match(m.asked[0], /<change>[\s\S]*return a \+ b[\s\S]*<\/change>/);
    assert.match(m.asked[0], /Proof: FIXED/);
    const note = readFileSync(res.notePath, 'utf8');
    assert.match(note, /^## What changed\n\nThe add function subtracted instead of adding\./);
    assert.match(note, /<!-- proof-pr:proof id=[0-9a-f]{12} -->/);
    assert.match(note, /- `math\.mjs`: the fix is here/);
    assert.match(note, /\*\*Special things to note\*\*\n\n- Callers that relied on the old wrong result/);
    assert.match(note, /## Merge danger\n\n\*\*Door:\*\* Two-way, a revert undoes it\. A revert of this one line undoes it\./);
    assert.match(note, /\*\*Blast radius:\*\* callers of addNumbers\. Anything that used the wrong sum/);
    assert.match(note, /Explanation written by claude-opus-5-5 through proof-pr/);
    assert.deepEqual(checkNote(r.dir, note, { base: 'main' }).errors, []);
  } finally {
    r.cleanup();
  }
});

test('API answers made earlier go into the note as they are, and the model is told what changed', async () => {
  const r = apiRepo();
  try {
    prove(r.dir, { test: 'node --test tests/math.test.mjs', base: 'main' });
    const made = await api(r.dir, { ask: ['/api/price?item=shoes'], serve: 'node server.mjs', port: await freePort(), base: 'main' });
    const m = fakeModel(GOOD);
    const res = await writeNote(r.dir, { base: 'main', env, fetchImpl: m.fetchImpl, reuseOnly: true, noShots: true });
    assert.deepEqual(res.errors, []);
    assert.match(m.asked[0], /API answers: API answers: 1 of 1 changed\. GET \/api\/price\?item=shoes: changed \(price: 100 -> 90\)/);
    const note = readFileSync(res.notePath, 'utf8');
    assert.ok(note.includes(`## API answers\n\n${made.block}`));
    assert.match(note, /The proof, API answers and risk facts come from the tool, not from the AI\./);
    assert.deepEqual(checkNote(r.dir, note, { base: 'main' }).errors, []);
  } finally {
    r.cleanup();
  }
});

test('the rules win over the AI: a change the rules call hard to undo is a one-way door, whatever the AI said', async () => {
  const r = makeRepo();
  try {
    r.write('.github/workflows/ci.yml', 'on: push\n');
    r.commit('add a workflow');
    const m = fakeModel({ ...GOOD, door: 'two-way', door_why: 'A revert is enough.' });
    const res = await writeNote(r.dir, { base: 'main', env, fetchImpl: m.fetchImpl, reuseOnly: true, noShots: true });
    assert.deepEqual(res.errors, []);
    const note = readFileSync(res.notePath, 'utf8');
    assert.match(note, /\*\*Door:\*\* One-way, hard to undo after merging\. The rules found changes that are hard to undo, listed below\./);
    assert.doesNotMatch(note, /A revert is enough|Two-way/);
  } finally {
    r.cleanup();
  }
});

test('"How it fits together" is shown for connected changes, and a made-up file in it is caught', async () => {
  const r = makeRepo();
  try {
    const flowWithGhost = { ...GOOD, flow: 'tests/math.test.mjs -> math.mjs -> lib/ghost.mjs' };
    const flowRight = { ...GOOD, flow: 'tests/math.test.mjs\n  -> math.mjs addNumbers(a, b)' };
    const m = fakeModel(flowWithGhost, flowRight);
    const res = await writeNote(r.dir, { base: 'main', env, fetchImpl: m.fetchImpl, reuseOnly: true, noShots: true });
    assert.equal(m.asked.length, 2);
    assert.match(m.asked[1], /Not found in the code: `lib\/ghost\.mjs`/);
    const note = readFileSync(res.notePath, 'utf8');
    assert.match(note, /\*\*How it fits together\*\*\n\n```text\ntests\/math\.test\.mjs\n {2}-> math\.mjs addNumbers\(a, b\)\n```/);
  } finally {
    r.cleanup();
  }
});

test('long, tangled sentences go back to the model, and an empty drawing is made by the tool', async () => {
  const r = makeRepo();
  try {
    const rambling = {
      ...GOOD,
      drawing: '',
      blast_radius: 'every single caller and also anything else nearby',
      blast_why: Array.from({ length: 45 }, (_, i) => `word${i}`).join(' '),
    };
    const m = fakeModel(rambling, { ...GOOD, drawing: '' });
    const res = await writeNote(r.dir, { base: 'main', env, fetchImpl: m.fetchImpl, reuseOnly: true, noShots: true });
    assert.equal(m.asked.length, 2);
    assert.match(m.asked[1], /"blast_why" has 45 words/);
    assert.match(m.asked[1], /"blast_radius" must be one to three words/);
    const note = readFileSync(res.notePath, 'utf8');
    assert.match(note, /```diff\n math\.mjs\n- return a - b;?\n\+ return a \+ b/, 'the tool drew the change');
    assert.match(note, /The drawing was made by proof-pr from the change itself/);
    assert.deepEqual(res.errors, []);
  } finally {
    r.cleanup();
  }
});

test('an AI service that answers with nothing: the usable answer before is kept; a first empty answer is asked again, smaller', async () => {
  const r = makeRepo();
  try {
    const rambling = { ...GOOD, blast_why: Array.from({ length: 45 }, (_, i) => `word${i}`).join(' ') };
    const later = fakeModel(rambling, '');
    const kept = await writeNote(r.dir, { base: 'main', env, fetchImpl: later.fetchImpl, reuseOnly: true, noShots: true });
    assert.equal(later.asked.length, 2);
    assert.deepEqual(kept.errors, []);
    assert.match(readFileSync(kept.notePath, 'utf8'), /The add function subtracted instead of adding\./);

    const logs = [];
    const first = fakeModel('', GOOD);
    const again = await writeNote(r.dir, { base: 'main', env, fetchImpl: first.fetchImpl, reuseOnly: true, noShots: true, log: (m) => logs.push(m) });
    assert.equal(first.asked.length, 2);
    assert.ok(logs.some((l) => /The AI model gave no text.*Trying again with a smaller part of the change/.test(l)), logs.join('\n'));
    assert.deepEqual(again.errors, []);
  } finally {
    r.cleanup();
  }
});

test('writing rules: one short why, short notes, a short blast radius', () => {
  assert.deepEqual(writingProblems({ ...parsedGood(), why: 'One. Two.' }), ['"why" must be one sentence.']);
  assert.deepEqual(writingProblems(parsedGood()), []);
});

function parsedGood() {
  return { why: GOOD.why, notes: GOOD.notes, doorWhy: GOOD.door_why, blast: GOOD.blast_radius, blastWhy: GOOD.blast_why };
}

test('issue and ticket numbers in the commits become a Related line', () => {
  assert.deepEqual(relatedLinks(['abc Fix the login (#12)', 'def ABC-123 add export', 'ghi use UTF-8 everywhere', 'jkl see #12 again'], 'feature/WEB-7-menu'), [
    '#12',
    'ABC-123',
    'WEB-7',
  ]);
  assert.deepEqual(relatedLinks(['abc plain change'], 'main'), []);
});

test('template text left in a note is caught anywhere, also inside the drawing', () => {
  const r = makeRepo();
  try {
    const template = readFileSync(new URL('../templates/note.md', import.meta.url), 'utf8');
    const c = checkNote(r.dir, template, { base: 'main' });
    assert.ok(c.errors.some((e) => /Template text is still in the note/.test(e)), c.errors.join('\n'));
  } finally {
    r.cleanup();
  }
});

test('when the model makes up a name, it is told and tries again', async () => {
  const r = makeRepo();
  try {
    const bad = { ...GOOD, drawing: ' math.mjs\n+  createSession()' };
    const m = fakeModel(bad, GOOD);
    const res = await writeNote(r.dir, { base: 'main', env, fetchImpl: m.fetchImpl, reuseOnly: true, noShots: true });
    assert.equal(m.asked.length, 2);
    assert.match(m.asked[1], /Not found in the code: `createSession`/);
    assert.deepEqual(res.errors, []);
    assert.doesNotMatch(readFileSync(res.notePath, 'utf8'), /createSession/);
  } finally {
    r.cleanup();
  }
});

test('a model that draws a line that did not change is told so, and tries again', async () => {
  const r = makeRepo();
  try {
    // The function's first line is real code, but it did not change: only the return line did.
    const wrongPart = { ...GOOD, drawing: ' math.mjs\n  export function addNumbers(a, b) {' };
    const m = fakeModel(wrongPart, GOOD);
    const res = await writeNote(r.dir, { base: 'main', env, fetchImpl: m.fetchImpl, reuseOnly: true, noShots: true });
    assert.equal(m.asked.length, 2);
    assert.match(m.asked[1], /neither a changed file nor a changed line/);
    assert.deepEqual(res.errors, []);
    assert.match(readFileSync(res.notePath, 'utf8'), /\+ return a \+ b/);
  } finally {
    r.cleanup();
  }
});

test('a model that keeps getting it wrong: the facts stay, and the tool draws the change itself', async () => {
  const r = makeRepo();
  try {
    const m = fakeModel({ ...GOOD, drawing: '+ madeUpThing()', start_here: [{ file: 'nope/ghost.js', why: 'x' }, { file: 'math.mjs', why: 'the fix' }] });
    const res = await writeNote(r.dir, { base: 'main', env, fetchImpl: m.fetchImpl, reuseOnly: true, noShots: true });
    assert.equal(m.asked.length, 3);
    assert.deepEqual(res.errors, []);
    const note = readFileSync(res.notePath, 'utf8');
    assert.doesNotMatch(note, /madeUpThing|ghost\.js/);
    assert.match(note, /```diff\n math\.mjs\n- {1,3}return a - b;?\n\+ {1,3}return a \+ b/);
    assert.match(note, /The drawing was made by proof-pr from the change itself/);
    assert.match(note, /- `math\.mjs`: the fix/, 'reading tips for real changed files are kept');
    assert.match(note, /## Merge danger/);
  } finally {
    r.cleanup();
  }
});

test('in a pipeline it runs none of the project code: without a saved proof, it says so honestly', async () => {
  const r = makeRepo();
  try {
    const m = fakeModel('not json at all', GOOD);
    const res = await writeNote(r.dir, { base: 'main', env, fetchImpl: m.fetchImpl, reuseOnly: true, test: 'node -e "process.exit(1)"' });
    assert.equal(res.proof, null);
    assert.match(readFileSync(res.notePath, 'utf8'), /No automatic proof was made for this version of the code\./);
    assert.match(m.asked[1], /was not the JSON object asked for/);
  } finally {
    r.cleanup();
  }
});

test('the AI note is optional: without a key it says so', async () => {
  const r = makeRepo();
  try {
    await assert.rejects(writeNote(r.dir, { base: 'main', env: {} }), /The AI note is off/);
  } finally {
    r.cleanup();
  }
});
