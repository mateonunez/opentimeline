import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  type ChangedFile,
  mergeRisk,
  observationId,
  type PullRequest,
  pullSignal,
  releaseSignal,
  runSignal,
} from '../scripts/github-signals.ts'

const pr = (fields: Partial<PullRequest> = {}): PullRequest => ({
  number: 20,
  title: 'feat: let systems report signals',
  html_url: 'https://github.com/acme/app/pull/20',
  state: 'closed',
  merged_at: '2026-11-03T19:09:00Z',
  created_at: '2026-11-03T19:00:00Z',
  updated_at: '2026-11-03T19:09:05Z',
  user: { login: 'ana' },
  merged_by: { login: 'ana' },
  ...fields,
})
const file = (filename: string, lines = 10): ChangedFile => ({ filename, additions: lines, deletions: 0 })

test('a merge needs a person when it skipped review and touched something sensitive, or was large', () => {
  assert.deepEqual(
    mergeRisk(pr(), [file('packages/events/migrations/026-signals.sql'), file('apps/api/src/auth.ts')], []),
    ['migrations', 'credentials or access'],
  )
  assert.deepEqual(
    mergeRisk(pr(), [file('.github/workflows/main.yml')], [{ user: { login: 'ana' }, state: 'APPROVED' }]),
    ['CI workflows'],
    'approving your own PR is not a review',
  )
  assert.deepEqual(
    mergeRisk(pr(), [file('docs/author.md'), file('src/tokenizer-notes.md')], []),
    [],
    'author is not auth',
  )
  assert.deepEqual(mergeRisk(pr(), [file('src/a.ts', 500), file('src/b.ts', 400)], []), ['900 lines changed'])
  assert.deepEqual(mergeRisk(pr(), [file('Dockerfile')], [{ user: { login: 'ben' }, state: 'APPROVED' }]), [])
  assert.deepEqual(mergeRisk(pr({ merged_at: null }), [file('migrations/x.sql')], []), [])
})

test('pull requests, CI runs and releases become signals with stable IDs', () => {
  const risky = pullSignal('Acme/App', pr(), ['migrations'])
  assert.equal(risky.subject, 'github:acme/app#20')
  assert.equal(risky.state, 'merged')
  assert.equal(risky.attention, 'attention')
  assert.equal(risky.summary, 'Acme/App#20 merged without review: migrations')
  assert.equal(risky.occurredAt, '2026-11-03T19:09:00.000Z')
  assert.equal(pullSignal('acme/app', pr({ merged_at: null, state: 'open', draft: true })).state, 'draft')
  assert.equal(pullSignal('acme/app', pr({ merged_at: null, state: 'open' })).attention, 'none')
  assert.equal(risky.id, pullSignal('Acme/App', pr(), ['migrations']).id, 'a re-poll is a duplicate')
  assert.match(risky.id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  const run = {
    id: 7,
    name: 'Release please',
    conclusion: 'failure',
    html_url: 'https://github.com/acme/app/actions/runs/7',
    updated_at: '2026-11-03T19:10:00Z',
    head_branch: 'main',
  }
  const failed = runSignal('acme/app', run)
  assert.deepEqual(
    [failed.kind, failed.subject, failed.state, failed.attention],
    ['ci.release-please', 'github:acme/app', 'failure', 'attention'],
  )
  assert.equal(runSignal('acme/app', { ...run, id: 8, conclusion: 'success' }).attention, 'none')
  assert.equal(
    releaseSignal('acme/app', {
      tag_name: 'v0.1.10',
      html_url: 'https://github.com/acme/app/releases/tag/v0.1.10',
      published_at: '2026-11-03T19:12:00Z',
      name: 'v0.1.10',
    }).subject,
    'github:acme/app/releases/v0.1.10',
  )
  assert.notEqual(observationId('a'), observationId('b'))
})
