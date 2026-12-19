import { git, isTestFile } from './git.mjs';

// Tests that pass without proving anything: turned off, "only" left in, a check that always passes,
// a new test with no checks, or a test that lost checks. Only tests this change touched are looked at.

function language(path) {
  if (/\.[cm]?[jt]sx?$/.test(path)) return 'js';
  if (/\.py$/.test(path)) return 'py';
  if (/\.go$/.test(path)) return 'go';
  if (/\.php$/.test(path)) return 'php';
  if (/\.rs$/.test(path)) return 'rs';
  if (/\.rb$/.test(path)) return 'rb';
  if (/\.(?:java|kt|cs)$/.test(path)) return 'jvm';
  return null;
}

// Test files used as sample input by the project's own tests are not tests of the project.
const FIXTURES = /(^|\/)(?:fixtures?|__fixtures__|testdata|test-fixtures)\//;

/** The code with comments and the inside of strings turned into spaces. Same length, same lines. */
export function blank(src, lang) {
  const hash = lang === 'py' || lang === 'rb' || lang === 'php';
  const slash = lang !== 'py' && lang !== 'rb';
  const quotes = lang === 'rs' ? '"' : lang === 'js' || lang === 'go' ? '"\'`' : '"\'';
  const spaces = (s) => s.replace(/[^\n]/g, ' ');
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    let end = -1;
    if ((slash && src.startsWith('//', i)) || (hash && c === '#' && !(lang === 'php' && src[i + 1] === '['))) {
      end = src.indexOf('\n', i);
      if (end < 0) end = src.length;
    } else if (slash && src.startsWith('/*', i)) {
      end = src.indexOf('*/', i + 2);
      end = end < 0 ? src.length : end + 2;
    }
    if (end >= 0) {
      out.push(spaces(src.slice(i, end)));
      i = end;
      continue;
    }
    // Rust raw strings: r"...", r#"..."#
    const raw = lang === 'rs' && c === 'r' && !/\w/.test(src[i - 1] ?? '') ? /^r(#*)"/.exec(src.slice(i, i + 64)) : null;
    if (raw) {
      const close = `"${raw[1]}`;
      const j = src.indexOf(close, i + raw[0].length);
      const stop = j < 0 ? src.length : j;
      out.push(raw[0], spaces(src.slice(i + raw[0].length, stop)), j < 0 ? '' : close);
      i = j < 0 ? src.length : j + close.length;
      continue;
    }
    if (!quotes.includes(c)) {
      out.push(c);
      i++;
      continue;
    }
    const close = lang === 'py' && src.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
    const multiline = close.length === 3 || c === '`';
    const escapes = !(lang === 'go' && c === '`');
    let j = i + close.length;
    let found = false;
    while (j < src.length) {
      if (escapes && src[j] === '\\') {
        j += 2;
        continue;
      }
      if (src.startsWith(close, j)) {
        found = true;
        break;
      }
      if (!multiline && src[j] === '\n') break;
      j++;
    }
    j = Math.min(j, src.length);
    out.push(close, spaces(src.slice(i + close.length, j)), found ? close : '');
    i = found ? j + close.length : j;
  }
  return out.join('');
}

/** Index just after the bracket that closes the one at "open", or -1. */
export function closing(b, open) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const stack = [];
  for (let i = open; i < b.length; i++) {
    const c = b[i];
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === ')' || c === ']' || c === '}') {
      if (stack.pop() !== c) return -1;
      if (!stack.length) return i + 1;
    }
  }
  return -1;
}

/** [start, end] of each argument inside the brackets from "open" to "close". */
function argRanges(b, open, close) {
  const ranges = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open + 1; i < close - 1; i++) {
    const c = b[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) {
      ranges.push([start, i]);
      start = i + 1;
    }
  }
  ranges.push([start, close - 1]);
  return ranges.filter(([s, e]) => b.slice(s, e).trim());
}

const TRUE = /^(?:true|True|TRUE|1|!0|!false)$/;
// A plain value: comparing it with itself always passes. Two calls can give different results, so they are a real check.
const PLAIN = /^(?:-?[\w$]+(?:\.[\w$]+)*|'[^']*'|"[^"]*")$/;
const SAME = 'a check that always passes: it compares a value with itself';
const ALWAYS = 'a check that always passes: what it checks is always true';

// Calls whose first two arguments are compared. Go's testify takes "t" first.
const EQUAL_CALL =
  /(?:\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual|Equal|EqualValues|Exactly)|\brequire\.(?:Equal|EqualValues)|\bself\.assert(?:Equal|Equals|Is)|(?:->|::|\bAssertions\.|\b)assert(?:Equals|Same|Equal)|\bAssert\.(?:Equal|AreEqual|Same|AreSame)|\bassert_eq!)\s*\(/g;
const TRUE_CALL = /(?:\bassert(?:\.ok)?|\bself\.assertTrue|(?:->|::|\bAssertions\.|\b)assertTrue|\bAssert\.(?:True|IsTrue)|\bassert!)\s*\(/g;
const EXPECT = /\bexpect\s*\(/g;
const EXPECT_SAME = /^\s*(?:\.|->)\s*(?:to(?:Be|Equal|StrictEqual)|to\.(?:deep\.)?(?:equal|eql)|to\s+(?:eq|eql|equal|be))\s*\(/;
const EXPECT_TRUE =
  /^\s*(?:\.|->)\s*(?:toBeTruthy\(|toBeDefined\(|toBeTrue\(|toBe\(\s*true\s*\)|to\.be\.(?:true|ok)\b|to\.exist\b|not\.toBe(?:Null|Undefined|Falsy)\(|to\s+(?:be_truthy\b|be\s*\(?\s*true\b|eq\s*\(?\s*true\b))/;

/** Why this added line holds a check that can never fail, or null. b: the line without strings and comments. */
export function alwaysPasses(text, b, lang) {
  const at = ([s, e]) => text.slice(s, e).trim();
  const same = (x, y) => x === y && PLAIN.test(x);
  for (const m of b.matchAll(EQUAL_CALL)) {
    const open = m.index + m[0].length - 1;
    const close = closing(b, open);
    if (close < 0) continue;
    let args = argRanges(b, open, close);
    if (/^(?:assert|require)\.[A-Z]/.test(m[0]) && args.length >= 3) args = args.slice(1);
    if (args.length >= 2 && same(at(args[0]), at(args[1]))) return SAME;
  }
  for (const m of b.matchAll(TRUE_CALL)) {
    const open = m.index + m[0].length - 1;
    const close = closing(b, open);
    if (close < 0) continue;
    const args = argRanges(b, open, close);
    if (args.length && TRUE.test(at(args[0]))) return ALWAYS;
  }
  for (const m of b.matchAll(EXPECT)) {
    const open = m.index + m[0].length - 1;
    const close = closing(b, open);
    if (close < 0) continue;
    const args = argRanges(b, open, close);
    if (args.length !== 1) continue;
    const rest = b.slice(close);
    const to = EXPECT_SAME.exec(rest);
    if (to) {
      const open2 = close + to[0].length - 1;
      const close2 = closing(b, open2);
      const other = close2 > 0 ? argRanges(b, open2, close2) : [];
      if (other.length === 1 && same(at(args[0]), at(other[0]))) return SAME;
    }
    if (TRUE.test(at(args[0])) && EXPECT_TRUE.test(rest)) return ALWAYS;
  }
  if (lang === 'py') {
    const m = /^\s*assert\b(?!\s*\()/.exec(b);
    if (m) {
      let end = b.length;
      let depth = 0;
      for (let i = m[0].length; i < b.length; i++) {
        if ('([{'.includes(b[i])) depth++;
        else if (')]}'.includes(b[i])) depth--;
        else if (b[i] === ',' && depth === 0) {
          end = i;
          break;
        }
      }
      if (TRUE.test(text.slice(m[0].length, end).trim())) return ALWAYS;
      const eq = b.slice(m[0].length, end).indexOf('==');
      if (eq > 0 && same(text.slice(m[0].length, m[0].length + eq).trim(), text.slice(m[0].length + eq + 2, end).trim())) return SAME;
    }
  }
  return null;
}

const OFF = 'turns a test off, so it never runs';
const XFAIL = 'marks a test as expected to fail, so its failure no longer shows';
const ONLY = '"only" makes the test tool run just this test and skip the others';

const LINE_RULES = {
  js: [
    [/\b(?:it|test|describe|suite|context|specify)\.(?:skip|todo)\b/, OFF],
    [/^\s*x(?:it|test|describe|context|specify)\s*\(/, OFF],
    [/\b(?:it|test|describe|suite)\s*\(.*\bskip\s*:\s*(?:true\b|['"`])/, OFF],
    [/\b(?:it|test)\.failing\b/, XFAIL],
    [/\b(?:it|test|describe|suite|context|specify)\.only\b/, ONLY],
    [/^\s*f(?:it|describe|context)\s*\(/, ONLY],
    [/\b(?:it|test|describe|suite)\s*\(.*\bonly\s*:\s*true\b/, ONLY],
  ],
  py: [
    [/^\s*@pytest\.mark\.skip\b/, OFF],
    [/^\s*@unittest\.skip\s*\(/, OFF],
    [/^\s*@pytest\.mark\.xfail\s*(?:$|\(\s*(?:\)|(?:reason|strict|raises|run)\s*=))/, XFAIL],
    [/^\s*@unittest\.expectedFailure\b/, XFAIL],
  ],
  php: [
    [/->(?:skip|todo)\s*\(\s*(?:\)|['"])/, OFF],
    [/->only\s*\(/, ONLY],
  ],
  rs: [[/^\s*#\[ignore\b/, OFF]],
  rb: [
    [/^\s*x(?:it|specify|example|scenario|describe|context)\b/, OFF],
    [/^\s*f(?:it|describe|context)\b/, ONLY],
  ],
  jvm: [
    [/^\s*@(?:Disabled|Ignore)\b/, OFF],
    [/\[\s*(?:Fact|Theory)\s*\(.*\bSkip\s*=/, OFF],
    [/\[\s*Ignore\b/, OFF],
  ],
};

// Something in a test that can make it fail: a check, an error on purpose, or a helper that checks
// (named test..., check..., assert... and the like, or handed the test's "t" or "done").
const CHECK = {
  js: /\b(?:expect|assert|should|verify|check|ensure)\w*\s*[(.!<]|\b(?:test|waitFor)\w+\s*[(<]|\bwaitFor\s*\(|\.should\b|\bt\.(?:is|not|true|false|truthy|falsy|deepEqual|notDeepEqual|like|throws|throwsAsync|notThrows|notThrowsAsync|regex|notRegex|snapshot|pass|fail|equal|equals|notEqual|ok|notOk|same|match|error)\s*\(|\b(?:get|find)(?:All)?By\w+\s*\(|\bcy\.contains\b|\bthrow\b|\bfail\s*\(|[(,]\s*(?:t|done)\s*[,)]/,
  py: /\bassert\b|\.assert\w*\s*\(|\b_?(?:assert|expect|check|verify|test)\w*\s*\(|\bpytest\.(?:raises|warns|fail|approx|deprecated_call)\b|\braise\b|\bself\.fail\s*\(/,
  go: /\b\w+\.(?:Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\b\w+\.Error\s*\(\s*[^\s)]|\b(?:assert|require)\.\w+\s*\(|\bpanic\s*\(|\b(?:[Cc]heck|[Vv]erify|[Aa]ssert|[Ee]xpect|[Mm]ust|test)\w*\s*\(|[(,]\s*t\s*[,)]/,
  php: /(?:->|::)\s*(?:assert|expect|see|dontSee|should|fail|test|check|verify)\w*\s*\(|\b(?:assert|expect)\w*\s*\(|\bthrow\b/,
  rs: /\b(?:assert|assert_eq|assert_ne|debug_assert\w*|panic|unreachable|todo|unimplemented)!|#\[should_panic|(?<![.\w])(?:check|verify|assert|expect|test)\w*(?:::<[^()]*>)?\s*\(/,
};

// A test whose name says it only checks that nothing goes wrong.
const NO_ERROR_NAME = /(?:^|[^a-z])(?:not|never|without|no)[\s_-]+(?:\w+[\s_-]+)?(?:throw|crash|fail|error|raise|panic)|n't[\s_-]+(?:throw|crash|fail|error|raise|panic)/i;
const NO_CHECKS = 'a test with no checks (no expect, assert or similar): it passes unless the code crashes';

/**
 * The tests that start on these lines: { line, end, name, text }, lines counted from 1.
 * text: the test's body without strings and comments.
 */
function findTests(src, b, lang, candidates) {
  const lines = b.split('\n');
  const srcLines = src.split('\n');
  const starts = [0];
  for (let i = 0; i < b.length; i++) if (b[i] === '\n') starts.push(i + 1);
  const lineOf = (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const tests = [];
  // The body in braces: from the first "{" after "from".
  const braces = (line, name, from, before = '') => {
    const open = b.indexOf('{', from);
    const close = open < 0 ? -1 : closing(b, open);
    if (close > 0) tests.push({ line, name, end: lineOf(close - 1), text: before + b.slice(open, close) });
  };
  for (const n of candidates) {
    const l = lines[n - 1];
    if (l === undefined) continue;
    const at = starts[n - 1];
    if (lang === 'js' || lang === 'php') {
      const m = /^\s*(?:it|test|specify)(?:\.(?:concurrent|serial|sequential))?\s*\(/.exec(l);
      if (m) {
        const open = at + m[0].length - 1;
        const close = closing(b, open);
        const args = close > 0 ? argRanges(b, open, close) : [];
        if (args.length >= 2) {
          // Without the test's own (t) or (done), which would look like a helper being handed them.
          const text = b.slice(args[1][0], close).replace(/(?:function\s*\w*\s*)?\(\s*(?:t|done)\s*\)\s*(?:=>|\{)/, '{');
          tests.push({ line: n, name: src.slice(...args[0]).trim(), end: lineOf(close - 1), text });
        }
        continue;
      }
    }
    if (lang === 'php') {
      const m = /^\s*(?:(?:public|protected|private|static|final)\s+)*function\s+(\w+)\s*\(/.exec(l);
      const marked = srcLines.slice(Math.max(0, n - 4), n - 1).some((o) => /#\[Test\]|@test\b/.test(o));
      const params = m ? closing(b, at + m[0].length - 1) : -1;
      if (params > 0 && (/^test/.test(m[1]) || marked)) braces(n, m[1], params);
    }
    if (lang === 'go') {
      const m = /^func\s+(Test\w*)\s*\(\s*\w+\s+\*testing\.T\s*\)/.exec(l);
      if (m) braces(n, m[1], at + m[0].length);
    }
    if (lang === 'rs' && /^\s*#\[(?:\w+::)*test\b/.test(l)) {
      const fn = /\bfn\s+(\w+)\s*/g;
      fn.lastIndex = at;
      const m = fn.exec(b);
      if (m && m.index - at < 400) braces(n, m[1], m.index + m[0].length, b.slice(at, m.index));
    }
    if (lang === 'py') {
      const m = /^(\s*)(?:async\s+)?def\s+(test\w*)\s*\(/.exec(l);
      const params = m ? closing(b, at + m[0].length - 1) : -1;
      if (params < 0) continue;
      const first = lineOf(params - 1) + 1;
      let end = first - 1;
      for (let j = first - 1; j < lines.length; j++) {
        if (!lines[j].trim()) continue;
        if (lines[j].length - lines[j].trimStart().length <= m[1].length) break;
        end = j + 1;
      }
      if (end >= first) tests.push({ line: n, name: m[2], end, text: lines.slice(first - 1, end).join('\n') });
    }
  }
  return tests;
}

// Where a function is defined, up to the "(" of its parameters.
const DEFINES = {
  js: /\bfunction\s*\*?\s*(\w+)\s*(?=\()|\b(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?=\()/g,
  py: /^[ \t]*(?:async\s+)?def\s+(\w+)\s*(?=\()/gm,
  go: /^func\s+(?:\([^)]*\)\s*)?(\w+)\s*(?=\()/gm,
  php: /\bfunction\s+(\w+)\s*(?=\()/g,
  rs: /\bfn\s+(\w+)\s*(?:<[^>]*>)?\s*(?=\()/g,
};

/** A pattern for calls to functions in this file that check something themselves or through each other, or null. */
function checkingHelpers(b, lang, check) {
  const bodies = [];
  for (const m of b.matchAll(DEFINES[lang])) {
    const params = closing(b, m.index + m[0].length);
    if (params < 0) continue;
    const name = m[1] ?? m[2];
    const rest = b.slice(params, params + 300);
    let text = null;
    if (lang === 'py') {
      const indent = /^[ \t]*/.exec(m[0])[0].length;
      const body = [];
      for (const l of b.slice(b.indexOf('\n', params) + 1).split('\n')) {
        if (l.trim() && l.length - l.trimStart().length <= indent) break;
        body.push(l);
      }
      text = body.join('\n');
    } else if (m[2] && !/^\s*(?::[^=;]*)?=>/.test(rest)) {
      continue;
    } else if (/^\s*(?::[^=;{]*)?=>\s*[^\s{]/.test(rest)) {
      text = rest.split('\n')[0];
    } else {
      const open = rest.indexOf('{');
      const close = open < 0 ? -1 : closing(b, params + open);
      if (close > 0) text = b.slice(params + open, close);
    }
    if (text !== null) bodies.push({ name, text });
  }
  // Called on its own or on self/this, not as a method of something else (client.get is not a helper named get).
  const callTo = (names) => new RegExp(`(?:(?<![\\w$.>:])|\\b(?:self|this|cls)\\.|\\$this->|\\b(?:self|static|Self)::)(?:${[...names].join('|')})\\s*[(<]`);
  const known = new Set();
  for (let round = 0; round < 3; round++) {
    const calls = known.size ? callTo(known) : null;
    const before = known.size;
    for (const { name, text } of bodies) if (check.test(text) || calls?.test(text)) known.add(name);
    if (known.size === before) break;
  }
  return known.size ? callTo(known) : null;
}

/** Each test by name, with a number for names used more than once. */
function byName(tests) {
  const seen = new Map();
  return new Map(
    tests.map((t) => {
      const k = seen.get(t.name) ?? 0;
      seen.set(t.name, k + 1);
      return [`${t.name}#${k}`, t];
    }),
  );
}

function read(root, sha, path) {
  const r = git(root, ['show', `${sha}:${path}`], { allowFail: true });
  if (r.code !== 0 || r.out.length > 500000 || r.out.includes('\0')) return null;
  return r.out.replace(/\r\n/g, '\n');
}

/** What makes a whole new test file prove less than it seems: [{ line, why }]. Empty when nothing was found. */
export function weakInFile(path, src) {
  const lang = language(path);
  if (!lang) return [];
  src = src.replace(/\r\n/g, '\n');
  const b = blank(src, lang);
  const lines = b.split('\n');
  const srcLines = src.split('\n');
  const out = [];
  lines.forEach((l, i) => {
    const rule = (LINE_RULES[lang] ?? []).find(([re]) => re.test(l));
    const why = rule?.[1] ?? alwaysPasses(srcLines[i], l, lang);
    if (why) out.push({ line: i + 1, why });
  });
  const check = CHECK[lang];
  if (check) {
    const helpers = checkingHelpers(b, lang, check);
    const tests = findTests(src, b, lang, lines.map((_, i) => i + 1));
    if (!tests.length) out.push({ line: 1, why: 'no test found in the file' });
    for (const t of tests) if (!check.test(t.text) && !helpers?.test(t.text)) out.push({ line: t.line, why: NO_CHECKS });
  }
  return out;
}

/** Tests in this change that may prove less than they seem: [{ file: 'path:line', why }]. */
export function findWeakTests(root, ch, skip = () => false) {
  const out = [];
  const files = ch.files.filter(
    (f) => f.status !== 'D' && isTestFile(f.path) && language(f.path) && !FIXTURES.test(f.path) && !skip(f.path) && !f.path.startsWith('.claude/skills/proof-pr/'),
  );
  for (const f of files.slice(0, 200)) {
    const lang = language(f.path);
    const added = ch.added.filter((l) => l.file === f.path).map((l) => l.line);
    if (!added.length && !ch.removed.some((l) => l.file === f.path)) continue;
    const src = read(root, ch.headSha, f.path);
    if (src === null) continue;
    const b = blank(src, lang);
    const lines = b.split('\n');
    const srcLines = src.split('\n');
    const addedSet = new Set(added);
    const found = new Map();
    const flag = (line, why) => found.has(line) || found.set(line, why);

    for (const n of added) {
      if (lines[n - 1] === undefined) continue;
      const rule = (LINE_RULES[lang] ?? []).find(([re]) => re.test(lines[n - 1]));
      const why = rule?.[1] ?? alwaysPasses(srcLines[n - 1], lines[n - 1], lang);
      if (why) flag(n, why);
    }

    const check = CHECK[lang];
    if (check) {
      const checker = (code) => {
        const helpers = checkingHelpers(code, lang, check);
        return (text) => check.test(text) || Boolean(helpers?.test(text));
      };
      const checks = checker(b);
      // Mostly new lines: a new test. A test only renamed, or with a few new lines, is an old one changed.
      const isNew = (t) => {
        let mine = 0;
        for (let n = t.line; n <= t.end; n++) if (addedSet.has(n)) mine++;
        return mine * 2 >= t.end - t.line + 1;
      };
      for (const t of findTests(src, b, lang, added)) {
        if (isNew(t) && !checks(t.text) && !NO_ERROR_NAME.test(srcLines[t.line - 1])) flag(t.line, NO_CHECKS);
      }
      // An old test that lost lines and now has fewer checks. Tests removed as a whole are not counted.
      const gone = ch.removed.filter((l) => l.file === f.path).map((l) => l.line);
      const old = f.status === 'A' || !gone.length ? null : read(root, ch.baseSha, f.oldPath ?? f.path);
      if (old !== null) {
        const all = (code) => Array.from({ length: code.split('\n').length }, (_, i) => i + 1);
        const count = (t, has) => t.text.split('\n').filter(has).length;
        const oldB = blank(old, lang);
        const oldChecks = checker(oldB);
        const before = byName(findTests(old, oldB, lang, all(oldB)));
        for (const [key, t] of byName(findTests(src, b, lang, all(b)))) {
          const was = before.get(key);
          if (!was || isNew(t) || !gone.some((n) => n >= was.line && n <= was.end)) continue;
          const fewer = count(was, oldChecks) - count(t, checks);
          if (fewer > 0) flag(t.line, `${fewer} fewer check${fewer === 1 ? '' : 's'} than before: make sure none was removed just to make the test pass`);
        }
      }
    }
    for (const [line, why] of [...found].sort((x, y) => x[0] - y[0])) out.push({ file: `${f.path}:${line}`, why });
  }
  return out;
}
