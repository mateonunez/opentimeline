import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type GitHubPullPreview, type GitHubPullSnapshot, githubPullUrl } from '@opentimeline/events'
import { previewGitHubPull, versionGitHubPull } from '../apps/api/src/github-pull.ts'

const head = 'a'.repeat(40)
const merge = 'b'.repeat(40)
const url = 'https://github.com/Mate/OpenTimeline/pull/58?tracking=discard'
const pull = {
  number: 58,
  title: 'Follow a reply branch',
  state: 'closed',
  merged: true,
  draft: false,
  merge_commit_sha: merge,
  created_at: '2026-12-03T08:00:00Z',
  updated_at: '2026-12-03T09:00:00Z',
  head: { sha: head },
  base: { ref: 'main' },
}
const check = {
  name: 'verify',
  head_sha: head,
  status: 'completed',
  conclusion: 'success',
  details_url: 'https://github.com/Mate/OpenTimeline/actions/runs/99/job/50',
}

function gateway(options: { pull?: object; checks?: object[]; requests?: string[] } = {}): typeof fetch {
  return async (input, config) => {
    assert.equal(typeof input, 'string')
    const request = new URL(input as string)
    assert.equal(request.origin, 'https://api.github.com')
    assert.equal(config?.redirect, 'error')
    assert(!new Headers(config?.headers).has('authorization'))
    assert(!request.searchParams.has('tracking'))
    options.requests?.push(`${request.pathname}${request.search}`)
    if (request.pathname.endsWith('/pulls/58')) return Response.json(options.pull ?? pull)
    if (request.pathname.endsWith(`/commits/${head}/check-runs`)) {
      const checks = options.checks ?? [check]
      return Response.json({ total_count: checks.length, check_runs: checks })
    }
    assert(request.pathname.endsWith(`/commits/${head}/status`))
    return Response.json({ sha: head, state: 'pending', total_count: 0 })
  }
}

async function preview(read: typeof fetch, time = '2026-12-03T10:00:00.000Z'): Promise<GitHubPullSnapshot> {
  const result = await previewGitHubPull(url, read, () => new Date(time))
  if (!result.ok) throw result.error
  return result.value
}

test('GitHub pull URLs normalize a public PR and reject alternate origins and ambiguous paths', () => {
  assert.deepEqual(githubPullUrl(url), {
    repository: 'mate/opentimeline',
    number: 58,
    url: 'https://github.com/mate/opentimeline/pull/58',
  })
  for (const invalid of [
    'http://github.com/mate/ot/pull/58',
    'https://github.com.evil.example/mate/ot/pull/58',
    'https://mate@github.com/mate/ot/pull/58',
    'https://github.com:123/mate/ot/pull/58',
    'https://github.com/mate/ot/pull/58/files',
    'https://github.com/mate/ot/pull/00058',
    'https://github.com/mate/ot/pull/%35%38',
  ])
    assert.equal(githubPullUrl(invalid), undefined)
})

test('a capture identifies the exact PR head, distinct merge commit and only checks reported on that head', async () => {
  const requests: string[] = []
  const value = await preview(gateway({ requests, checks: [check, { ...check, name: 'wrong head', head_sha: merge }] }))
  assert.deepEqual(requests, [
    '/repos/mate/opentimeline/pulls/58',
    `/repos/mate/opentimeline/commits/${head}/check-runs?filter=latest&per_page=20`,
    `/repos/mate/opentimeline/commits/${head}/status?per_page=1`,
  ])
  assert.deepEqual(value.table.rows, [
    ['Pull request', 'Merged'],
    ['Base branch', 'main'],
    ['PR head commit', head],
    ['Merge commit', merge],
    ['Check runs on PR head', '1 of 2 listed'],
    ['Commit statuses on PR head', 'None reported'],
    ['verify', 'success'],
  ])
  assert.equal(value.links.at(-1)?.url, check.details_url)
})

test('refresh revisions change with observed facts and reuse a previous result through unrelated timestamps', async () => {
  const first = await preview(gateway())
  const same = await preview(
    gateway({ pull: { ...pull, updated_at: '2026-12-03T10:30:00Z' } }),
    '2026-12-03T11:00:00.000Z',
  )
  const changed = await preview(gateway({ checks: [{ ...check, conclusion: 'failure' }] }))
  assert.equal(first.origin.revision, same.origin.revision)
  assert.notEqual(first.origin.revision, changed.origin.revision)
  assert.equal(first.origin.externalId, changed.origin.externalId)
  const open = await preview(gateway({ pull: { ...pull, merged: false, state: 'open' } }))
  assert.deepEqual(open.table.rows[3], ['Merge commit', 'Pending'])
  assert(!open.links.some((link) => link.url.endsWith(merge)))
})

test('invalid links make zero requests and a rate-limited GitHub read produces a safe actionable error', async () => {
  const invalid = await previewGitHubPull('https://example.com', async () => {
    throw Error('unexpected fetch')
  })
  assert(!invalid.ok)
  assert.equal(invalid.error.code, 'INVALID_GITHUB_PULL')
  const limited = await previewGitHubPull(url, async () => new Response(null, { status: 429 }))
  assert(!limited.ok)
  assert.equal(limited.error.code, 'GITHUB_RATE_LIMITED')
})

test('returning to older observed facts creates a new revision and retrying an unchanged read reuses it', async () => {
  const good = await preview(gateway())
  const bad = await preview(gateway({ checks: [{ ...check, conclusion: 'failure' }] }))
  const first = versionGitHubPull(good, null)
  const keyOf = (id: string, value: GitHubPullPreview) =>
    ({ id, origin: value.snapshot.origin }) as NonNullable<GitHubPullPreview['previous']>
  const failed = versionGitHubPull(bad, keyOf('11111111-1111-4111-8111-111111111111', first))
  const failedEvent = keyOf('22222222-2222-4222-8222-222222222222', failed)
  const recovered = versionGitHubPull(good, failedEvent)
  const recoveredEvent = keyOf('33333333-3333-4333-8333-333333333333', recovered)
  assert.equal(recovered.unchanged, false)
  assert.notEqual(recovered.snapshot.origin.revision, first.snapshot.origin.revision)
  assert.equal(versionGitHubPull(good, failedEvent).snapshot.origin.revision, recovered.snapshot.origin.revision)
  assert.equal(versionGitHubPull(good, recoveredEvent).unchanged, true)
})

test('a failed or inconsistent check read cannot masquerade as changed evidence', async () => {
  const ordinary = gateway()
  const capture = await preview(ordinary)
  assert.equal(capture.table.rows.at(-1)?.[1], 'success')
  const limited = await previewGitHubPull(url, (input, config) =>
    String(input).includes('/check-runs')
      ? Promise.resolve(new Response(null, { status: 429 }))
      : ordinary(input, config),
  )
  assert(!limited.ok)
  assert.equal(limited.error.code, 'GITHUB_RATE_LIMITED')
  const inconsistent = await previewGitHubPull(url, (input, config) =>
    new URL(String(input)).pathname.endsWith('/status')
      ? Promise.resolve(Response.json({ sha: merge, state: 'success', total_count: 1 }))
      : ordinary(input, config),
  )
  assert(!inconsistent.ok)
  assert.equal(inconsistent.error.code, 'GITHUB_RESPONSE_INVALID')
  assert.equal((await preview(ordinary)).origin.revision, capture.origin.revision)
})
