import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { laneName, laneToken } from '../apps/mcp/src/lane.ts'

test('a lane comes from TIMELINE_LANE or a tmux window someone named', () => {
  const named = () => 'jin ota'
  assert.equal(laneName({ TIMELINE_LANE: 'Ait.2' }, named), 'ait-2')
  assert.equal(laneName({ TIMELINE_LANE: '' }, named), undefined, 'empty turns lanes off')
  assert.equal(laneName({ TIMELINE_LANE: '42' }, named), undefined)
  assert.equal(laneName({ TMUX: '/tmp/tmux', TMUX_PANE: '%1' }, named), 'jin-ota')
  assert.equal(
    laneName({ TMUX: '/tmp/tmux', TMUX_PANE: '%1' }, () => undefined),
    undefined,
    'an automatic name',
  )
  assert.equal(laneName({}, named), undefined, 'outside tmux')
})

test('a lane is opened once with the agent credential and its token saved beside it', async () => {
  let calls = 0
  const api = createServer((request, response) => {
    calls++
    assert.equal(request.headers.authorization, 'Bearer agent-token')
    response.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ token: 'lane-token' }))
  })
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve))
  const apiUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`
  const tokenFile = join(mkdtempSync(join(tmpdir(), 'lane-')), 'token')
  writeFileSync(tokenFile, 'agent-token\n')
  try {
    const options = { apiUrl, tokenFile, lane: 'ota', parentToken: () => 'agent-token' }
    const [first, second] = await Promise.all([laneToken(options), laneToken(options)])
    assert.equal(first.token, 'lane-token')
    assert.equal(second.token, 'lane-token')
    assert.equal(calls, 1, 'two sessions starting together open the lane once')
    assert.equal(readFileSync(first.file, 'utf8').trim(), 'lane-token')
    assert.equal(statSync(first.file).mode & 0o777, 0o600)
    await laneToken(options)
    assert.equal(calls, 1, 'a saved lane token is reused')
  } finally {
    api.close()
  }
})
