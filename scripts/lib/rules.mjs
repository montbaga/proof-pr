import { matchGlob } from './glob.mjs';
import { loadConfig } from './config.mjs';
import { isTestFile } from './git.mjs';
import { findWeakTests } from './weak-tests.mjs';
import { findReach } from './reach.mjs';

// Risk comes from rules, not from the AI's opinion. A repo can add its own rules in .proof-pr.json.
export const DEFAULT_RULES = {
  oneWay: [
    { path: '**/migrations/**', why: 'database migration: changes to stored data are hard to undo' },
    { path: '*.sql', why: 'database change: changes to stored data are hard to undo' },
    { path: '.github/workflows/**', why: "GitHub workflow: runs by itself and can use the repo's secrets" },
    { path: '{.gitlab-ci.yml,.gitlab/**/*.yml,.azure-pipelines/**/*.yml}', why: "pipeline file: runs by itself and can use the repo's secrets" },
    { path: '.claude/skills/proof-pr/scripts/**', why: "proof-pr script: runs in the pipeline and can use the repo's secrets" },
    { path: '*.tf', why: 'cloud setup change: can create or delete real servers' },
  ],
  wide: [
    {
      path: '{package-lock.json,npm-shrinkwrap.json,yarn.lock,pnpm-lock.yaml,bun.lock,bun.lockb,Cargo.lock,poetry.lock,uv.lock,go.sum,Gemfile.lock,composer.lock}',
      why: 'exact package versions change for everyone',
    },
    {
      path: '{package.json,pyproject.toml,requirements.txt,Cargo.toml,go.mod,Gemfile,composer.json}',
      why: 'project packages or settings change',
    },
    { path: '{Dockerfile,docker-compose.yml,docker-compose.yaml,compose.yaml}', why: 'how the app is built or run changes' },
    { path: '{.env,.env.*}', why: 'app settings or secrets file' },
  ],
  ignore: [],
};

// Added lines that do something that cannot be taken back.
const TEXT_RULES = [
  { re: /\bDROP\s+(TABLE|COLUMN|DATABASE|SCHEMA)\b/i, why: 'deletes database data' },
  { re: /\bTRUNCATE\s+TABLE\b/i, why: 'empties a database table' },
  { re: /\bDELETE\s+FROM\b/i, why: 'deletes database rows' },
  { re: /\bnpm\s+publish\b/, why: 'publishes a package: a published version cannot be reused' },
  { re: /\bgit\s+push\b.*\s(--force\b|-f\b)/, why: 'force push: rewrites shared history' },
  { re: /\brm\s+-(rf|fr)\b/, why: 'deletes files for good' },
  { re: /\b(sendMail|sendEmail|send_email|send_mail)\b/, why: 'sends email: a sent email cannot be taken back' },
];

export function loadRules(root) {
  const cfg = loadConfig(root);
  if (!cfg.found || !(cfg.oneWay || cfg.wide || cfg.ignore)) return { ...DEFAULT_RULES, source: 'built-in rules' };
  return {
    oneWay: [...DEFAULT_RULES.oneWay, ...(cfg.oneWay ?? [])],
    wide: [...DEFAULT_RULES.wide, ...(cfg.wide ?? [])],
    ignore: cfg.ignore ?? [],
    source: 'built-in rules + .proof-pr.json',
  };
}

export const isIgnored = (rules, path) => rules.ignore.some((g) => matchGlob(path, g));

/** With the project folder, also the tests that may prove less than they seem, and other code using what changed. */
export function findRisks(ch, rules, root) {
  const oneWay = [];
  const wide = [];
  const seen = new Set();
  // A file is listed once per list, with the first rule that matched it.
  const add = (list, file, why) => {
    const key = `${list === oneWay ? 1 : 2}|${file}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ file, why });
  };

  for (const f of ch.files) {
    if (isIgnored(rules, f.path)) continue;
    for (const r of rules.oneWay) if (matchGlob(f.path, r.path)) add(oneWay, f.path, r.why);
    for (const r of rules.wide) if (matchGlob(f.path, r.path)) add(wide, f.path, r.why);
    if (f.status === 'D') add(wide, f.path, 'file removed: anything that still uses it will break');
  }

  for (const l of ch.added) {
    if (isIgnored(rules, l.file) || isTestFile(l.file) || /\.(md|txt|rst)$/i.test(l.file) || l.file.startsWith('.claude/skills/proof-pr/')) continue;
    for (const r of TEXT_RULES) if (r.re.test(l.text)) add(oneWay, `${l.file}:${l.line}`, r.why);
  }

  const version = (lines) =>
    lines
      .filter((l) => /(^|\/)package\.json$/.test(l.file))
      .map((l) => /^\s*"version"\s*:\s*"([^"]+)"/.exec(l.text)?.[1])
      .find(Boolean);
  const newVer = version(ch.added);
  const oldVer = version(ch.removed);
  if (newVer && oldVer && newVer !== oldVer) {
    add(oneWay, 'package.json', `version ${oldVer} -> ${newVer}: once a version is published it cannot be reused`);
  }

  const tests = root ? findWeakTests(root, ch, (path) => isIgnored(rules, path)) : [];
  const reach = root ? findReach(root, ch, (path) => isIgnored(rules, path)) : [];
  return { oneWay, wide, tests, reach, source: rules.source };
}

export function riskBlock(risk) {
  const list = (items) => {
    const shown = items.slice(0, 10).map((i) => `- \`${i.file}\`: ${i.why}`);
    if (items.length > 10) shown.push(`- and ${items.length - 10} more`);
    return shown;
  };
  const lines = ['<!-- proof-pr:risk -->', ''];
  if (risk.oneWay.length) lines.push('**Hard to undo** (found by rules, not by AI):', '', ...list(risk.oneWay));
  else lines.push('**Hard to undo:** the rules found nothing. (The rules only know common patterns, so still read the change.)');
  if (risk.wide.length) lines.push('', '**Could affect a lot:**', '', ...list(risk.wide));
  if (risk.reach?.length) lines.push('', '**Other code that uses what changed** (found by rules):', '', ...list(risk.reach));
  if (risk.tests?.length) lines.push('', '**Tests that may prove less than they seem** (found by rules):', '', ...list(risk.tests));
  lines.push('', '<!-- /proof-pr:risk -->');
  return lines.join('\n');
}
