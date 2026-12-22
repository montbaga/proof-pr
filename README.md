<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/hero-light.svg">
  <img src="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/hero-dark.svg" alt="proof-pr: every pull request, proven" width="100%">
</picture>

<br><br>

[**See It in Action**](#see-it-in-action) &nbsp;·&nbsp;
[**Quick Start**](#quick-start-github) &nbsp;·&nbsp;
[**Install**](#install--uninstall) &nbsp;·&nbsp;
[**AI Coding Tools**](#in-your-ai-coding-tool-mcp) &nbsp;·&nbsp;
[**Under the Hood**](#under-the-hood) &nbsp;·&nbsp;
[**With AI or Without**](#with-ai-or-without) &nbsp;·&nbsp;
[**For Your Team**](#for-your-team) &nbsp;·&nbsp;
[**Contact Monty**](#lets-talk)

<br>

<a href="https://www.npmjs.com/package/@montbaga/proof-pr"><img alt="npm" src="https://img.shields.io/npm/v/@montbaga/proof-pr?label=npm&color=ff7b3b&labelColor=0f181c"></a>
<a href="https://github.com/montbaga/proof-pr/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/montbaga/proof-pr/ci.yml?branch=main&label=CI&labelColor=0f181c"></a>
<a href="https://github.com/montbaga/proof-pr/blob/main/LICENSE.md"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache%202.0-3dd98f?labelColor=0f181c"></a>
<img alt="Zero dependencies" src="https://img.shields.io/badge/dependencies-0-3dd98f?labelColor=0f181c">
<a href="https://github.com/montbaga/proof-pr/commits/main"><img alt="Last commit" src="https://img.shields.io/github/last-commit/montbaga/proof-pr.svg?color=ece6da&labelColor=0f181c"></a>
<a href="https://gitea.com/gitea/awesome-gitea"><img alt="Mentioned in Awesome Gitea" src="https://img.shields.io/badge/mentioned_in-Awesome_Gitea-609926?labelColor=0f181c"></a>
<a href="#lets-talk"><img alt="Say hello to Monty Bagati" src="https://img.shields.io/badge/say_hello-Monty_Bagati-ffc857?labelColor=17272e"></a>
<a href="https://github.com/sponsors/montbaga"><img alt="Sponsor" src="https://img.shields.io/badge/sponsor-%E2%9D%A4-ff7b3b?labelColor=0f181c"></a>

</div>

<br>

> **The problem in one minute:** a pull request says "fixed and tested", but the reviewer never sees the test run, never sees how the page looks now, and cannot tell what would be hard to undo. AI-written descriptions sound sure, yet nothing checked them, and an AI agent can make a failing test pass by turning it off.
>
> **proof-pr shows it instead.** It runs the pull request's own tests on the old and the new code, takes before and after screenshots, compares your API's answers and the download size before and after, flags hard-to-undo changes and tests that only look like proof, and puts it all in **one comment**. An AI explanation is optional, and every name it writes is checked against the real code. Your AI coding tool can run the same checks before it pushes.

<br>

## See it in action

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/showcase-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/showcase-light.png">
  <img src="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/showcase-dark.png" alt="A real proof-pr comment: the AI note, Verdict FIXED with the test results, before and after screenshots with the change boxed in red, and three fake tests flagged under Risk" width="100%">
</picture>

<br>

<table width="100%">
<tr>
<td width="25%" valign="top">
  <strong>1 · Real proof</strong><br><br>
  The pull request's tests run on the old and the new code. Fails before, passes after: FIXED, proven, not claimed.
</td>
<td width="25%" valign="top">
  <strong>2 · Pictures, not promises</strong><br><br>
  Before and after screenshots of the pages that changed, on desktop and phone, with every change boxed in red.
</td>
<td width="25%" valign="top">
  <strong>3 · Fake tests caught</strong><br><br>
  A test turned off, a check that always passes, a test that checks nothing: listed before anyone merges.
</td>
<td width="25%" valign="top">
  <strong>4 · One comment, kept fresh</strong><br><br>
  The checks update on every push. The AI note is written once, and the comment says when the code has moved on.
</td>
</tr>
</table>

### Backend changes too

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/backend-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/backend-light.png">
  <img src="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/backend-dark.png" alt="A real proof-pr comment: API answers, 2 of 3 changed, with the changed words and a version going from 1 to 2; Download size, grew by 1.5 KB, with the file that grew" width="100%">
</picture>

<br>

A change with no page to photograph gets proof too. With `"api"` in `.proof-pr.json`, proof-pr starts the old and the new app, asks both the same questions, and shows which answers changed. With `"size": "auto"`, it builds both and shows what a browser downloads before and after. Both are off until you turn them on ([Settings](#reference--troubleshooting)).

### How to read the comment

| Part | What it tells you |
| :--- | :--- |
| **AI note** (optional) | What changed and why, the changed lines, what to watch out for, how hard it is to undo, and where to start reading. Written once, by your AI model. |
| **Proof** | The verdict, then the test results on the old and the new code. |
| **Proof by a test written by AI** (with an AI key) | Only when the pull request has no test of its own: a test your AI model wrote, run on the old and the new code. The test is shown, so you can read it and add it to the pull request. |
| **Screenshots** | The pages before and after, with every change boxed in red. Pages behind a login too, with a test user ([how](#pages-behind-a-login)). |
| **API answers** (optional) | What your API answered before and after, part by part. Parts that change on every ask, like times and IDs, are left out. |
| **Download size** (optional) | How much a browser downloads before and after, and the files that grew or shrank the most. |
| **Risk** | Changes that are hard to undo, other code that uses a function the change touched, and tests that may prove less than they seem. Found by rules, not by the AI. |

The checks update on every push. Without an AI key, the comment has only the checks. On GitHub, a risk finding about one line also shows on that line under **Files changed**, once. A note someone posts from their own computer stays its own comment, under their name. proof-pr never edits or deletes other comments.

<details>
<summary><b>What the verdicts mean</b></summary>

| Verdict | Old code | New code | What it means |
| :--- | :--- | :--- | :--- |
| **FIXED** | ❌ fails | ✅ passes | Real proof: the test catches the problem, and this change fixes it. |
| **STILL PASSES** | ✅ passes | ✅ passes | Nothing broke, but the test does not prove the change works. Add a test that fails on the old code. |
| **BROKEN** | ✅ passes | ❌ fails | This change breaks the test. |
| **STILL FAILS** | ❌ fails | ❌ fails | The change did not fix it. |

**TOO SLOW** and **SETUP FAILED** mean the test was stopped, or the project could not be set up, so nothing was proven. If the old code failed only because a file or function was missing, the Proof part says it is weaker proof.

A test written by AI gets its own verdicts, because the AI guessed what the change should do:

| Verdict | Old code | New code | What it means |
| :--- | :--- | :--- | :--- |
| **CHANGED (test written by AI)** | ❌ fails | ✅ passes | The change makes the code do something new. Read the test: if it checks what you wanted, add it to the pull request. |
| **NO DIFFERENCE** | ✅ passes | ✅ passes | The test shows nothing about this change. |
| **AI TEST FAILS** | any | ❌ fails | The change breaks what the test checks, or the AI misread the change. Read the test. |

</details>

---

## Quick start: GitHub

Every push to a pull request gets checked, with an AI note. Two ways:

- **The GitHub Action:** one file, nothing to install. About 2 minutes.
- **`setup-ci`:** also lets your team comment `/proof-pr` for a new note, and keeps the settings in your repo. About 5 minutes.

On another platform? Jump to [GitLab](#step-by-step-gitlab), [Azure DevOps](#step-by-step-azure-devops), [Gitea and Forgejo](#step-by-step-gitea-and-forgejo) or [Bitbucket](#step-by-step-bitbucket).

### The GitHub Action

**1 · Add this file** as `.github/workflows/proof-pr.yml`, then commit and push it to `main`.
```yaml
name: proof-pr
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions:
  contents: write   # only to save screenshots on the proof-pr-assets branch
  pull-requests: write
  issues: write
concurrency:
  group: proof-pr-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  proof-pr:
    runs-on: ubuntu-latest
    timeout-minutes: 40
    steps:
      - uses: montbaga/proof-pr@v1
        with:
          ai-key: ${{ secrets.PROOF_PR_AI_KEY }}   # leave this out for no AI
```

**2 · Add your AI key** (skip it for no AI)

On GitHub: **Settings → Secrets and variables → Actions → New repository secret**. Name: `PROOF_PR_AI_KEY`. Secret: your key from any AI service.

**3 · Open a pull request.** proof-pr finds your tests, pages and packages by itself. For a new AI note, open **Checks** on the pull request and click **Re-run all jobs** on proof-pr.

Settings in `.proof-pr.json` work here too ([Settings](#reference--troubleshooting)). Need a database or other setup first? Put your own steps before proof-pr, starting with `actions/checkout` with `ref: ${{ github.event.pull_request.head.sha }}` and `fetch-depth: 0`. proof-pr then uses that code and the packages you installed.

### With setup-ci

The commands are the same in PowerShell, Terminal and Git Bash.

**1 · Add `/proof-pr` to Claude Code** (optional)
```sh
npx @montbaga/proof-pr install
```
Close and reopen Claude Code.

**2 · Open your project, on `main`**
```sh
cd path/to/your/project
git checkout main
git pull
```

**3 · Set up proof-pr**
```sh
npx @montbaga/proof-pr setup-ci
```
Screenshots are automatic. On each pull request, proof-pr finds every page the change can make look different (pages it edits, and pages that load a changed CSS or JavaScript file) and photographs them before and after: 1 page or 100. No page affected, no screenshots.

**4 · Commit and push**
```sh
git add .github/workflows/proof-pr.yml .proof-pr.json
git add -f .claude/skills/proof-pr
git commit -m "Add proof-pr"
git push
```

**5 · Add your AI key** (skip it for no AI)

On GitHub: **Settings → Secrets and variables → Actions → New repository secret**. Name: `PROOF_PR_AI_KEY`. Secret: your key from any AI service. Click **Add secret**.

**6 · Open a pull request**

Push a branch and open a pull request into `main`. In 2 to 5 minutes one comment appears: the AI note on top, the checks below. Every new push updates it. Comment `/proof-pr` for a new AI note.

> Pull requests opened before step 4 do not have proof-pr on their branch yet: click **Update branch** on them first.

---

## Why this exists

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/pillars-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/pillars-light.svg">
  <img src="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/pillars-dark.svg" alt="Five pillars: real proof, before and after, risk by rules, any AI or none, one comment" width="100%">
</picture>

<br>

| A usual pull request note | How proof-pr fixes it |
| :--- | :--- |
| "Tested locally" | Runs the tests on the old and the new code, and shows both results |
| "Looks fine" | Before and after screenshots, with the change boxed in red |
| Names that may not exist | Every file and code name in the note is checked against the real code |
| "Low risk", as an opinion | Rules find what is hard to undo: migrations, version bumps, deleted files |
| Tests that only look like proof | Rules flag tests that are turned off, checks that always pass, new tests that check nothing, and tests that lost checks |
| A secret can slip in | Keys and tokens stop the post, and test output is cleaned |

### How it compares

proof-pr does not replace a review bot or a visual testing service. It adds the proof they leave out.

| | Proof: the new test fails on the old code and passes on the new | Before and after screenshots | Works with no AI | Reviews the code line by line | Cost |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **proof-pr** | Yes | Yes, of the pages the change can affect, found by itself | Yes | No | Free and open source. The AI note uses your own key |
| CodeRabbit | Not in its docs | Yes, with Verify, billed per use | No | Yes | Free for public repositories, otherwise per review |
| GitHub Copilot code review | Not in its docs (it can run tests while it reviews) | Not in its docs | No | Yes | AI credits, about $0.25 to $10 a review |
| PR-Agent | No | No | No | Yes | Free and open source, with your own AI key |
| Percy, Chromatic, Argos | No | Yes, from screenshot calls in your tests or from Storybook | Yes | No | Free up to 5,000 screenshots a month, then from $100 a month |

proof-pr runs on GitHub, GitLab, Azure DevOps, Bitbucket, Gitea and Forgejo. Of the tools above, only PR-Agent lists Gitea, and none lists Forgejo.

Where the others do better:

- CodeRabbit, Copilot and PR-Agent read every line and point out bugs, security holes and style problems. proof-pr does not review code, so use one of them next to it.
- CodeRabbit Verify writes its own test scenarios from the change. proof-pr runs the tests your project has and the ones the pull request brings. With an AI key, a pull request with no test of its own gets one test written by your AI model, clearly marked as such.
- Percy, Chromatic and Argos keep approved screenshots over time, cover several browsers and Storybook, and have a review screen. proof-pr compares one pull request with the code it goes into, in Chromium.

<sub>Checked on each tool's own pages in December 2026. Prices and features change: if something here is out of date, please <a href="https://github.com/montbaga/proof-pr/issues/new">open an issue</a>.</sub>

---

## Install & uninstall

You need **Node 18+** and **git**. Screenshots also need **Node 22+** and **Chrome or Edge**. Nothing else: proof-pr has no dependencies.

<table width="100%">
<tr>
<td width="25%" valign="top">
  <strong>1 · Claude Code skill</strong><br><br>
  <code>npx @montbaga/proof-pr install</code><br><br>
  Then start a new Claude Code session, open your project, and type <code>/proof-pr</code>.
</td>
<td width="25%" valign="top">
  <strong>2 · Any AI coding tool</strong><br><br>
  <code>npx -y @montbaga/proof-pr mcp</code><br><br>
  Cursor, Codex, VS Code, Gemini CLI and others. See <a href="#in-your-ai-coding-tool-mcp">AI coding tools</a>.
</td>
<td width="25%" valign="top">
  <strong>3 · Command line</strong><br><br>
  <code>npm install -g @montbaga/proof-pr</code><br><br>
  Then run <code>proof-pr</code> in any project. No coding agent needed.
</td>
<td width="25%" valign="top">
  <strong>4 · Your team's pipeline</strong><br><br>
  <code>proof-pr setup-ci</code><br><br>
  Run it once in your project. See <a href="#for-your-team">For your team</a>. On GitHub, <a href="#the-github-action">the GitHub Action</a> is one file instead.
</td>
</tr>
</table>

> **Type the `@montbaga/` part.** The package is [`@montbaga/proof-pr`](https://www.npmjs.com/package/@montbaga/proof-pr). The plain name `proof-pr` on npm is a different tool.

<details>
<summary><b>All install and uninstall commands, and what goes where</b></summary>

#### Claude Code skill
```sh
npx @montbaga/proof-pr install      # copies the skill to ~/.claude/skills/proof-pr
npx @montbaga/proof-pr uninstall    # removes it again
```
To update, run `npx @montbaga/proof-pr@latest install`.

#### Command line
```sh
npm install -g @montbaga/proof-pr     # adds the proof-pr command
npm uninstall -g @montbaga/proof-pr
```
No global install? Put `npx @montbaga/proof-pr` in front of any command, for example `npx @montbaga/proof-pr info`.

Installed it from GitHub before 1.0.9? Remove that copy first: `npm uninstall -g proof-pr`.

#### From a copy of this repo
```sh
git clone https://github.com/montbaga/proof-pr.git
node proof-pr/scripts/proof-pr.mjs install
```

#### What goes where
```text
~/.claude/skills/proof-pr/                       the Claude Code skill (install)
<project>/.claude/skills/proof-pr/               a copy for your team and pipeline (setup-ci)
<project>/.proof-pr.json                         settings (setup-ci)
<project>/.github/workflows/proof-pr.yml         GitHub (setup-ci)
<project>/.gitlab/proof-pr.gitlab-ci.yml         GitLab (setup-ci)
<project>/.azure-pipelines/proof-pr*.yml         Azure DevOps (setup-ci)
<project>/.gitea/workflows/proof-pr.yml          Gitea and Forgejo (setup-ci)
<project>/bitbucket-pipelines.yml                Bitbucket (setup-ci)
```
`setup-ci` only writes files. It never commits or pushes.

</details>

---

## In your AI coding tool (MCP)

proof-pr also runs as an MCP server, the standard way AI coding tools use other tools. Your AI agent can then check its own work before it pushes: it runs the tests on the old and the new code, and if the result is not FIXED, it fixes the code or writes a better test first.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/mcp-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/mcp-light.png">
  <img src="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/mcp-dark.png" alt="A real Claude Code run: the agent asks proof-pr what changed, reads the test, then proves it on the old and the new code and gets Verdict FIXED before pushing" width="100%">
</picture>

<br>

The agent gets seven tools: `change_info`, `prove`, `screenshots`, `api_answers`, `download_size`, `check_note` and `post_note`. Nothing is posted until you say yes. proof-pr is in the [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.montbaga/proof-pr`.

**Claude Code**
```sh
claude mcp add proof-pr -- npx -y @montbaga/proof-pr mcp
```
On Windows: `claude mcp add proof-pr -- cmd /c npx -y @montbaga/proof-pr mcp`. Claude Code can also use the `/proof-pr` skill ([Install](#install--uninstall)).

**Cursor**: in `.cursor/mcp.json` in your project
```json
{
  "mcpServers": {
    "proof-pr": { "command": "npx", "args": ["-y", "@montbaga/proof-pr", "mcp", "--folder", "${workspaceFolder}"] }
  }
}
```

**VS Code with GitHub Copilot**: in `.mcp.json` in your project's main folder. Claude Code reads this file too.
```json
{
  "mcpServers": {
    "proof-pr": { "command": "npx", "args": ["-y", "@montbaga/proof-pr", "mcp"] }
  }
}
```

**Codex**: in `~/.codex/config.toml`. Codex stops a tool after 60 seconds unless told otherwise, and a proof runs your tests twice.
```toml
[mcp_servers.proof-pr]
command = "npx"
args = ["-y", "@montbaga/proof-pr", "mcp"]
startup_timeout_sec = 30
tool_timeout_sec = 900
```

**Gemini CLI**
```sh
gemini mcp add -s user proof-pr npx -y @montbaga/proof-pr mcp
```
On Windows: `gemini mcp add -s user proof-pr cmd /c npx -y @montbaga/proof-pr mcp`.

**Windsurf and other tools**: add the same `mcpServers` entry as for VS Code to the tool's MCP settings.

On Windows, if a tool cannot start `npx`, use `"command": "cmd"` and put `"/c", "npx"` first in `args`. If a tool starts the server outside your project, the error tells the agent to pass the project's folder.

---

## Under the hood

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/flow-light.svg">
  <img src="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/flow-dark.svg" alt="From push to one comment: pull request, two copies of the code, proof-pr checks, then proof, screenshots and an optional AI note" width="100%">
</picture>

<br>

- **Two copies of your code:** the old code and the pull request side by side in a temporary folder. The pull request's own test files are copied into the old code, so the new test runs against the old code. That is what makes it proof.
- **Only the tests that matter:** `"test": "auto"` runs just the tests linked to the change, so even a 52-file pull request is checked in about a minute.
- **Every affected page, found by itself:** pages the change edits, and every page that loads a changed CSS or JavaScript file. With many pages, the comment lists all of them in a table and shows pictures of the 10 biggest changes.
- **Apps with their own server too:** a Vite, Next.js, Astro, Nuxt, Remix or Create React App project is started with its `npm run dev` in each copy of the code, which installs its own packages first (tested on new Vite and Next.js 16 apps). For Next.js, the pages the change draws are found from the changed files (`app/blog/page.tsx` is `/blog`). The home page is photographed too when shared styles or components change.
- **Laravel pages too:** each copy is started with `php artisan serve`, after its styles are built (`npm run build`) and its database is made (`php artisan migrate`). The pages come from `routes/web.php`: a changed view or controller gives the pages that use it, a new route its new page, and a changed layout or stylesheet the home page.
- **API answers, before and after:** with `"api": ["/api/price"]`, the old and the new app are started, each question is asked twice (GET only), and the answers are compared part by part. Parts that differ between the two asks, like times, IDs and tokens, are left out by themselves.
- **Download size, before and after:** with `"size": "auto"`, both copies are built and what a browser downloads is compared, gzipped, file by file. Build hashes in file names are ignored, so `app.3f9a.js` and `app.81c2.js` count as one file.
- **Fair pictures:** animations are turned off, the new page is photographed twice to ignore parts that change on every load (like live timings), and content that only moved down is not boxed.
- **Rules beat opinions:** when the rules find something hard to undo, the note says so, whatever the AI wrote.
- **Tests that only look like proof:** the rules read the tests the pull request adds or changes, and list any that are turned off (`skip`, `xfail`, `#[ignore]`), left on `only`, compare a value with itself, check nothing at all, or lost checks they had before. JavaScript, TypeScript, Python, Go, PHP and Rust, plus turned-off tests in Ruby, Java, Kotlin and C#. They show in the risk part of the comment.
- **What else can break:** when the change edits or removes a function, the rules look for the other files that call it, and say whether any test uses it. A function that was removed but is still called comes first. JavaScript, TypeScript, Python, Go and PHP.
- **On the line itself:** on GitHub, a finding about one line (a test left on `only`, a check that always passes, code that deletes data, a function other files use) also goes on that line under **Files changed**. Each one is posted once, not again on every push. `"lineNotes": false` turns it off.
- **A test when there is none:** with an AI key, a pull request that changes code but has no test gets one. Your AI model writes it from the change, proof-pr checks it is a real test (no `skip`, no check that always passes), and runs it on the old and the new code. Later pushes run the same test again without asking the AI. `"aiTest": false` turns it off.

<details>
<summary><b>Safety: logins, keys, forks and secrets</b></summary>

- **Your tests never see the login to your code platform or an AI key.** Both are removed before any of your code runs.
- **The AI never runs the pull request's code** and never gets the login to your code platform. It only reads results the checks already made. A test written by AI runs in a later step that has no AI key, the same way the pull request's own tests run.
- **The test user's password stays hidden.** It comes from a secret. Your app can read it (so its seed data can make the test user), and proof-pr replaces it with `[hidden]` in anything it shows.
- **A key only goes to its own service.** proof-pr never tries it anywhere else.
- **Forks get nothing.** Pull requests from forks never get an AI note, and on GitHub, Gitea and Forgejo a `/proof-pr` comment on a fork's pull request is refused.
- **API questions stay local.** Only GET questions, only to your app started on the computer that runs the check, never to a real server. The answers are shown in the comment, so ask only for answers that are fine to show.
- **Nothing private is posted.** Secrets stop the post, test output is cleaned of keys and local folder paths, and on your computer you see every picture before it goes public.
- **Merges are never blocked.** The checks are set up as optional. If the AI fails, the comment says why.

</details>

---

## With AI or without

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/ai-modes-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/ai-modes-light.svg">
  <img src="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/ai-modes-dark.svg" alt="Three ways to write the note: no AI, Claude Code, or your own AI key" width="100%">
</picture>

<br>

- **No AI:** add no key. Every pull request still gets the comment with Proof, Screenshots and Risk. On your computer: `proof-pr prove`, `proof-pr shots`, then `proof-pr post --yes`.
- **Claude Code:** type `/proof-pr`. Claude writes the note from the facts, and you see it before anything is posted.
- **Your own AI key:** put any key in `PROOF_PR_AI_KEY` and run `proof-pr note`. In the pipeline, the note is written by itself once per pull request.

<details>
<summary><b>Which keys work, and which model is used</b></summary>

proof-pr knows most services from the key's first letters, so nothing else is needed:

| Service | Keys start with | Model used if you set none |
| :--- | :--- | :--- |
| Claude (Anthropic) | `sk-ant-` | `claude-opus-5-5` |
| OpenAI | `sk-proj-`, `sk-svcacct-` | `gpt-5.5` |
| Google Gemini | `AQ.` or `AIza` | `models/gemini-3.8-flash` |
| OpenRouter | `sk-or-` | `openrouter/auto` |
| Groq | `gsk_` | `openai/gpt-oss-120b` |
| Otari (US / EU) | `otk_` / `otk_v1_eu_` | `alibaba/qwen3.8-flash` |
| xAI, Perplexity, Cerebras, NVIDIA, Fireworks, Hugging Face, Together | `xai-`, `pplx-`, `csk-`, `nvapi-`, `fw_`, `hf_`, `tgp_` | picked from the service's own list |

Nobody needs to know model names:

| You want | In `.proof-pr.json` | What proof-pr does |
| :--- | :--- | :--- |
| Fast and low-cost (default) | nothing | Uses the model in the table above |
| The best quality | `"ai": { "quality": "best" }` | Picks the strongest model your key can use |
| Your own model | `"ai": { "model": "<name>" }` | Uses exactly that model, and never replaces it |

`proof-pr models` lists the models your key can use, with the fast and the best pick marked.

</details>

<details>
<summary><b>When the pipeline writes the note</b></summary>

| `"ai": { "auto": ... }` | What happens |
| :--- | :--- |
| `"once"` (default) | One note per pull request, by itself, when it is ready for review. Never on drafts. |
| `"every-push"` | A new note on every push that changes the code. |
| `"off"` | Only when a team member asks. |

To ask for a new note: comment `/proof-pr` on GitHub, Gitea or Forgejo (with the GitHub Action, click **Re-run all jobs** on its check instead), click **Run** on the `proof-pr-note` job on GitLab, click **Queue** on the `proof-pr-note` check on Azure DevOps, or run the `custom: proof-pr-note` pipeline on Bitbucket.

</details>

<details>
<summary><b>Other services: Mistral, DeepSeek, Cohere, Azure OpenAI, a company gateway, a local model</b></summary>

Keys with no stamp: save them under the service's usual name (`MISTRAL_API_KEY`, `DEEPSEEK_API_KEY`, `COHERE_API_KEY`), or name the service in `.proof-pr.json`: `"ai": { "service": "mistral" }`.

| AI | `.proof-pr.json` |
| :--- | :--- |
| Any OpenAI-style service or company gateway | `"ai": { "url": "<its address>", "model": "<model>" }` |
| Azure OpenAI | `"ai": { "url": "https://<resource>.openai.azure.com/openai/deployments/<deployment>?api-version=2024-10-21", "model": "<deployment>", "keyHeader": "api-key" }` |
| Ollama or LM Studio on your computer | `"ai": { "service": "ollama" }` or `"ai": { "service": "lmstudio" }` (no key needed) |

</details>

---

## For your team

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/platforms-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/platforms-light.svg">
  <img src="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/platforms-dark.svg" alt="One setup command for GitHub, GitLab, Azure DevOps, Gitea, Forgejo and Bitbucket" width="100%">
</picture>

<br>

1. In your project, run **`proof-pr setup-ci`**. It finds out whether the project is on GitHub, GitLab, Azure DevOps, Gitea, Forgejo or Bitbucket and writes the files. On your own Gitea or Forgejo server, add `--platform gitea`.
2. Look at the files, commit them, and push.
3. Do the one-time step for your platform below. Add an AI key only if you want the AI note.

From then on, every pull request gets one comment by itself, updated on every push. On GitHub, [the GitHub Action](#the-github-action) is the shortest way.

`setup-ci` reads your project for the details. Packages are installed with the tool your lock file belongs to: npm, pnpm, Yarn or Bun. PHP projects get PHP and Composer, and `php artisan test` (Laravel), Pest or PHPUnit as the test command. Laravel apps get screenshots too.

### Step by step: GitHub

Follow [Quick start: GitHub](#quick-start-github) above. Good to know:

- The `/proof-pr` comment works once `.github/workflows/proof-pr.yml` is on your `main` branch.
- If no comment appears, open the **Actions** tab for the `proof-pr` run, and check **Settings → Actions → General → Workflow permissions** (set to **Read and write permissions**).

---

### Step by step: GitLab

Every push to a merge request gets checked, with an AI note. About 5 minutes. The commands are the same in PowerShell, Terminal and Git Bash.

<details>
<summary><b>Show the 7 GitLab steps</b></summary>
<br>

**1 · Add `/proof-pr` to Claude Code** (optional)
```sh
npx @montbaga/proof-pr install
```
Close and reopen Claude Code.

**2 · Open your project, on `main`**
```sh
cd path/to/your/project
git checkout main
git pull
```

**3 · Set up proof-pr**
```sh
npx @montbaga/proof-pr setup-ci
```
It writes `.proof-pr.json`, `.claude/skills/proof-pr`, and `.gitlab/proof-pr.gitlab-ci.yml`. If your project has no `.gitlab-ci.yml` yet, it creates one too. If you already have `.gitlab-ci.yml`, add the two `include:` lines that `setup-ci` prints at the top of your file (and if your pipeline has custom stages without `test`, change `stage: test` in `.gitlab/proof-pr.gitlab-ci.yml` to match one of yours).

**4 · Commit and push**
```sh
git add .gitlab-ci.yml .gitlab/proof-pr.gitlab-ci.yml .proof-pr.json
git add -f .claude/skills/proof-pr
git commit -m "Add proof-pr"
git push
```

**5 · Add a GitLab token so the pipeline can post comments**

GitLab's built-in job token cannot write merge request comments, so create one token with the `api` scope:
- **Project access token** (paid or trial plans): **Settings → Access tokens → Add new token**. Role: **Developer** or **Maintainer**. Scope: check **`api`**. Click **Create project access token** and copy it.
- **Or a personal access token** (works on every plan, including GitLab Free): click your **avatar → Edit profile → Access tokens → Add new token**. Scope: check **`api`**. Click **Create personal access token** and copy it.

Save it in your project under **Settings → CI/CD → Variables → Add variable**:
- Visibility: **Masked**
- Flags: **uncheck Protect variable** (merge request branches are not protected, so a protected variable is hidden from them)
- Key: `PROOF_PR_GITLAB_TOKEN`
- Value: paste the token, then click **Add variable**.

**6 · Add your AI key** (skip it for no AI)

In **Settings → CI/CD → Variables → Add variable**:
- Visibility: **Masked**
- Flags: **uncheck Protect variable** (and uncheck **Expand variable reference** if your key has `$` in it)
- Key: `PROOF_PR_AI_KEY`
- Value: your key from any AI service, then click **Add variable**.

**7 · Open a merge request**

Push a branch and open a merge request into `main`. In 2 to 5 minutes one comment appears: the AI note on top, Proof, Screenshots and Risk below. Every new push updates that same comment. For a new AI note later, open the merge request's **Pipelines** tab and click **Run** next to `proof-pr-note`.

> Merge requests opened before step 4 do not have proof-pr on their branch yet: rebase or merge `main` into that branch first.

</details>

---

### Step by step: Azure DevOps

Every push to a pull request gets checked, with an AI note. About 5 to 8 minutes the first time. The commands are the same in PowerShell, Terminal and Git Bash.

<details>
<summary><b>Show the 9 Azure DevOps steps</b></summary>
<br>

**1 · Add `/proof-pr` to Claude Code** (optional)
```sh
npx @montbaga/proof-pr install
```
Close and reopen Claude Code.

**2 · Open your project, on `main`**
```sh
cd path/to/your/project
git checkout main
git pull
```

**3 · Set up proof-pr**
```sh
npx @montbaga/proof-pr setup-ci
```
It writes `.proof-pr.json`, `.claude/skills/proof-pr`, `.azure-pipelines/proof-pr.yml` (automatic checks and AI note), and `.azure-pipelines/proof-pr-note.yml` (a new AI note on request).

If you prefer keeping your AI key in a shared Azure variable group instead of on each pipeline, run this instead:
```sh
npx @montbaga/proof-pr setup-ci --variable-group proof-pr
```

**4 · Commit and push**
```sh
git add .azure-pipelines/proof-pr.yml .azure-pipelines/proof-pr-note.yml .proof-pr.json
git add -f .claude/skills/proof-pr
git commit -m "Add proof-pr"
git push
```

**5 · Create the two pipelines in Azure DevOps**

1. Open **Pipelines → New pipeline → Azure Repos Git**, pick your repository, and choose **Existing Azure Pipelines YAML file**.
2. Pick `/.azure-pipelines/proof-pr.yml` and click **Continue**. Click the arrow next to **Run** and choose **Save**. If Azure gave it another name, click **More actions (⋮) → Rename/move** and name it `proof-pr`.
3. Click **New pipeline** again, pick `/.azure-pipelines/proof-pr-note.yml`, click **Save**, and name it `proof-pr-note`.

**6 · Allow the pipeline to comment on pull requests**

1. Click **Project settings** (bottom left) **→ Repositories**, pick your repository, and open **Security**.
2. Under **Users**, click **`<Your Project> Build Service (<Your Organization>)`**.
3. Set **Contribute to pull requests** to **Allow**.

**7 · Add your AI key** (skip it for no AI)

- **On each pipeline** (default): open **Pipelines → `proof-pr` → Edit → Variables → New variable**. Name: `PROOF_PR_AI_KEY`. Value: your key from any AI service. Check **Keep this value secret**, click **OK** and **Save**. Do the same on `proof-pr-note`.
- **Or in a variable group** (if you used `--variable-group proof-pr` in step 3): open **Pipelines → Library → + Variable group**, name it `proof-pr`, add `PROOF_PR_AI_KEY`, click the **lock icon** to make it secret, and click **Save**. Then click **Pipeline permissions** in that group and add `proof-pr` and `proof-pr-note`.

**8 · Turn on pull request checks on `main`**

Azure Repos starts pull request pipelines through branch policies:
1. Open **Project settings → Repositories**, pick your repository, open **Policies**, and under **Branch Policies** click `main`.
2. Next to **Build Validation**, click **+**:
   - Build pipeline: `proof-pr`
   - Trigger: **Automatic**
   - Policy requirement: **Optional** (so it never blocks merging)
   - Display name: `proof-pr`
   - Click **Save**.
3. Click **+** next to **Build Validation** once more:
   - Build pipeline: `proof-pr-note`
   - Trigger: **Manual**
   - Policy requirement: **Optional**
   - Display name: `proof-pr-note`
   - Click **Save**.

**9 · Open a pull request**

Push a branch and open a pull request into `main`. In 2 to 5 minutes one closed comment thread appears (closed so it never blocks completing the pull request): the AI note on top, Proof, Screenshots and Risk below. Every new push updates that same comment. For a new AI note later, click **Queue** next to `proof-pr-note` on the pull request.

> Pull requests opened before step 4 do not have proof-pr on their branch yet: merge or rebase `main` into that branch first.

</details>

---

### Step by step: Gitea and Forgejo

Every push to a pull request gets checked, with an AI note. Works on your own Gitea or Forgejo server and on Codeberg. About 5 minutes. The commands are the same in PowerShell, Terminal and Git Bash.

> New in 1.1.0, and tested on real Gitea 1.27 and Forgejo 17 servers with their own Actions runners (not yet on Codeberg). If something does not work on your server, please [open an issue](https://github.com/montbaga/proof-pr/issues/new).

<details>
<summary><b>Show the 7 Gitea and Forgejo steps</b></summary>
<br>

**1 · Add `/proof-pr` to Claude Code** (optional)
```sh
npx @montbaga/proof-pr install
```
Close and reopen Claude Code.

**2 · Open your project, on `main`**
```sh
cd path/to/your/project
git checkout main
git pull
```

**3 · Set up proof-pr**
```sh
npx @montbaga/proof-pr setup-ci --platform gitea
```
It writes `.proof-pr.json`, `.claude/skills/proof-pr`, and `.gitea/workflows/proof-pr.yml`. Forgejo reads that folder too. If your repository already has a `.forgejo/workflows` folder, move the file there: Forgejo reads only the first workflow folder it finds. Screenshots are automatic, as on GitHub.

**4 · Commit and push**
```sh
git add .gitea/workflows/proof-pr.yml .proof-pr.json
git add -f .claude/skills/proof-pr
git commit -m "Add proof-pr"
git push
```

**5 · Check Actions and the runner**

- Actions is on for new repositories. If your repository has no **Actions** tab, turn it on: Gitea: **Settings → Actions → General → Enable Repository Actions** (older Gitea: **Settings → Advanced Settings → Actions**). Forgejo: **Settings → Units → Overview → Actions**.
- The jobs ask for a runner with the label `ubuntu-latest` and run in the `node:22-bookworm` container, so the runner needs Docker. If your runners use another label, change `runs-on` in the workflow file.
- Posting uses the run's own token, so there is no token to add.

**6 · Add your AI key** (skip it for no AI)

In the repository: **Settings → Actions → Secrets → Add secret** (or open `<your repository's address>/settings/actions/secrets`). Name: `PROOF_PR_AI_KEY`. Value: your key from any AI service. Click **Add secret**.

**7 · Open a pull request**

Push a branch and open a pull request into `main`. In 2 to 5 minutes one comment appears: the AI note on top, Proof, Screenshots and Risk below. Every new push updates that same comment. Comment `/proof-pr` for a new AI note (this works once the workflow is on your default branch, for anyone who can write to the repository).

> The pictures are attached to proof-pr's comment, so Gitea and Forgejo also list them as files under it.

> Pull requests opened before step 4 do not have proof-pr on their branch yet: merge or rebase `main` into that branch first.

</details>

---

### Step by step: Bitbucket

Every push to a pull request gets checked, with an AI note. For Bitbucket Cloud (bitbucket.org) with Bitbucket Pipelines. About 5 minutes. The commands are the same in PowerShell, Terminal and Git Bash.

> New in 1.1.0, and tested on a real Bitbucket Cloud repository with Bitbucket Pipelines. If something does not work for you, please [open an issue](https://github.com/montbaga/proof-pr/issues/new). Bitbucket Data Center (your own server) is not supported yet.

<details>
<summary><b>Show the 8 Bitbucket steps</b></summary>
<br>

**1 · Add `/proof-pr` to Claude Code** (optional)
```sh
npx @montbaga/proof-pr install
```
Close and reopen Claude Code.

**2 · Open your project, on `main`**
```sh
cd path/to/your/project
git checkout main
git pull
```

**3 · Set up proof-pr**
```sh
npx @montbaga/proof-pr setup-ci
```
It writes `.proof-pr.json`, `.claude/skills/proof-pr`, and `bitbucket-pipelines.yml`. If you already have a `bitbucket-pipelines.yml`, it is not changed: proof-pr writes `bitbucket-pipelines.proof-pr.yml` instead. Copy its `pull-requests` and `custom` parts into your file, then delete it. Screenshots are automatic, as on GitHub.

**4 · Commit and push**
```sh
git add bitbucket-pipelines.yml .proof-pr.json
git add -f .claude/skills/proof-pr
git commit -m "Add proof-pr"
git push
```

**5 · Turn on Pipelines**

**Repository settings → Pipelines → Settings → Enable Pipelines**.

**6 · Add a Bitbucket token so the pipeline can post comments**

Bitbucket Pipelines has no built-in token for comments, so create one:
1. **Repository settings → Security → Access tokens → Create repository access token**.
2. Scopes: **Pull requests: Write**, plus **Repositories: Write** for screenshots (they are saved on a `proof-pr-assets` branch).
3. Copy the token. In **Repository settings → Pipelines → Repository variables**, add the name `PROOF_PR_BITBUCKET_TOKEN`, paste the token as the value, check **Secured**, and click **Add**.

**7 · Add your AI key** (skip it for no AI)

In **Repository settings → Pipelines → Repository variables**, add `PROOF_PR_AI_KEY` with your key from any AI service, and check **Secured**.

**8 · Open a pull request**

Push a branch and open a pull request into `main`. In 2 to 5 minutes one comment appears: the AI note on top, Proof, Screenshots and Risk below. Every new push updates that same comment. For a new AI note later: **Pipelines → Run pipeline**, pick the pull request's branch and `custom: proof-pr-note`, enter the pull request's number as `PR_ID`, and click **Run**.

> Pull requests opened before step 4 do not have proof-pr on their branch yet: merge `main` into that branch first.

> Each run uses Bitbucket build minutes: about 1 to 2 minutes for the checks, and a few more when the AI writes a note. The Free plan has 50 minutes a month.

</details>

---

## Reference & troubleshooting

### Pages behind a login

When a page shows a login form instead of the page itself, the Screenshots part says so (🔒). To photograph the real page, give proof-pr a test user. This works for apps proof-pr starts with their own server (Vite, Next.js, Laravel and the like).

**1 · Make a test user** that exists in the app proof-pr starts, for example in your seed data. For Laravel, proof-pr runs `php artisan migrate --seed` when `"login"` is set. Never use a real person's account: on a public repository the screenshots are public.

**2 · Add its password as a secret** named `PROOF_PR_LOGIN_PASSWORD` (on GitHub: **Settings → Secrets and variables → Actions**). Pipelines made by `setup-ci` pass it on by themselves. With the GitHub Action, add it under `with:`:
```yaml
      - uses: montbaga/proof-pr@v1
        with:
          ai-key: ${{ secrets.PROOF_PR_AI_KEY }}
          login-password: ${{ secrets.PROOF_PR_LOGIN_PASSWORD }}
```

**3 · Add `"login"` to `.proof-pr.json`**
```json
{
  "shots": "auto",
  "login": { "page": "/login", "user": "test@example.com" }
}
```

proof-pr opens the login page in each copy of the app, fills in the user and the password, sends the form, and takes the screenshots in that logged-in browser. The old and the new code each get their own browser session. If the login fails, the Screenshots part says so, and the password never shows.

A form with other fields: `"login": { "page": "/signin", "fill": { "#email": "test@example.com", "#pass": "$PROOF_PR_LOGIN_PASSWORD" }, "click": "#sign-in" }`. A value written as `$NAME` is read from that secret.

<details>
<summary><b>All commands</b></summary>

| Command | What it does |
| :--- | :--- |
| `proof-pr install` / `uninstall` | Adds or removes `/proof-pr` in Claude Code |
| `proof-pr info` | The facts: changed files, suggested tests, pages that changed, risk, warnings |
| `proof-pr prove --test auto` | Runs the linked tests on the old and the new code, and prints the Proof block |
| `proof-pr shots --page <page>` | Before and after screenshots, with the change boxed in red |
| `proof-pr api --ask /api/health` | Asks the old and the new app the same questions (GET only) and shows what changed |
| `proof-pr size` | Builds the old and the new code and compares what a browser downloads |
| `proof-pr ai-test` | For a change with no test: your AI model writes one, and proof-pr runs it on the old and the new code |
| `proof-pr note` | Writes the whole note with your AI model |
| `proof-pr models` | Lists the models your key can use |
| `proof-pr check [note.md]` | Checks a note: real names, no secrets, blocks not edited |
| `proof-pr post` | Preview only. `--open` shows it in your browser, `--yes` posts it |
| `proof-pr setup-ci` | Sets up the project for your team. Writes files only |
| `proof-pr mcp` | Runs proof-pr as an MCP server for AI coding tools. `--folder` names the project |
| `proof-pr refresh`, `proof-pr gate` | Used by the pipeline |

Useful options: `--base <branch>`, `--link node_modules`, `--setup "npm ci"`, `prove --bring <file>`, `shots --selector "#card"`, `shots --serve "npm run dev" --port 5173`, `shots --phone`, `api --serve "npm start" --port 3000`, `api --ignore updatedAt`, `size --out dist`. Run `proof-pr --help` for the full list.

</details>

<details>
<summary><b>Settings (<code>.proof-pr.json</code>)</b></summary>

Everything is optional. `setup-ci` writes a good start.

```json
{
  "test": "auto",
  "link": ["node_modules"],
  "shots": "auto",
  "api": ["/api/health"],
  "size": "auto",
  "ai": { "quality": "best", "auto": "once" }
}
```

| Key | Example | Meaning |
| :--- | :--- | :--- |
| `test` | `"auto"`, `"npm test"` | The proof. `"auto"` runs only the tests linked to the change. |
| `setup` | `"npm ci"` | Runs in both copies of the code before the tests. For PHP projects `setup-ci` sets `composer install` (plus a `.env` and app key for Laravel). |
| `link` | `["node_modules"]` | Folders reused in both copies, instead of installing twice. Not for PHP's `vendor`: each copy needs its own. |
| `shots` | `"auto"` | `"auto"` (set by `setup-ci` when the project has web pages or runs on its own server, like Vite, Next.js or Laravel): each pull request photographs the pages it can make look different, up to 100, phone size too for up to 10. `false`: no screenshots. Or a list of pages, like `[{ "page": "index.html", "root": "site", "phone": true }]`, with `serve` and `port` for apps with their own server. |
| `api` | `["/api/health", "/api/price?id=1"]` | Questions for the API answers part, GET only. For an app proof-pr cannot start by itself, or parts to leave out: `{ "ask": [...], "serve": "npm start", "port": 3000, "ignore": ["updatedAt"] }`. |
| `size` | `"auto"` | Compares the download size. `"auto"` finds the build command and output folder (Vite, Next.js, Nuxt, Astro, Remix, Create React App, Parcel, Laravel). Or `{ "build": "npm run build", "out": "dist" }`. |
| `ai` | `{ "quality": "best" }` | `service`, `model`, `url`, `quality` (`fast` or `best`), `auto` (`once`, `every-push`, `off`). |
| `aiTest` | `false` | Turns off the test written by AI for pull requests with no test of their own. On by default when there is an AI key. |
| `login` | `{ "page": "/login", "user": "test@example.com" }` | A test user for pages behind a login ([how](#pages-behind-a-login)). |
| `lineNotes` | `false` | Turns off risk findings on their lines (GitHub). On by default. |
| `oneWay` | `[{ "path": "billing/**", "why": "moves real money" }]` | Your own hard-to-undo rules, on top of the built-in ones. |
| `wide` | `[{ "path": "shared/**", "why": "used by every app" }]` | Files whose changes reach many places. |
| `ignore` | `["docs/**"]` | Files the risk rules skip. |
| `timeout` | `600` | Seconds before a test or setup command is stopped. |

The built-in rules cover database migrations, SQL, CI workflow files, cloud setup files, version bumps, deleted files, package and lock files, code that deletes data, force-pushes, publishes or sends email, and tests that prove less than they seem.

</details>

<details>
<summary><b>Logins on your computer, and where pictures are stored</b></summary>

- **GitHub:** `GH_TOKEN`, `GITHUB_TOKEN`, the `gh` tool, then the login git saved when you last pushed. Pictures go on a separate `proof-pr-assets` branch, never your pull request's branch.
- **GitLab:** `PROOF_PR_GITLAB_TOKEN`, `GITLAB_TOKEN`, the `glab` tool, then git's saved login (`PROOF_PR_GITLAB_URL` for your own server). Pictures are uploaded to the project.
- **Azure DevOps:** `PROOF_PR_AZURE_TOKEN` (a personal access token with Code: Read & write), `AZURE_DEVOPS_EXT_PAT`, then git's saved login. Pictures are attached to the pull request.
- **Gitea and Forgejo:** `PROOF_PR_GITEA_TOKEN` (an access token with the scopes `write:issue` and `read:repository`), `GITEA_TOKEN`, `FORGEJO_TOKEN`, then git's saved login. Codeberg is found by itself; on your own server set `PROOF_PR_PLATFORM=gitea` (and `PROOF_PR_GITEA_URL` if the server's address is not the one in your remote). Pictures are attached to proof-pr's own comment, so nothing is written to your repository.
- **Bitbucket:** `PROOF_PR_BITBUCKET_TOKEN` (an access token with Pull requests: Write, plus Repositories: Write for screenshots; for a personal API token, also set `PROOF_PR_BITBUCKET_EMAIL` to your Atlassian email). Pictures go on a separate `proof-pr-assets` branch.

The token stays in memory and goes only to that platform. If the project is public, the pictures are public too.

</details>

<details>
<summary><b>Troubleshooting</b></summary>

- **"The AI could not write a note this time".** The reason is in the same sentence. "No quota or credit left" means the AI key ran out: add credit, wait for the quota to reset, or use another key.
- **`/proof-pr` on GitHub, Gitea or Forgejo does nothing.** The workflow file must be on your main branch first, and the person who comments must be able to write to the repository.
- **GitLab cannot post the comment.** Check that `PROOF_PR_GITLAB_TOKEN` exists, has the `api` scope, and is not protected.
- **Azure DevOps runs, but no comment appears.** Give the project's Build Service the permission **Contribute to pull requests**.
- **Gitea or Forgejo: the jobs never start.** Check that Actions is on for the repository, and that a runner with the `ubuntu-latest` label can run Docker containers.
- **Gitea: the jobs run, but no comment appears.** In **Settings → Actions → General**, the **Maximum Token Permissions** must allow **Write** for Issues and Pull Requests.
- **Gitea or Forgejo: "Screenshots could not be uploaded".** The pictures are attachments, so the server must allow them: in `app.ini`, `[attachment]` must have `ENABLED = true` and `ALLOWED_TYPES` must include `.png` (both are the default). With "413", a proxy in front of the server limits the upload size: raise it, for example `client_max_body_size` in nginx.
- **Bitbucket cannot post the comment.** Check that `PROOF_PR_BITBUCKET_TOKEN` is a secured repository variable, and that the token has **Pull requests: Write** (and **Repositories: Write** for screenshots).
- **GitLab, Gitea, Forgejo or Bitbucket: the tests fail with "python: not found" (or another missing tool).** The jobs run in the `node:22-bookworm` image (`node:22-trixie` with PHP added, for PHP projects), which has Node but not Python, Java or Go. Change `image:` (GitLab, Bitbucket) or `container:` (Gitea, Forgejo) to a Debian or Ubuntu image that has your language and Node 18 or newer.
- **GitHub Action: "proof-pr needs the whole history".** Your own `actions/checkout` step needs `fetch-depth: 0`. Or leave it out, and proof-pr checks out the code itself.
- **API answers: "proof-pr does not know how to start this app".** Add the command that starts it and its port: `"api": { "ask": ["/api/health"], "serve": "npm start", "port": 3000 }`.
- **Yarn Plug'n'Play.** Not supported yet. Add `nodeLinker: node-modules` to `.yarnrc.yml`.
- **No test is linked to the change.** Set `"test"` in `.proof-pr.json` to your test command, for example `"npm test"`.
- **No screenshots.** The comment's Screenshots part says why, for example that no page changed. No Screenshots part at all? Set `"shots": "auto"` in `.proof-pr.json` and run `proof-pr setup-ci` again.
- **An app with its own server is not photographed right.** proof-pr runs `npm run dev` (or `npm run start`) on the tool's usual port: 5173 for Vite, 4321 for Astro, 3000 for the others. If your app needs another command, port or page, set it yourself: `"shots": [{ "serve": "npm run dev -- --port 8080", "port": 8080, "page": "/shop" }]`.
- **Laravel: "Could not take screenshots" with a database error.** Each copy makes its database from `.env.example`. With MySQL or PostgreSQL there, the pipeline has no database server to reach. Use SQLite in `.env.example` (Laravel's default), or set `"shots"` yourself with your own `setup`.
- **A test is listed under "Tests that may prove less than they seem", but it is fine.** The rules only read the test file, so they can miss a check done by a helper from another file. Say why in the pull request. To skip a folder of tests for good, add it to `"ignore"`.
- **An AI coding tool says the proof-pr tool took too long.** A proof runs your tests twice. Give the tool more time, like `tool_timeout_sec = 900` for Codex ([AI coding tools](#in-your-ai-coding-tool-mcp)).
- **Run proof-pr's own tests:** `npm test`. Screenshot tests are skipped without Chrome or Edge.

</details>

---

## Cite this work

If proof-pr helps your research, please cite the paper:

> Bagati, M. (2026). *Proof, Not Claims: Differential Test Evidence and Rule-Based Risk Signals for Pull Requests Written by Humans and AI Agents.* Preprint. https://doi.org/10.13140/RG.2.2.25353.48484

GitHub's **Cite this repository** button (on the right of the repository page) gives the same reference in APA and BibTeX.

---

## Let's talk

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/contact-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/contact-light.svg">
  <img src="https://raw.githubusercontent.com/montbaga/proof-pr/main/docs/images/contact-dark.svg" alt="Direct line to Monty Bagati: setup help, custom risk rules, feedback" width="100%">
</picture>

<br><br>

<a href="mailto:bagati.monty@gmail.com?subject=proof-pr%3A%20Hello%20Monty"><img alt="Email Monty Bagati" src="https://img.shields.io/badge/Email-bagati.monty%40gmail.com-ff7b3b?style=for-the-badge&logo=gmail&logoColor=ff7b3b&labelColor=0f181c"></a>
&nbsp;
<a href="https://www.linkedin.com/in/monty-bagati-90454626/"><img alt="Connect on LinkedIn" src="https://img.shields.io/badge/LinkedIn-Monty_Bagati-ece6da?style=for-the-badge&logo=linkedin&logoColor=ece6da&labelColor=0f181c"></a>
&nbsp;
<a href="https://github.com/montbaga"><img alt="GitHub Profile" src="https://img.shields.io/badge/GitHub-%40montbaga-3dd98f?style=for-the-badge&logo=github&logoColor=3dd98f&labelColor=0f181c"></a>
&nbsp;
<a href="https://github.com/montbaga/proof-pr/issues/new"><img alt="Open an Issue or Request" src="https://img.shields.io/badge/Feedback-Report_or_Suggest-ffc857?style=for-the-badge&logo=github&logoColor=ffc857&labelColor=0f181c"></a>

<br><br>

**proof-pr `v1.5.0`** · Built by [**Monty Bagati**](https://www.linkedin.com/in/monty-bagati-90454626/)  
<sub>Apache License 2.0 · Copyright 2026 Monty Bagati</sub>

</div>
