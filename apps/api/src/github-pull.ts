import { createHash } from 'node:crypto'
import {
  type GitHubPullPreview,
  type GitHubPullSnapshot,
  githubPullSystem,
  githubPullUrl,
  originIssue,
} from '@opentimeline/events'
import { type Result, TimelineError } from '@opentimeline/events/service'
import { Type } from '@sinclair/typebox'
import { Value } from '@sinclair/typebox/value'

const sha = Type.String({ pattern: '^[a-f0-9]{40}$' })
const Pull = Type.Object({
  number: Type.Number(),
  title: Type.String(),
  state: Type.Union([Type.Literal('open'), Type.Literal('closed')]),
  draft: Type.Boolean(),
  merged: Type.Boolean(),
  merge_commit_sha: Type.Union([sha, Type.Null()]),
  created_at: Type.String(),
  updated_at: Type.String(),
  head: Type.Object({ sha }),
  base: Type.Object({ ref: Type.String() }),
})
const Runs = Type.Object({
  total_count: Type.Integer({ minimum: 0 }),
  check_runs: Type.Array(
    Type.Object({
      name: Type.String(),
      head_sha: sha,
      status: Type.String(),
      conclusion: Type.Union([Type.Null(), Type.String()]),
      details_url: Type.Union([Type.Null(), Type.String()]),
    }),
    { maxItems: 20 },
  ),
})
const Statuses = Type.Object({
  sha,
  state: Type.Union([Type.Literal('pending'), Type.Literal('success'), Type.Literal('failure')]),
  total_count: Type.Integer({ minimum: 0 }),
})
const detail = (value: string, limit = 160) => value.replace(/\s+/gu, ' ').trim().slice(0, limit)
const checkedAt = (value: string) => {
  const time = Date.parse(value)
  if (!Number.isFinite(time))
    throw new TimelineError('GITHUB_RESPONSE_INVALID', 'GitHub returned an invalid source date.', 502)
  return new Date(time).toISOString()
}

async function github(path: string, read: typeof fetch): Promise<unknown> {
  const response = await read(`https://api.github.com${path}`, {
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  })
  if (response.status === 404)
    throw new TimelineError(
      'GITHUB_PULL_NOT_FOUND',
      'This pull request is unavailable through public GitHub access.',
      404,
    )
  if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0'))
    throw new TimelineError('GITHUB_RATE_LIMITED', 'GitHub is limiting public previews. Try again later.', 429)
  if (!response.ok)
    throw new TimelineError('GITHUB_UNAVAILABLE', 'GitHub could not provide this source. Try again later.', 502)
  return response.json()
}

/** A bounded public GitHub read. Pasted URLs never become outbound fetch targets. */
export async function previewGitHubPull(
  input: string,
  read: typeof fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<Result<GitHubPullSnapshot>> {
  const source = githubPullUrl(input)
  if (!source) return { ok: false, error: new TimelineError('INVALID_GITHUB_PULL', 'Use a GitHub pull request URL.') }
  try {
    const path = `/repos/${source.repository}`
    const pull = await github(`${path}/pulls/${source.number}`, read)
    if (!Value.Check(Pull, pull) || pull.number !== source.number)
      throw new TimelineError('GITHUB_RESPONSE_INVALID', 'GitHub returned an invalid pull request.', 502)
    const head = pull.head.sha
    const [runs, statuses] = await Promise.all([
      github(`${path}/commits/${head}/check-runs?filter=latest&per_page=20`, read).catch(() => null),
      github(`${path}/commits/${head}/status?per_page=1`, read).catch(() => null),
    ])
    const status = pull.merged ? 'Merged' : pull.state === 'closed' ? 'Closed' : pull.draft ? 'Draft' : 'Open'
    const hasRuns = Value.Check(Runs, runs)
    const checks = (hasRuns ? runs.check_runs : [])
      .filter((run) => run.head_sha === head)
      .sort((a, b) => a.name.localeCompare(b.name) || (a.details_url ?? '').localeCompare(b.details_url ?? ''))
    const rows: GitHubPullSnapshot['table']['rows'] = [
      ['Pull request', status],
      ['Base branch', detail(pull.base.ref) || 'Unknown'],
      ['PR head commit', head],
      ['Merge commit', pull.merged ? (pull.merge_commit_sha ?? 'Unavailable') : 'Pending'],
      ['Check runs on PR head', hasRuns ? `${checks.length} of ${runs.total_count} listed` : 'Unavailable'],
      [
        'Commit statuses on PR head',
        Value.Check(Statuses, statuses) && statuses.sha === head
          ? statuses.total_count
            ? `${statuses.state} (${statuses.total_count})`
            : 'None reported'
          : 'Unavailable',
      ],
      ...checks.map((check) => [detail(check.name) || 'Check', detail(check.conclusion ?? check.status) || 'Unknown']),
    ]
    const links: GitHubPullSnapshot['links'] = [
      { type: 'link', url: `https://github.com/${source.repository}/commit/${head}`, title: 'PR head commit' },
    ]
    if (pull.merged && pull.merge_commit_sha)
      links.push({
        type: 'link',
        url: `https://github.com/${source.repository}/commit/${pull.merge_commit_sha}`,
        title: 'Merge commit',
      })
    for (const check of checks) {
      const url = URL.parse(check.details_url ?? '')
      if (
        url?.origin === 'https://github.com' &&
        !url.username &&
        !url.password &&
        url.href.length <= 2048 &&
        /^\/[^/]+\/[^/]+\/actions\/runs\/[1-9][0-9]*(?:\/job\/[1-9][0-9]*)?\/?$/.test(url.pathname)
      ) {
        const href = `${url.origin}${url.pathname}`
        const title = detail(check.name) || 'GitHub Actions check'
        if (links.every((link) => link.url !== href || link.title !== title))
          links.push({ type: 'link', url: href, title })
      }
      if (links.length === 8) break
    }
    const table: GitHubPullSnapshot['table'] = {
      type: 'table',
      title: detail(`${source.repository}#${source.number} ${pull.title}`),
      columns: ['GitHub fact', 'Observed value'],
      rows,
      source: { label: 'GitHub pull request', url: source.url },
    }
    const origin: GitHubPullSnapshot['origin'] = {
      system: githubPullSystem,
      externalId: `${source.repository}/pull/${source.number}`,
      revision: createHash('sha256')
        .update(JSON.stringify([table, links]))
        .digest('hex'),
      url: source.url,
      publishedAt: checkedAt(pull.created_at),
      updatedAt: checkedAt(pull.updated_at),
      capturedAt: now().toISOString(),
    }
    const issue = originIssue(origin)
    if (issue) throw new TimelineError('GITHUB_RESPONSE_INVALID', 'GitHub returned inconsistent source dates.', 502)
    return { ok: true, value: { origin, table, links } }
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof TimelineError
          ? error
          : new TimelineError('GITHUB_UNAVAILABLE', 'GitHub could not provide this source. Try again later.', 502),
    }
  }
}

/** Reappearing facts create a new revision after their predecessor; retrying the same transition reuses its identity. */
export function versionGitHubPull(
  snapshot: GitHubPullSnapshot,
  previous: GitHubPullPreview['previous'],
): GitHubPullPreview {
  const facts = snapshot.origin.revision
  const revision = previous?.origin?.revision
  const unchanged = Boolean(revision && revision.split('.', 1)[0] === facts)
  return {
    previous,
    unchanged,
    snapshot: {
      ...snapshot,
      origin: {
        ...snapshot.origin,
        revision: unchanged && revision ? revision : previous ? `${facts}.${previous.id}` : facts,
      },
    },
  }
}
