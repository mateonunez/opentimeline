import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { SignalInput } from '@opentimeline/events'
import { decodeLogs, decodeTraces, signalsFrom } from '../scripts/otel-signals.ts'

// The schema's own validator, resolved from the package that owns it.
const { Value } = createRequire(new URL('../packages/events/package.json', import.meta.url))(
  '@sinclair/typebox/value',
) as {
  Value: { Check(schema: unknown, value: unknown): boolean; Errors(schema: unknown, value: unknown): Iterable<unknown> }
}

// A minimal protobuf writer, enough to build OTLP requests as exporters send them.
const varint = (value: number | bigint) => {
  let v = BigInt(value)
  const out: number[] = []
  do {
    let b = Number(v & 0x7fn)
    v >>= 7n
    if (v) b |= 0x80
    out.push(b)
  } while (v)
  return Buffer.from(out)
}
const tag = (n: number, wire: number) => varint((n << 3) | wire)
const bytes = (n: number, value: Buffer | string) => {
  const b = Buffer.isBuffer(value) ? value : Buffer.from(value)
  return Buffer.concat([tag(n, 2), varint(b.length), b])
}
const uint = (n: number, value: number) => Buffer.concat([tag(n, 0), varint(value)])
const fixed64 = (n: number, value: bigint) => {
  const b = Buffer.alloc(8)
  b.writeBigUInt64LE(value)
  return Buffer.concat([tag(n, 1), b])
}
const kv = (n: number, key: string, value: string | number) =>
  bytes(n, Buffer.concat([bytes(1, key), bytes(2, typeof value === 'string' ? bytes(1, value) : uint(3, value))]))
const nanos = (iso: string) => BigInt(Date.parse(iso)) * 1_000_000n
const resource = (service: string) => bytes(1, kv(1, 'service.name', service))

const span = (id: string, name: string, at: string, attrs: [string, string | number][], status = 0) =>
  bytes(
    2,
    Buffer.concat([
      bytes(1, Buffer.from('0af7651916cd43dd8448eb211c80319c', 'hex')),
      bytes(2, Buffer.from(id, 'hex')),
      bytes(5, name),
      fixed64(7, nanos(at) - 1_000_000n),
      fixed64(8, nanos(at)),
      ...attrs.map(([k, v]) => kv(9, k, v)),
      ...(status ? [bytes(15, Buffer.concat([bytes(2, 'boom'), uint(3, status)]))] : []),
    ]),
  )
const valid = (signals: unknown[]) => {
  for (const s of signals) assert.ok(Value.Check(SignalInput, s), JSON.stringify([...Value.Errors(SignalInput, s)]))
}

test('Hermes gateway spans in protobuf become health, diagnostic and cron signals; the latest state wins', () => {
  const request = bytes(
    1,
    Buffer.concat([
      resource('hermes-gateway'),
      bytes(
        2,
        Buffer.concat([
          span('00f067aa0ba902b7', 'hermes.gateway_health', '2026-11-04T10:00:00.000Z', [
            ['hermes.name', 'Hermes Ops'],
            ['hermes.new_state', 'degraded'],
          ]),
          span('00f067aa0ba902b8', 'hermes.gateway_health', '2026-11-04T10:05:00.000Z', [
            ['hermes.name', 'Hermes Ops'],
            ['hermes.new_state', 'stopped'],
            ['hermes.exit_reason', 'oom'],
          ]),
          span('00f067aa0ba902b9', 'hermes.gateway_diagnostic', '2026-11-04T10:01:00.000Z', [
            ['hermes.name', 'Hermes Ops'],
            ['hermes.subsystem', 'telegram'],
            ['hermes.error_class', 'auth_failed'],
            ['hermes.severity', 'error'],
          ]),
          span('00f067aa0ba902ba', 'hermes.gateway_diagnostic', '2026-11-04T10:01:00.000Z', [
            ['hermes.severity', 'warning'],
          ]),
          span('00f067aa0ba902bb', 'hermes.cron_execution', '2026-11-04T10:02:00.000Z', [
            ['hermes.job_key', 'nightly standup'],
            ['hermes.status', 'failed'],
            ['hermes.duration_ms', 4200],
          ]),
          span('00f067aa0ba902bc', 'http.request', '2026-11-04T10:03:00.000Z', [['http.status_code', 500]]),
        ]),
      ),
    ]),
  )
  const signals = signalsFrom(decodeTraces(request), { 'Hermes Ops': '5a3c1f2e-7b4d-4e6a-9c8b-1d2e3f4a5b6c' })
  valid(signals)
  assert.deepEqual(
    signals.map((s) => [s.kind, s.subject, s.state, s.attention]),
    [
      ['agent.health', 'agent:hermes-ops', 'stopped', 'urgent'],
      ['agent.diagnostic', 'agent:hermes-ops:telegram', 'auth_failed', 'attention'],
      ['agent.cron', 'cron:nightly-standup', 'failed', 'attention'],
    ],
  )
  assert.equal(signals[0].summary, 'Hermes Ops gateway stopped')
  assert.equal(signals[0].agentId, '5a3c1f2e-7b4d-4e6a-9c8b-1d2e3f4a5b6c')
  assert.deepEqual(signals[0].attributes, { service: 'hermes-gateway', exitReason: 'oom' })
  assert.equal(signals[2].attributes?.durationMs, 4200)
  assert.equal(signalsFrom(decodeTraces(request))[0].id, signals[0].id, 'a re-sent span is the same signal')
})

test('an agent run in OTLP/JSON: a failure needs you and the next success closes it', () => {
  const run = (status: number, at: string, extra: object[] = []) => ({
    resourceSpans: [
      {
        resource: { attributes: [{ key: 'service.name', value: { stringValue: 'insights' } }] },
        scopeSpans: [
          {
            spans: [
              {
                traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
                spanId: at.slice(-6, -1).replace(/\D/g, '0').padEnd(16, '0'),
                name: 'invoke_agent Insights',
                endTimeUnixNano: String(nanos(at)),
                attributes: [
                  { key: 'gen_ai.operation.name', value: { stringValue: 'invoke_agent' } },
                  { key: 'gen_ai.agent.name', value: { stringValue: 'Insights' } },
                  { key: 'gen_ai.request.model', value: { stringValue: 'claude-sonnet-5-5' } },
                  { key: 'gen_ai.usage.input_tokens', value: { intValue: '1200' } },
                  ...extra,
                ],
                status: { code: status, message: 'the prompt is never copied' },
              },
            ],
          },
        ],
      },
    ],
  })
  const failed = signalsFrom(
    run(2, '2026-11-04T11:00:00.000Z', [{ key: 'error.type', value: { stringValue: 'RateLimitError' } }]),
  )
  valid(failed)
  assert.deepEqual(
    failed.map((s) => [s.kind, s.subject, s.state, s.attention, s.summary]),
    [['agent.run', 'agent:insights', 'failed', 'attention', 'Insights run failed: RateLimitError']],
  )
  assert.equal(failed[0].attributes?.inputTokens, 1200)
  assert.ok(!JSON.stringify(failed).includes('never copied'), 'status messages are not forwarded')
  const ok = signalsFrom(run(1, '2026-11-04T11:10:00.000Z'))
  assert.deepEqual(
    ok.map((s) => [s.subject, s.state, s.attention]),
    [['agent:insights', 'ok', 'none']],
  )
})

test('Claude Code and Codex error events in protobuf logs become signals; ordinary events do not', () => {
  const log = (event: string, attrs: [string, string | number][], severity = 9) =>
    bytes(
      2,
      Buffer.concat([
        fixed64(1, nanos('2026-11-04T12:00:00.000Z')),
        uint(2, severity),
        bytes(5, bytes(1, event)),
        kv(6, 'event.name', event),
        ...attrs.map(([k, v]) => kv(6, k, v)),
      ]),
    )
  const request = Buffer.concat([
    bytes(
      1,
      Buffer.concat([
        resource('claude-code'),
        bytes(
          2,
          Buffer.concat([
            log('claude_code.api_error', [
              ['status_code', 529],
              ['model', 'claude-opus-5-5'],
            ]),
            log('claude_code.user_prompt', [['prompt_length', 120]]),
            log('claude_code.tool_result', [
              ['tool_name', 'Bash'],
              ['success', 'false'],
            ]),
          ]),
        ),
      ]),
    ),
    bytes(1, Buffer.concat([resource('codex'), bytes(2, log('codex.sse_event', [], 17))])),
  ])
  const signals = signalsFrom(decodeLogs(request))
  valid(signals)
  assert.deepEqual(
    signals.map((s) => [s.subject, s.summary]),
    [
      ['agent:claude-code:claude_code.api_error', 'claude-code: claude_code.api_error (529)'],
      ['agent:claude-code:claude_code.tool_result', 'claude-code: claude_code.tool_result'],
      ['agent:codex:codex.sse_event', 'codex: codex.sse_event'],
    ],
  )
  assert.equal(signals[1].attributes?.tool, 'Bash')
  assert.throws(() => decodeLogs(Buffer.from([0x0a, 0x05, 0x01])), /Truncated/)
})
