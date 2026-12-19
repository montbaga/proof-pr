import { createHash } from 'node:crypto';

// The parts of a note the tool makes (proof, screenshots, API answers, download size, risk) sit between marker
// comments, so "check" can tell whether they were pasted exactly as the tool printed them.

export const norm = (s) =>
  s
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .trim();

export const hashText = (s) => createHash('sha256').update(norm(s)).digest('hex');

export function extractBlocks(md, kind) {
  const re = new RegExp(`<!-- proof-pr:${kind}(?: id=([A-Za-z0-9-]+))? -->([\\s\\S]*?)<!-- /proof-pr:${kind} -->`, 'g');
  return [...md.matchAll(re)].map((m) => ({ id: m[1] ?? null, inner: m[2] }));
}

export function removeBlocks(md) {
  return md.replace(/<!-- proof-pr:(proof|aitest|risk|shots|api|size)[^>]*-->[\s\S]*?<!-- \/proof-pr:\1 -->/g, '\n');
}

/** Inline code that survives backticks inside the text. */
export function codeSpan(s) {
  const text = String(s);
  if (!text.includes('`')) return `\`${text}\``;
  return `\`\` ${text} \`\``;
}

/** A code fence longer than any run of backticks inside the text. */
export function fence(text) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return '`'.repeat(Math.max(3, longest + 1));
}
