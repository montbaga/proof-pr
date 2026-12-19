import { join } from 'node:path';
import { git, commonDir } from './git.mjs';
import { parseRemote, getToken, makeApi, whoAmI, listComments, uploadImages, MARKER } from './github.mjs';
import { parseGitLabRemote, getGitLabToken, makeGitLabApi, gitlabClient } from './gitlab.mjs';
import { parseAzureRemote, getAzureToken, makeAzureApi, azureClient } from './azure.mjs';
import { inGiteaActions, parseGiteaRemote, getGiteaToken, makeGiteaApi, giteaClient } from './gitea.mjs';
import { parseBitbucketRemote, getBitbucketAuth, makeBitbucketApi, bitbucketClient } from './bitbucket.mjs';
import { postedKeys } from './line-notes.mjs';

// Which platform the project lives on (GitHub, GitLab, Azure DevOps, Gitea or Forgejo, Bitbucket Cloud), and one
// client shape for all of them.
export const PLATFORMS = 'GitHub, GitLab, Azure DevOps, Gitea, Forgejo or Bitbucket';

function githubClient(api, { owner, repo }) {
  const r = `/repos/${owner}/${repo}`;
  const shape = (pr) => (pr ? { number: pr.number, headSha: pr.head?.sha, url: pr.html_url, draft: Boolean(pr.draft) } : null);
  return {
    kind: 'github',
    label: 'PR',
    sign: '#',
    me: () => whoAmI(api),
    async findChange({ number, branch }) {
      if (number) return shape(await api('GET', `${r}/pulls/${Number(number)}`));
      return shape((await api('GET', `${r}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`))[0]);
    },
    async comments(number) {
      return (await listComments(api, { owner, repo, pr: number })).map((c) => ({ id: c.id, author: c.user?.login, body: c.body }));
    },
    async createComment(number, body) {
      return { url: (await api('POST', `${r}/issues/${number}/comments`, { body })).html_url };
    },
    async updateComment(_number, id, body) {
      return { url: (await api('PATCH', `${r}/issues/comments/${id}`, { body })).html_url };
    },    uploadPictures: (files) => uploadImages(api, { owner, repo, files }),
    async reply(number, body) {
      await api('POST', `${r}/issues/${number}/comments`, { body });
    },
    /** Notes on lines of the change, sent as one review. Notes posted before (found by their key) are not sent again. */
    async lineNotes(number, { commit, notes }) {
      const bodies = [];
      for (let page = 1; ; page++) {
        const list = await api('GET', `${r}/pulls/${number}/comments?per_page=100&page=${page}`);
        bodies.push(...list.map((c) => c.body));
        if (list.length < 100) break;
      }
      const have = postedKeys(bodies);
      const fresh = notes.filter((n) => !have.has(n.key));
      if (!fresh.length) return { posted: 0 };
      await api('POST', `${r}/pulls/${number}/reviews`, {
        commit_id: commit,
        event: 'COMMENT',
        body: `proof-pr marked ${fresh.length === 1 ? 'a line' : `${fresh.length} lines`} worth a second look (found by rules, not by AI). The full list is under Risk in the proof-pr comment.`,
        comments: fresh.map((n) => ({ path: n.path, line: n.line, side: 'RIGHT', body: n.body })),
      });
      return { posted: fresh.length };
    },
  };
}

/** Where the project lives, from the CI environment or the "origin" remote. No login needed. */
export function detect(root, env = process.env) {
  const remote = git(root, ['remote', 'get-url', 'origin'], { allowFail: true });
  const url = remote.code === 0 ? remote.out.trim() : '';
  const forced = env.PROOF_PR_PLATFORM === 'forgejo' ? 'gitea' : env.PROOF_PR_PLATFORM;
  const giteaCi = inGiteaActions(env);
  // Before GitHub: Gitea and Forgejo Actions say GITHUB_ACTIONS=true too, and their login must never go to GitHub.
  if (forced === 'gitea' || (!forced && giteaCi)) return giteaWhere(url, env, giteaCi);
  if (forced === 'github' || (!forced && (env.GITHUB_ACTIONS === 'true' || env.GITHUB_REPOSITORY || /github\.com[:/]/i.test(url)))) {
    const name = env.GITHUB_REPOSITORY?.includes('/')
      ? { owner: env.GITHUB_REPOSITORY.split('/')[0], repo: env.GITHUB_REPOSITORY.split('/')[1] }
      : parseRemote(url);
    return name ? { kind: 'github', ...name, display: `${name.owner}/${name.repo}`, label: 'PR', sign: '#' } : null;
  }
  if (forced === 'azure' || (!forced && (env.TF_BUILD === 'True' || /dev\.azure\.com|visualstudio\.com/i.test(url)))) {
    const parsed = parseAzureRemote(url);
    const fromPipeline = env.SYSTEM_COLLECTIONURI && env.SYSTEM_TEAMPROJECT && env.BUILD_REPOSITORY_NAME;
    const where = fromPipeline
      ? {
          collection: env.SYSTEM_COLLECTIONURI.replace(/\/?$/, '/'),
          project: env.SYSTEM_TEAMPROJECT,
          repo: env.BUILD_REPOSITORY_NAME,
          host: new URL(env.SYSTEM_COLLECTIONURI).host,
        }
      : parsed;
    if (!where) return null;
    return { kind: 'azure', ...where, display: `${where.project}/${where.repo}`, label: 'pull request', sign: '!' };
  }
  if (forced === 'gitlab' || (!forced && (env.GITLAB_CI === 'true' || /gitlab/i.test(url)))) {
    const parsed = parseGitLabRemote(url);
    const path = env.CI_PROJECT_PATH ?? parsed?.path;
    const host = env.CI_SERVER_HOST ?? parsed?.host;
    if (!path || !host) return null;
    const custom = env.PROOF_PR_GITLAB_URL?.replace(/\/+$/, '');
    return {
      kind: 'gitlab',
      host,
      path,
      project: env.CI_PROJECT_ID ?? encodeURIComponent(path),
      apiBase: env.CI_API_V4_URL ?? (custom ? `${custom}/api/v4` : `https://${host}/api/v4`),
      display: path,
      label: 'merge request',
      sign: '!',
    };
  }
  if (forced === 'bitbucket' || (!forced && (env.BITBUCKET_BUILD_NUMBER || /bitbucket\.org[:/]/i.test(url)))) {
    const name =
      env.BITBUCKET_WORKSPACE && env.BITBUCKET_REPO_SLUG
        ? { workspace: env.BITBUCKET_WORKSPACE, repo: env.BITBUCKET_REPO_SLUG }
        : parseBitbucketRemote(url);
    return name ? { kind: 'bitbucket', ...name, display: `${name.workspace}/${name.repo}`, label: 'pull request', sign: '#' } : null;
  }
  // Gitea and Forgejo run on any address. On your computer they are found by name, or by PROOF_PR_PLATFORM=gitea.
  if (!forced && /gitea|forgejo|codeberg\.org/i.test(url)) return giteaWhere(url, env, false);
  return null;
}

/** Where a Gitea or Forgejo project is. In Gitea or Forgejo Actions, the run says; otherwise the remote does. */
function giteaWhere(url, env, ci) {
  const remote = parseGiteaRemote(url);
  const [owner, repo] = ci && env.GITHUB_REPOSITORY?.includes('/') ? env.GITHUB_REPOSITORY.split('/') : [remote?.owner, remote?.repo];
  const server = (ci && env.GITHUB_SERVER_URL) || env.PROOF_PR_GITEA_URL || remote?.server;
  if (!owner || !repo || !server) return null;
  const base = server.replace(/\/+$/, '');
  return {
    kind: 'gitea',
    owner,
    repo,
    server: base,
    apiBase: (ci && env.GITHUB_API_URL?.replace(/\/+$/, '')) || `${base}/api/v1`,
    display: `${owner}/${repo}`,
    label: 'pull request',
    sign: '#',
  };
}

/** A logged-in client for the project's platform, or a plain reason why not. */
export function connect(root, { env = process.env, api } = {}) {
  const where = detect(root, env);
  if (!where) return { where, client: null, reason: nowhere };
  if (!api) {
    if (where.kind === 'gitea') {
      const login = getGiteaToken(root, where.server, env);
      if (!login) {
        return {
          where,
          client: null,
          reason:
            'No Gitea or Forgejo login found. In Actions, pass the run\'s token as PROOF_PR_GITEA_TOKEN; on your computer set PROOF_PR_GITEA_TOKEN (an access token with the scopes write:issue and read:repository), or push once with git so it saves your login.',
        };
      }
      api = makeGiteaApi(login.token, where.apiBase);
    } else if (where.kind === 'bitbucket') {
      const login = getBitbucketAuth(env);
      if (!login) {
        return {
          where,
          client: null,
          reason: 'No Bitbucket login found. Set PROOF_PR_BITBUCKET_TOKEN: an access token with "Pull requests: Write" (and "Repositories: Write" for screenshots).',
        };
      }
      api = makeBitbucketApi(login.header);
    } else if (where.kind === 'github') {
      const login = getToken(root);
      if (!login) {
        return { where, client: null, reason: 'No GitHub login found. Set GH_TOKEN, sign in with the gh tool, or push once with git so it saves your login.' };
      }
      api = makeApi(login.token);
    } else if (where.kind === 'azure') {
      const segments = [where.host === 'dev.azure.com' ? where.org : null, where.project, '_git', where.repo].filter(Boolean);
      const login = getAzureToken(root, where.host, env, segments.map(encodeURIComponent).join('/'));
      if (!login) {
        return {
          where,
          client: null,
          reason:
            'No Azure DevOps login found. In a pipeline, pass SYSTEM_ACCESSTOKEN; on your computer set PROOF_PR_AZURE_TOKEN (a personal access token with "Code: Read & write"), or push once with git so it saves your login.',
        };
      }
      api = makeAzureApi(login.token, login.scheme);
    } else {
      const login = getGitLabToken(root, where.host, env);
      if (!login) {
        const remote = git(root, ['remote', 'get-url', 'origin'], { allowFail: true });
        const https = /^https?:\/\//i.test(remote.code === 0 ? remote.out.trim() : '');
        return {
          where,
          client: null,
          reason: https
            ? 'No GitLab login found. Set PROOF_PR_GITLAB_TOKEN (a project access token with the "api" scope), sign in with the glab tool, or push once with git so it saves your login.'
            : 'No GitLab login found. Set PROOF_PR_GITLAB_TOKEN (a project access token with the "api" scope), or sign in with the glab tool.',
        };
      }
      api = makeGitLabApi(login.token, where.apiBase);
    }
  }
  const make = { github: githubClient, gitlab: gitlabClient, azure: azureClient, gitea: giteaClient, bitbucket: bitbucketClient }[where.kind];
  return { where, client: make(api, where), api };
}

export const nowhere = `The "origin" remote is not on ${PLATFORMS}, so there is nowhere to post. On your own Gitea or Forgejo server, set PROOF_PR_PLATFORM=gitea.`;

/** This login's newest comment that starts with the marker. Without a login, the newest marked comment. */
const ownMarked = (comments, marker, login) => comments.filter((c) => c.body?.startsWith(marker) && (!login || c.author === login)).at(-1);

/**
 * Where pictures go on sites that keep them on a comment (Gitea, Forgejo): the comment upsert will update, made now
 * with one line if there is none yet. upsert then finds it by the same marker and fills it in.
 */
export async function pictureComment(client, number, { marker = MARKER, me } = {}) {
  const login = me === undefined ? await client.me() : me;
  const existing = ownMarked(await client.comments(number), marker, login);
  if (existing) return existing.id;
  return (await client.createComment(number, `${marker}\n\nproof-pr is adding the checks now.`)).id;
}

/** Keep exactly one comment per marker per author: update it if it exists, otherwise add it. */
export async function upsert(client, number, body, { marker = MARKER, commit, me } = {}) {
  const login = me === undefined ? await client.me() : me;
  const existing = ownMarked(await client.comments(number), marker, login);
  const clean = body
    .replace(/\r\n/g, '\n')
    .replace(new RegExp(`^\\s*${marker}\\s*`), '')
    .replace(/<!-- proof-pr:commit [0-9a-f]+ -->/g, '')
    .trim();
  const full = `${marker}\n\n${clean}\n${commit ? `\n<!-- proof-pr:commit ${commit} -->\n` : ''}`;
  if (existing) return { action: 'updated', url: (await client.updateComment(number, existing.id, full)).url };
  return { action: 'created', url: (await client.createComment(number, full)).url };
}

/** A line that shows as a warning on the pipeline run (Azure Pipelines, GitHub Actions); elsewhere a plain line. */
export function pipelineWarning(message, env = process.env) {
  const text = String(message).replace(/[\r\n]+/g, ' ');
  if (env.TF_BUILD === 'True') return `##vso[task.logissue type=warning]${text.replace(/;/g, '%3B').replace(/]/g, '%5D')}`;
  if (env.GITHUB_ACTIONS === 'true') return `::warning::${text.replace(/%/g, '%25')}`;
  return `Warning: ${text}`;
}

/** PR number and base branch from the CI environment, when not given. */
export function ciDefaults(env = process.env) {
  if (env.TF_BUILD === 'True' && env.SYSTEM_PULLREQUEST_PULLREQUESTID) {
    const target = (env.SYSTEM_PULLREQUEST_TARGETBRANCH ?? '').replace(/^refs\/heads\//, '');
    return {
      pr: env.SYSTEM_PULLREQUEST_PULLREQUESTID,
      base: target ? `origin/${target}` : undefined,
      fork: env.SYSTEM_PULLREQUEST_ISFORK === 'True',
    };
  }
  if (env.GITLAB_CI === 'true' && env.CI_MERGE_REQUEST_IID) {
    return {
      pr: env.CI_MERGE_REQUEST_IID,
      base: env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME ? `origin/${env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME}` : undefined,
      fork: Boolean(
        env.CI_MERGE_REQUEST_SOURCE_PROJECT_ID &&
          env.CI_MERGE_REQUEST_PROJECT_ID &&
          env.CI_MERGE_REQUEST_SOURCE_PROJECT_ID !== env.CI_MERGE_REQUEST_PROJECT_ID,
      ),
    };
  }
  // Bitbucket Pipelines does not run for pull requests from forks.
  if (env.BITBUCKET_PR_ID) {
    return {
      pr: env.BITBUCKET_PR_ID,
      base: env.BITBUCKET_PR_DESTINATION_BRANCH ? `origin/${env.BITBUCKET_PR_DESTINATION_BRANCH}` : undefined,
      fork: false,
    };
  }
  return {};
}

export const defaultNotePath = (root) => join(commonDir(root), 'proof-pr', 'note.md');
