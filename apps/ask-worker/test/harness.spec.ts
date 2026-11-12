import assert from 'node:assert/strict'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { harnessAnswer, harnessGenerator, validateHarness } from '../src/harness.ts'

test('harness output requires successful native completion and discards failed/partial answers', () => {
  assert.equal(harnessAnswer(' Answer\n', 'text'), 'Answer')
  assert.equal(
    harnessAnswer(JSON.stringify({ type: 'result', exit_code: 0, text: 'Hermes answer' }), 'hermes-jsonl'),
    'Hermes answer',
  )
  assert.equal(
    harnessAnswer(
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '**Evidence**' }),
      'claude-json',
    ),
    '**Evidence**',
  )
  assert.equal(
    harnessAnswer(
      [
        JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'The answer' } }),
        JSON.stringify({ type: 'turn.completed' }),
      ].join('\n'),
      'codex-jsonl',
    ),
    'The answer',
  )
  for (const [format, value] of [
    ['claude-json', '{}'],
    ['claude-json', JSON.stringify({ type: 'result', subtype: 'error', is_error: true, result: 'Not an answer' })],
    ['codex-jsonl', JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Partial' } })],
    ['codex-jsonl', 'malformed'],
    ['hermes-jsonl', JSON.stringify({ type: 'result', exit_code: 1, text: 'Partial' })],
    [
      'hermes-jsonl',
      [
        JSON.stringify({ type: 'tool_use', name: 'read_resource' }),
        JSON.stringify({ type: 'result', exit_code: 0, text: 'Answer' }),
      ].join('\n'),
    ],
    [
      'codex-jsonl',
      [
        JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'unsafe' } }),
        JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Answer' } }),
        JSON.stringify({ type: 'turn.completed' }),
      ].join('\n'),
    ],
  ] as const)
    assert.throws(() => harnessAnswer(value, format), { code: 'INVALID_ANSWER' })
})
test('native harness receives literal stdin without shell expansion or ambient service credentials', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-harness-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const before = process.env.TIMELINE_TOKEN
  process.env.TIMELINE_TOKEN = 'must-not-reach-harness'
  try {
    const generate = harnessGenerator(
      {
        command: process.execPath,
        cwd: directory,
        args: [
          '-e',
          `let input='';process.stdin.on('data',b=>input+=b);process.stdin.on('end',()=>{if(process.env.TIMELINE_TOKEN)process.exit(7);process.stdout.write(input.includes('$(never-execute)') && input.includes('You are Builder') ? 'Literal captured evidence' : 'bad')})`,
        ],
        output: 'text',
      },
      'Builder',
      'Local voice only',
    )
    assert.equal(await generate('$(never-execute)', 'What changed?'), 'Literal captured evidence')
  } finally {
    if (before === undefined) delete process.env.TIMELINE_TOKEN
    else process.env.TIMELINE_TOKEN = before
  }
  assert.throws(() => validateHarness({ command: 'node', args: [], cwd: directory, output: 'text' }), {
    code: 'INVALID_HARNESS_CONFIG',
  })
  assert.throws(
    () => validateHarness({ command: process.execPath, args: [], cwd: directory, output: 'text', promptFileArg: true }),
    { code: 'INVALID_HARNESS_CONFIG' },
  )
})
test('native harness nonzero exit, abort and output floods cannot become an accepted answer', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-harness-fail-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const base = { command: process.execPath, cwd: directory, output: 'text' as const }
  await assert.rejects(
    harnessGenerator({ ...base, args: ['-e', 'process.exit(1)'] }, 'Scout', '')('context', 'question'),
    { code: 'HARNESS_UNAVAILABLE' },
  )
  await assert.rejects(
    harnessGenerator(
      { ...base, args: ['-e', `process.stdout.write('x'.repeat(2*1024*1024))`] },
      'Scout',
      '',
    )('context', 'question'),
    { code: 'INVALID_ANSWER' },
  )
  const abort = new AbortController(),
    pending = harnessGenerator(
      { ...base, args: ['-e', 'setInterval(()=>{},1000)'] },
      'Scout',
      '',
      abort.signal,
    )('context', 'question')
  abort.abort()
  await assert.rejects(pending, { code: 'HARNESS_CANCELLED' })
})

test('file-only native clients receive a private prompt that is removed after completion', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-harness-file-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const answer = await harnessGenerator(
    {
      command: process.execPath,
      cwd: directory,
      output: 'text',
      promptFileArg: '--prompt-file',
      args: [
        '-e',
        `const fs=require('node:fs');const p=process.argv.at(-1);if((fs.statSync(p).mode & 0o777)!==0o600)process.exit(9);if(!fs.readFileSync(p,'utf8').includes('private question'))process.exit(10);process.stdout.write(p)`,
        '--',
      ],
    },
    'Scout',
    '',
  )('evidence', 'private question')
  await assert.rejects(access(answer), { code: 'ENOENT' })
})
