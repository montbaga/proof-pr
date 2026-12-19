import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, resolveBase, changeSet, commonDir, listFiles, grepHas, short } from './git.mjs';
import { findSecrets, findPrivate, mask } from './secrets.mjs';
import { extractBlocks, removeBlocks, norm, hashText } from './blocks.mjs';
import { loadRules, findRisks, riskBlock } from './rules.mjs';
import { shotFiles } from './shots.mjs';
import { DRAWING_MARKER, drawingProblems } from './drawing.mjs';

const EXT =
  'json|jsx|js|mjs|cjs|tsx|ts|py|go|rs|java|kt|rb|php|cs|swift|cpp|hpp|c|h|md|yml|yaml|toml|html|css|scss|sql|sh|ps1|vue|svelte|txt|xml|ini|lock|cfg|gradle|proto';
// A file name with a known ending (math.mjs, src/a.ts, .proof-pr.json) or a folder ending in "/" (src/).
const PATH_RE = new RegExp(
  `(?<![\\w@/.-])(?:(?:[\\w@.-]+/)*[\\w@.-]*\\.(?:${EXT})(?![\\w/])|(?:[\\w@.-]+/)+(?![\\w@.-]))`,
  'g',
);
// Names that look like code: camelCase, PascalCase with two parts, snake_case, SCREAMING_CASE.
const ID_RE =
  /\b(?:[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+|[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+|[a-z][a-z0-9]*(?:_[a-z0-9]+)+|[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/g;
// Well-known names that are not part of the project.
const SKIP = new Set(
  (
    'sequenceDiagram stateDiagram classDiagram erDiagram gitGraph mindmap JavaScript TypeScript GitHub GitLab PowerShell ' +
    'NodeJS YouTube LinkedIn OpenAI macOS iOS node_modules toString toLowerCase toUpperCase addEventListener ' +
    'removeEventListener querySelector querySelectorAll getElementById setTimeout setInterval clearTimeout ' +
    'readFileSync writeFileSync existsSync mkdirSync useState useEffect useMemo useCallback useRef useContext ' +
    'forEach indexOf startsWith endsWith localStorage sessionStorage innerHTML textContent'
  ).split(' '),
);
const TECH_NAMES = new Set(
  (
    'node.js next.js vue.js nuxt.js react.js express.js three.js chart.js d3.js solid.js alpine.js ' +
    'ember.js nest.js astro.js electron.js pdf.js bun.js deno.js highlight.js prism.js p5.js ' +
    'babylon.js pixi.js leaflet.js moment.js day.js'
  ).split(' '),
);
const SAFE_CLAIM = /\b(two-way( door)?|easy to (undo|roll ?back|revert)|safe to merge|low[- ]risk|no risk|zero risk|risk[- ]free)\b/gi;
// Template lines like "<One sentence: ...>" or "- <file>: <why start here>" left in by mistake.
const PLACEHOLDER = /^\s*(?:-\s+)?<(?:[A-Z][a-z]+ [^>\n]*|file)>.*$/m;
// The same, anywhere in a line or inside a code block: "<One sentence: ...>", "<file>", "<why start here>".
// Real HTML and JSX (<details>, <Button onClick={...}>) never look like this: no capital word followed by plain words.
const TEMPLATE_TEXT = /<(?:[A-Z][a-z]+(?: [a-z0-9,:;.'()/-]+){2,}[^<>={}\n]*|file|why start here)>/;
const FENCE_RE = /^(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)\n\1[ \t]*$/gm;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function extractNames(md) {
  const ignored = new Set();
  for (const m of md.matchAll(/<!--\s*proof-pr:ignore\s+([^>]*?)\s*-->/g)) {
    for (const n of m[1].split(/[\s,]+/)) if (n) ignored.add(n);
  }
  const parts = [];
  const rest = md.replace(FENCE_RE, (_all, _fence, _lang, code) => {
    parts.push(code);
    return '\n';
  });
  for (const m of rest.matchAll(/(`+)([^`\n]+?)\1(?!`)/g)) parts.push(m[2]);

  const paths = new Set();
  const ids = new Set();
  for (const part of parts) {
    let text = part.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ');
    text = text.replace(PATH_RE, (m) => {
      if (!TECH_NAMES.has(m.toLowerCase())) paths.add(m);
      return ' ';
    });
    for (const m of text.matchAll(ID_RE)) if (!SKIP.has(m[0])) ids.add(m[0]);
  }
  for (const n of ignored) {
    paths.delete(n);
    ids.delete(n);
  }
  return { paths: [...paths], ids: [...ids], ignored: [...ignored] };
}

export function verifyNames(root, ch, names) {
  const missing = [];
  const files = [...new Set([...listFiles(root, ch.headSha), ...listFiles(root, ch.baseSha)])];
  const fileSet = new Set(files);
  const dirs = new Set();
  const baseNames = new Set();
  for (const f of files) {
    baseNames.add(f.slice(f.lastIndexOf('/') + 1));
    const segs = f.split('/');
    for (let i = 1; i < segs.length; i++) dirs.add(`${segs.slice(0, i).join('/')}/`);
  }
  for (const raw of names.paths) {
    const p = raw.replace(/^(?:\.{1,2}\/)+/, '').replace(/^\/+/, '');
    let ok;
    if (p.endsWith('/')) ok = dirs.has(p) || [...dirs].some((d) => d.endsWith(`/${p}`));
    else if (p.includes('/')) ok = fileSet.has(p) || files.some((f) => f.endsWith(`/${p}`));
    else ok = baseNames.has(p);
    if (!ok) missing.push(raw);
  }

  const changed = [...ch.added, ...ch.removed].map((l) => l.text).join('\n');
  const ids = names.ids.slice(0, 150);
  for (const id of ids) {
    if (new RegExp(`(?<![\\w$])${escapeRe(id)}(?![\\w$])`).test(changed)) continue;
    if (grepHas(root, ch.headSha, id) || grepHas(root, ch.baseSha, id)) continue;
    missing.push(id);
  }
  return { missing, checked: names.paths.length + ids.length, skipped: names.ids.length - ids.length };
}

function safeClaims(text) {
  const out = [];
  for (const m of text.matchAll(SAFE_CLAIM)) {
    const before = text.slice(Math.max(0, m.index - 25), m.index);
    if (/\b(not|never|isn['’]t|aren['’]t|no longer|nor)\s+(\w+\s+)?$/i.test(before)) continue;
    out.push(m[0]);
  }
  return out;
}

export function loadProof(root, id) {
  const file = join(commonDir(root), 'proof-pr', 'proofs', `${id}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function checkNote(cwd, text, { base } = {}) {
  const root = repoRoot(cwd);
  const md = text.replace(/\r\n/g, '\n');
  const errors = [];
  const warnings = [];
  const notes = [];

  // 1. Nothing secret or private goes public.
  for (const s of findSecrets(md)) {
    (s.level === 'error' ? errors : warnings).push(`${s.name} in the note ("${mask(s.match)}"). Remove it.`);
  }
  for (const p of findPrivate(md)) warnings.push(`${p.name}: "${p.match}". Is it OK to make this public?`);

  const outside = removeBlocks(md);
  if (md.length > 65000) errors.push('Too long for a GitHub comment (the limit is 65,536 characters).');
  else if (outside.length > 8000) warnings.push('Long note. Reviewers read short notes; cut it down.');

  const prose = outside.replace(FENCE_RE, '\n');
  const leftover = PLACEHOLDER.exec(prose) ?? TEMPLATE_TEXT.exec(outside);
  if (leftover) errors.push(`Template text is still in the note: "${leftover[0].trim().slice(0, 80)}". Fill it in or remove it.`);

  const baseRef = resolveBase(root, base);
  const ch = changeSet(root, baseRef);

  // 2. The proof must come from a real run of "prove", unedited, for the code as it is now.
  const proofs = extractBlocks(md, 'proof');
  if (!proofs.length) warnings.push('No proof block. If there is no automatic proof, say that plainly in the note.');
  for (const b of proofs) {
    const rec = b.id ? loadProof(root, b.id) : null;
    if (!rec) {
      errors.push(`Proof block "${b.id ?? 'no id'}" was not made by "prove" on this computer. Run prove and paste its block.`);
      continue;
    }
    if (hashText(b.inner) !== rec.blockHash) errors.push(`Proof block ${b.id} was changed. Paste it exactly as prove printed it.`);
    if (rec.headSha !== ch.headSha) {
      errors.push(
        `Proof block ${b.id} is for older code (${short(rec.headSha)}); the branch is now at ${short(ch.headSha)}. Run prove again.`,
      );
    }
    if (rec.verdict === 'broken' || rec.verdict === 'still-fails') {
      warnings.push(`The proof says the test does not pass with this PR (${rec.verdict}). Tell the user before posting.`);
    }
    if (rec.verdict === 'still-passes') warnings.push('The proof only shows nothing broke. Do not say the fix is proven.');
    if (rec.weak) {
      warnings.push('The proof is weaker: the old code failed because a file or function was missing. Say so in plain words.');
    }
  }

  // 2b. Screenshots, API answers and download sizes must come from a real run, unedited, for the code as it is now.
  for (const [kind, label, cmd] of [
    ['aitest', 'AI test', 'ai-test'],
    ['shots', 'Screenshot', 'shots'],
    ['api', 'API answers', 'api'],
    ['size', 'Download size', 'size'],
  ]) {
    for (const b of extractBlocks(md, kind)) {
      const rec = b.id ? loadProof(root, b.id) : null;
      if (!rec || rec.kind !== kind) {
        errors.push(`${label} block "${b.id ?? 'no id'}" was not made by "${cmd}" on this computer. Run ${cmd} and paste its block.`);
        continue;
      }
      if (hashText(b.inner) !== rec.blockHash) errors.push(`${label} block ${b.id} was changed. Paste it exactly as ${cmd} printed it.`);
      if (rec.headSha !== ch.headSha) {
        errors.push(`${label} block ${b.id} is for older code (${short(rec.headSha)}); the branch is now at ${short(ch.headSha)}. Run ${cmd} again.`);
      }
      if (kind === 'aitest' && rec.verdict === 'fixed') {
        warnings.push('The AI test shows the code changed, not that the change is right. Do not call it proof that the fix works.');
      }
    }
  }
  const pictures = shotFiles(root, md);
  for (const m of pictures.missing) errors.push(`Picture not found on this computer: ${m.link}. Run shots again.`);
  if (pictures.found.length) {
    warnings.push(`${pictures.found.length} picture(s) will become public when posted. Look at them first: nothing private should be on screen.`);
  }

  // 3. Risk facts come from the rules, unedited, and the words around them cannot contradict them.
  const risk = findRisks(ch, loadRules(root), root);
  const riskBlocks = extractBlocks(md, 'risk');
  if (!riskBlocks.length) {
    (risk.oneWay.length ? errors : warnings).push('The risk block is missing. Paste the one that "info" printed.');
  } else {
    const expected = extractBlocks(riskBlock(risk), 'risk')[0].inner;
    if (norm(riskBlocks[0].inner) !== norm(expected)) errors.push('The risk block was changed or is out of date. Run info and paste the new one.');
  }
  if (risk.oneWay.length) {
    const claims = safeClaims(outside);
    if (claims.length) {
      const where = risk.oneWay.map((r) => r.file).join(', ');
      errors.push(`The note says "${claims[0]}", but the rules found changes that are hard to undo (${where}). Change the wording.`);
    }
  }

  // 3b. In an AI-written note, the drawing must show the change itself: changed files and lines that really changed.
  const drawingAt = outside.indexOf(DRAWING_MARKER);
  if (drawingAt !== -1) {
    const afterMarker = outside.slice(drawingAt + DRAWING_MARKER.length);
    const nextHeading = afterMarker.search(/^## /m);
    const section = nextHeading === -1 ? afterMarker : afterMarker.slice(0, nextHeading);
    const fenceMatch = /^\s*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\1[ \t]*$/m.exec(section);
    if (fenceMatch) errors.push(...drawingProblems(fenceMatch[2], ch));
  }

  // 4. Every file and code name in the drawings must really exist.
  const names = extractNames(outside);
  const v = verifyNames(root, ch, names);
  for (const m of v.missing) errors.push(`Not found in the code: \`${m}\`. Use only real names, or remove it.`);
  if (v.skipped) warnings.push(`Too many names to check; ${v.skipped} were not checked.`);
  if (names.ignored.length) notes.push(`Not checked, on purpose: ${names.ignored.join(', ')}`);

  return { errors, warnings, notes, checked: v.checked, proofs: proofs.length };
}

export function formatCheck(r) {
  const L = [`proof-pr check: ${r.errors.length} error(s), ${r.warnings.length} warning(s)`];
  if (r.errors.length) L.push('', 'Errors (must fix):', ...r.errors.map((e) => `  - ${e}`));
  if (r.warnings.length) L.push('', 'Warnings (look at these):', ...r.warnings.map((w) => `  - ${w}`));
  L.push('', `Names and files checked: ${r.checked}`);
  for (const n of r.notes) L.push(n);
  if (!r.errors.length) L.push('', 'OK: no errors.');
  return L.join('\n');
}
