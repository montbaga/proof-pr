import { createHash } from 'node:crypto';

// The rule findings that point at one line of the change (weak tests, hard-to-undo lines, changed functions other
// code uses), as notes on those lines in the pull request. Each note is posted once: a later run finds it by its key
// and does not post it again.

const KEY_RE = /<!-- proof-pr:line ([0-9a-f]{16}) -->/g;
const MAX_NOTES = 10;

const sentence = (s) => {
  const t = String(s).trim();
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}`;
};

/**
 * Notes for the lines this change added: [{ path, line, key, body }]. A finding on a line the change did not add
 * cannot be shown on the pull request's lines, so it stays in the comment only.
 */
export function lineNotesFor(ch, risk) {
  const addedText = new Map(ch.added.map((l) => [`${l.file}:${l.line}`, l.text]));
  const byLine = new Map();
  for (const item of [...(risk.oneWay ?? []), ...(risk.reach ?? []), ...(risk.tests ?? [])]) {
    const m = /^(.+):(\d+)$/.exec(item.file);
    if (!m || !addedText.has(item.file)) continue;
    const at = byLine.get(item.file) ?? { path: m[1], line: Number(m[2]), text: addedText.get(item.file), why: [] };
    if (!at.why.includes(item.why)) at.why.push(item.why);
    byLine.set(item.file, at);
  }
  return [...byLine.values()].slice(0, MAX_NOTES).map((n) => {
    // The key follows the line's text, not its number, so a push that moves the line does not post the note again.
    const key = createHash('sha256').update(`${n.path}\n${n.text.trim()}\n${n.why.join('\n')}`).digest('hex').slice(0, 16);
    const body = ['**proof-pr** (found by rules, not by AI)', '', ...n.why.map((w) => (n.why.length > 1 ? `- ${sentence(w)}` : sentence(w))), '', `<!-- proof-pr:line ${key} -->`].join('\n');
    return { path: n.path, line: n.line, key, body };
  });
}

/** The keys of the line notes proof-pr already posted, read from the pull request's line comments. */
export function postedKeys(bodies) {
  const keys = new Set();
  for (const b of bodies) for (const m of String(b ?? '').matchAll(KEY_RE)) keys.add(m[1]);
  return keys;
}
