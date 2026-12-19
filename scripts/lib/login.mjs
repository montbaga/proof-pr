// The "login" setting: how proof-pr logs in to an app before it photographs pages that need a login.
//   "login": { "page": "/login", "user": "test@example.com" }                    the password comes from PROOF_PR_LOGIN_PASSWORD
//   "login": { "page": "/login", "user": "test@example.com", "password": "$MY_SECRET" }
//   "login": { "page": "/login", "fill": { "#email": "test@example.com", "#pass": "$MY_SECRET" }, "click": "#go" }
// A value written as $NAME is read from that variable, so a real password never has to be in the code.

export const PASSWORD_ENV = 'PROOF_PR_LOGIN_PASSWORD';

// The field for the user name or email, when the setting does not say which: the first one shown, in this order.
const USER_FIELDS = [
  'input[type=email]',
  'input[autocomplete=username]',
  'input[autocomplete=email]',
  'input[name*=email i]',
  'input[name*=user i]',
  'input[name*=login i]',
  'input[id*=email i]',
  'input[id*=user i]',
  'input[type=text]',
];

// Pages whose address says they are about logging in: a login form there is the page itself.
export const LOGIN_PAGE = /(?:^|[/_.-])(?:log[-_]?in|sign[-_]?in|sign[-_]?up|register|auth|password|session)(?:$|[/_.?-])/i;

function valueOf(raw, env, what) {
  const text = String(raw ?? '');
  const m = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(text);
  if (!m) return { value: text };
  const got = env[m[1]];
  // Azure Pipelines passes the text "$(NAME)" when a secret variable is not set.
  if (!got || /^\$\(/.test(got)) {
    return { error: `${what} comes from ${m[1]}, which is not set. Add it as a secret to the pipeline (in the GitHub Action: the "login-password" input).` };
  }
  return { value: got };
}

/**
 * The login steps from the setting: { page, fields: [{ label, find, value }], click, secrets }, null when there is
 * no setting, or { error }. secrets: the values to hide from anything proof-pr shows.
 */
export function loginPlan(setting, env = process.env) {
  if (!setting) return null;
  const s = typeof setting === 'object' && !Array.isArray(setting) ? setting : {};
  const fields = [];
  if (s.fill && typeof s.fill === 'object') {
    for (const [selector, raw] of Object.entries(s.fill)) {
      const v = valueOf(raw, env, `The value for "${selector}"`);
      if (v.error) return { error: v.error };
      fields.push({ label: `field "${selector}"`, find: [selector], value: v.value });
    }
    if (!fields.length) return { error: 'The "fill" in the "login" setting is empty. List the fields to fill, for example { "#email": "test@example.com" }.' };
  } else {
    if (!s.user) return { error: 'The "login" setting needs "user" (the test user\'s name or email), or "fill" with the fields to fill.' };
    const user = valueOf(s.user, env, 'The user');
    if (user.error) return { error: user.error };
    const password = valueOf(s.password ?? `$${PASSWORD_ENV}`, env, 'The password');
    if (password.error) return { error: password.error };
    fields.push(
      { label: 'field for the user name or email', find: USER_FIELDS, value: user.value },
      { label: 'password field', find: ['input[type=password]'], value: password.value },
    );
  }
  const page = String(s.page ?? '/login');
  return {
    page: page.startsWith('/') ? page : `/${page}`,
    fields,
    click: typeof s.click === 'string' && s.click ? s.click : null,
    secrets: fields.map((f) => f.value).filter((v) => v.length >= 4),
  };
}

/** The text with every login value replaced by [hidden]. */
export const hideSecrets = (text, secrets = []) => secrets.reduce((t, v) => t.split(v).join('[hidden]'), String(text));
