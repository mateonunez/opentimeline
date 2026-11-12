import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { acpGenerator, inspectAcp, runAcp } from '../src/acp.ts'
import type { LoadedJob } from '../src/job.ts'
import type { WorkerError } from '../src/worker.ts'

// A stand-in ACP agent: one session, one tool call that needs permission, then a reply naming the chosen option.
const fakeAgent = `import { createInterface } from 'node:readline'
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n')
const mode = process.argv[2]
let prompt, cwd, selectedMode
console.log('agent log line that is not JSON-RPC')
for await (const line of createInterface({ input: process.stdin })) {
  const m = JSON.parse(line)
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  else if (m.method === 'session/new') { cwd = m.params.cwd; send({ id: m.id, result: { sessionId: 's1', modes: { currentModeId: 'default', availableModes: [{ id: 'ask', name: 'Ask' }] } } }) }
  else if (m.method === 'session/set_mode') { selectedMode = m.params.modeId; send({ id: m.id, result: {} }) }
  else if (m.method === 'session/prompt') {
    if (mode === 'notices') {
      send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'notice', severity: 'info', title: 'Private runtime diagnostic' } } })
      send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Clean answer' } } } })
      send({ id: m.id, result: { stopReason: 'end_turn' } });continue
    }
    if (mode === 'crash') process.exit(3)
    if (mode === 'needs-mode') {
      if (selectedMode !== 'ask') process.exit(9)
      send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Native answer' } } } })
      send({ id: m.id, result: { stopReason: 'end_turn' } });continue
    }
    if (mode === 'narrate') {
      send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Let me look first.' } } } })
      send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 't9', title: 'ls /work', status: 'pending' } } })
      send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'The README is written.' } } } })
      send({ id: m.id, result: { stopReason: 'end_turn' } })
      continue
    }
    if (mode === 'slow') {
      send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 't0', title: 'npm ci', status: 'pending' } } })
      send({ id: 902, method: 'session/request_permission', params: { sessionId: 's1', toolCall: { toolCallId: 't0', title: 'Approve edit: src/a.ts' },
        options: [ { optionId: 'allow-once', name: 'Allow edit', kind: 'allow_once' }, { optionId: 'reject-once', name: 'Deny', kind: 'reject_once' } ] } })
      continue
    }
    prompt = m.id
    send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Edit README.md', status: 'pending' } } })
    send({ method: 'fs/read_text_file', id: 900, params: { sessionId: 's1', path: '/etc/hosts' } })
    send({ id: 901, method: 'session/request_permission', params: { sessionId: 's1', toolCall: { toolCallId: 't1', title: 'Edit README.md', kind: 'edit' },
      options: [ { optionId: 'allow-once', name: 'Allow', kind: 'allow_once' }, { optionId: 'allow-always', name: 'Always allow', kind: 'allow_always' }, { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' } ] } })
  } else if (m.id === 900) {
    send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'fs:' + (m.error ? 'refused ' : 'served ') } } } })
  } else if (m.id === 901) {
    send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done in ' + cwd + ' with ' } } } })
    send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: m.result.outcome.optionId } } } })
    send({ id: prompt, result: { stopReason: mode === 'refuse' ? 'refusal' : 'end_turn' } })
  }
}`
let directory = ''
let agent = ''
before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'timeline-acp-'))
  agent = join(directory, 'agent.mjs')
  await writeFile(agent, fakeAgent)
})
after(() => rm(directory, { recursive: true, force: true }))
const command = (mode = 'ok') => ({
  command: process.execPath,
  args: [agent, mode],
  cwd: directory,
  timeoutSeconds: 20,
})

test('ACP notices are acknowledged separately from authored answers', async () => {
  const steps: string[] = []
  const answer = await runAcp(
    command('notices'),
    'Question',
    { step: (step) => steps.push(step), permission: async () => null },
    undefined,
    { strict: true },
  )
  assert.equal(answer, 'Clean answer')
  assert.deepEqual(steps, ['Working', 'Agent notice'])
})

test('native preflight negotiates the selected mode without sending a model prompt', async () => {
  // This agent exits with failure if prompted, so successful negotiation proves preflight sent no prompt.
  await inspectAcp({ ...command('crash'), modeId: 'ask' })
  await assert.rejects(inspectAcp({ ...command(), modeId: 'unknown' }), { code: 'ACP_MODE_UNAVAILABLE' })
})

test('native answers negotiate modes and reject observed tool use for both text and renderer input', async () => {
  const generate = acpGenerator({ ...command('needs-mode'), modeId: 'ask' }, 'Scout', 'Use the captured evidence.')
  let permissions = 0
  const run = {
    step: () => {},
    permission: async () => {
      permissions++
      return 'Allow'
    },
    signal: new AbortController().signal,
  }
  assert.equal(await generate('Captured context', 'What changed?', undefined, run), 'Native answer')
  assert.equal(permissions, 0)
  const job = { title: 'Report', description: 'Report input', schema: {} } as LoadedJob
  assert.equal(await generate('Captured context', 'Prepare a report', job, run), 'Native answer')
  assert.equal(permissions, 0, 'data generation never grants tools to the model')
  for (const selected of [undefined, job])
    await assert.rejects(acpGenerator(command(), 'Scout', '')('Context', 'Question', selected, run), {
      code: 'INVALID_ANSWER',
    })
  await assert.rejects(runAcp(command('refuse'), 'Question', run, undefined, { strict: true }), {
    code: 'INVALID_ANSWER',
  })
  await assert.rejects(runAcp({ ...command(), modeId: 'missing' }, 'Question', run), { code: 'ACP_MODE_UNAVAILABLE' })
})

test('a delegated agent works in its directory; its permission request goes to the person without "always"', async () => {
  const steps: string[] = [],
    offered: string[][] = []
  const text = await runAcp(command(), 'Fix the README typo.', {
    step: (s) => steps.push(s),
    permission: async ({ title, kind, options }) => {
      assert.equal(title, 'Edit README.md')
      assert.equal(kind, 'edit')
      offered.push(options.map((o) => o.name))
      return 'allow'
    },
  })
  assert.equal(text, `fs:refused Done in ${directory} with allow-once`)
  assert.deepEqual(offered, [['Allow', 'Reject']], 'one approval covers one call')
  assert.deepEqual(steps, ['Working', 'Edit README.md', 'Waiting for permission'])
})

test('no answer from the person rejects the call; a refusal is reported with the reply', async () => {
  const text = await runAcp(command('refuse'), 'Delete the build cache.', {
    step: () => {},
    permission: async () => null,
  })
  assert.match(text, /with reject-once\n\n_The agent stopped: refusal\._$/)
})

test('an agent that exits mid-session fails the job instead of hanging', async () => {
  await assert.rejects(
    runAcp(command('crash'), 'Anything.', { step: () => {}, permission: async () => null }),
    (error: WorkerError) => error.code === 'JOB_FAILED',
  )
})

test('a permission request reads as a short heading, the command in a code block and what each answer does', async () => {
  const { permissionText } = await import('../src/worker.ts')
  const text = permissionText(
    "script execution via -e/-c flag: cd /Users/maya/src/web-app && sed -n '280,340p' server/runner.ts; echo done",
    [
      { name: 'Allow once', kind: 'allow_once' },
      { name: 'Deny', kind: 'reject_once' },
    ],
    '/Users/maya',
  )
  assert.equal(
    text,
    [
      '**Permission needed: script execution via -e/-c flag**',
      "```sh\ncd ~/src/web-app \\\n  && sed -n '280,340p' server/runner.ts;\necho done\n```",
      '**Allow once** runs it this one time. **Deny**, or no answer, skips it.',
    ].join('\n\n'),
  )
  assert.match(
    permissionText('Edit README.md', [{ name: 'Allow' }, { name: 'Reject', kind: 'reject_once' }]),
    /^\*\*Permission needed: tool call\*\*\n\n```sh\nEdit README.md\n```/,
  )
  // Hermes titles an edit "Approve edit: <path>"; the ACP tool kind names the action.
  assert.match(
    permissionText(
      'Approve edit: /work/README.md',
      [{ name: 'Allow' }, { name: 'Deny', kind: 'reject_once' }],
      '/x',
      'edit',
    ),
    /^\*\*Permission to edit a file\*\*\n\n```sh\n\/work\/README.md\n```/,
  )
  assert.match(
    permissionText('Approve edit: /work/README.md', [{ name: 'Allow' }, { name: 'Deny', kind: 'reject_once' }]),
    /^\*\*Permission needed: edit\*\*/,
  )
})

test('at the time limit the reply says what the agent was doing, and a waiting permission request is withdrawn', async () => {
  let withdrawn = false
  const text = await runAcp({ ...command('slow'), timeoutSeconds: 1 }, 'Fix the tests.', {
    step: () => {},
    permission: (_request, ended) =>
      new Promise((resolve) =>
        ended.addEventListener('abort', () => {
          withdrawn = true
          resolve(null)
        }),
      ),
  })
  assert.equal(text, 'No reply yet.\n\n_Stopped at the 1-second limit before finishing. Last steps:_\n- npm ci')
  assert.ok(withdrawn, 'the person is no longer asked once the run is over')
})

test('"Allow for this run" covers the same kind of call in the same folder, and nothing else', async () => {
  const { permissionGate, permissionKey, permissionText, allowForRun } = await import('../src/worker.ts')
  assert.equal(permissionKey('Approve edit: /w/web-app/server/shared/a.ts'), 'Approve edit|/w/web-app/server/shared')
  const asked: string[] = []
  const gate = permissionGate(async (request) => {
    asked.push(request.title)
    assert.deepEqual(
      request.options.map((o) => o.name),
      ['Allow edit', allowForRun, 'Deny'],
    )
    return allowForRun
  })
  const options = [
    { name: 'Allow edit', kind: 'allow_once' },
    { name: 'Deny', kind: 'reject_once' },
  ]
  const ended = new AbortController().signal
  assert.equal(await gate({ title: 'Approve edit: /w/web-app/server/shared/a.ts', options }, ended), 'Allow edit')
  assert.equal(await gate({ title: 'Approve edit: /w/web-app/server/shared/b.ts', options }, ended), 'Allow edit')
  assert.equal(await gate({ title: 'Approve edit: /w/other/c.ts', options }, ended), 'Allow edit')
  assert.deepEqual(asked, ['Approve edit: /w/web-app/server/shared/a.ts', 'Approve edit: /w/other/c.ts'])
  assert.match(
    permissionText('Approve edit: /w/a.ts', [
      ...options.slice(0, 1),
      { name: allowForRun, kind: 'allow_run' },
      options[1],
    ]),
    /\*\*Allow edit\*\* runs it this one time\. \*\*Allow for this run\*\* also allows the same kind of action in the same folder until this run ends\. \*\*Deny\*\*, or no answer, skips it\.$/,
  )
})

test('the session starts in the directory the agent sees, such as /work inside a container', async () => {
  const text = await runAcp({ ...command(), sessionCwd: '/work' }, 'Fix it.', {
    step: () => {},
    permission: async () => 'Allow',
  })
  assert.match(text, /Done in \/work with allow-once$/)
})

test('the answer is what the agent said after its last step, not the narration before it', async () => {
  const text = await runAcp(command('narrate'), 'Write a README.', { step: () => {}, permission: async () => null })
  assert.equal(text, 'The README is written.')
})
