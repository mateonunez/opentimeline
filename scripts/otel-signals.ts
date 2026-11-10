import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { observationId } from './github-signals.ts'

/**
 * OpenTelemetry as a system (ADR 0042): a local OTLP/HTTP receiver that keeps only what needs a person and prints it
 * as signals for `pnpm signals:send`. Traces and logs, JSON or protobuf; metadata only, never prompts or content.
 *
 * - Hermes Agent gateways: `hermes.gateway_health`, `hermes.gateway_diagnostic`, `hermes.cron_execution` spans.
 * - Agent runs: GenAI `invoke_agent` spans (pydantic-ai, the Claude SDK, Microsoft Agent Framework…).
 * - Claude Code and Codex: error log events.
 */

type Value = string | number | boolean
export interface Record_ {
  service: string
  type: 'span' | 'log'
  name: string
  id: string
  parent: string
  time: string
  attributes: Record<string, Value>
  /** Span status: 0 unset, 1 ok, 2 error. Log severity number (17+ is an error). */
  status: number
  severity: number
}
export interface Signal {
  id: string
  kind: string
  subject: string
  state?: string
  attention: 'none' | 'attention' | 'urgent'
  summary: string
  occurredAt: string
  attributes?: Record<string, Value>
  agentId?: string
}

// --- Protobuf, decoded into the same shape as OTLP/JSON so one mapper serves both encodings. ---
type Field = { n: number; wire: number; v: bigint | Buffer }
function fields(buf: Buffer): Field[] {
  const out: Field[] = []
  let i = 0
  const varint = () => {
    let r = 0n,
      s = 0n
    for (;;) {
      const b = buf[i++]
      if (b === undefined) throw new Error('Truncated protobuf varint.')
      r |= BigInt(b & 0x7f) << s
      if (!(b & 0x80)) return r
      s += 7n
      if (s > 63n) throw new Error('Protobuf varint is too long.')
    }
  }
  while (i < buf.length) {
    const tag = Number(varint()),
      n = tag >>> 3,
      wire = tag & 7
    if (wire === 0) out.push({ n, wire, v: varint() })
    else if (wire === 1) {
      if (i + 8 > buf.length) throw new Error('Truncated protobuf fixed64.')
      out.push({ n, wire, v: buf.readBigUInt64LE(i) })
      i += 8
    } else if (wire === 2) {
      const length = Number(varint())
      if (i + length > buf.length) throw new Error('Truncated protobuf field.')
      out.push({ n, wire, v: buf.subarray(i, i + length) })
      i += length
    } else if (wire === 5) {
      if (i + 4 > buf.length) throw new Error('Truncated protobuf fixed32.')
      out.push({ n, wire, v: BigInt(buf.readUInt32LE(i)) })
      i += 4
    } else throw new Error(`Unsupported protobuf wire type ${wire}.`)
  }
  return out
}
const all = (f: Field[], n: number) => f.filter((x) => x.n === n)
const one = (f: Field[], n: number) => f.find((x) => x.n === n)
const str = (f: Field[], n: number) => {
  const x = one(f, n)
  return x && Buffer.isBuffer(x.v) ? x.v.toString('utf8') : undefined
}
const hex = (f: Field[], n: number) => {
  const x = one(f, n)
  return x && Buffer.isBuffer(x.v) ? x.v.toString('hex') : undefined
}
const num = (f: Field[], n: number) => {
  const x = one(f, n)
  return x && !Buffer.isBuffer(x.v) ? x.v : undefined
}
function anyValue(buf: Buffer): Record<string, unknown> {
  const f = fields(buf),
    s = str(f, 1)
  if (s !== undefined) return { stringValue: s }
  const b = num(f, 2)
  if (b !== undefined) return { boolValue: b !== 0n }
  const i = num(f, 3)
  if (i !== undefined) return { intValue: String(BigInt.asIntN(64, i)) }
  const d = one(f, 4)
  if (d && !Buffer.isBuffer(d.v)) {
    const view = Buffer.alloc(8)
    view.writeBigUInt64LE(d.v)
    return { doubleValue: view.readDoubleLE(0) }
  }
  return {}
}
const keyValues = (f: Field[], n: number) =>
  all(f, n).map((kv) => {
    const g = fields(kv.v as Buffer),
      value = one(g, 2)
    return { key: str(g, 1) ?? '', value: value ? anyValue(value.v as Buffer) : {} }
  })
const resource = (f: Field[]) => {
  const r = one(f, 1)
  return { attributes: r ? keyValues(fields(r.v as Buffer), 1) : [] }
}
/** ExportTraceServiceRequest (protobuf) → its OTLP/JSON shape. */
export function decodeTraces(buf: Buffer) {
  return {
    resourceSpans: all(fields(buf), 1).map((rs) => {
      const f = fields(rs.v as Buffer)
      return {
        resource: resource(f),
        scopeSpans: all(f, 2).map((ss) => ({
          spans: all(fields(ss.v as Buffer), 2).map((sp) => {
            const s = fields(sp.v as Buffer),
              status = one(s, 15)
            const st = status ? fields(status.v as Buffer) : []
            return {
              traceId: hex(s, 1),
              spanId: hex(s, 2),
              parentSpanId: hex(s, 4),
              name: str(s, 5),
              startTimeUnixNano: String(num(s, 7) ?? 0n),
              endTimeUnixNano: String(num(s, 8) ?? 0n),
              attributes: keyValues(s, 9),
              status: { message: str(st, 2), code: Number(num(st, 3) ?? 0n) },
            }
          }),
        })),
      }
    }),
  }
}
/** ExportLogsServiceRequest (protobuf) → its OTLP/JSON shape. */
export function decodeLogs(buf: Buffer) {
  return {
    resourceLogs: all(fields(buf), 1).map((rl) => {
      const f = fields(rl.v as Buffer)
      return {
        resource: resource(f),
        scopeLogs: all(f, 2).map((sl) => ({
          logRecords: all(fields(sl.v as Buffer), 2).map((lr) => {
            const l = fields(lr.v as Buffer),
              body = one(l, 5)
            return {
              timeUnixNano: String(num(l, 1) ?? 0n),
              observedTimeUnixNano: String(num(l, 11) ?? 0n),
              severityNumber: Number(num(l, 2) ?? 0n),
              body: body ? anyValue(body.v as Buffer) : undefined,
              attributes: keyValues(l, 6),
              traceId: hex(l, 9),
              spanId: hex(l, 10),
              eventName: str(l, 12),
            }
          }),
        })),
      }
    }),
  }
}

// --- One normalized record per span or log, from either encoding. ---
type Json = Record<string, unknown>
const plain = (value: unknown): Value | undefined => {
  const v = (value ?? {}) as Json
  if (typeof v.stringValue === 'string') return v.stringValue
  if (typeof v.boolValue === 'boolean') return v.boolValue
  if (v.intValue !== undefined) return Number(v.intValue)
  if (typeof v.doubleValue === 'number') return v.doubleValue
  return undefined
}
const attributes = (list: unknown) =>
  Object.fromEntries(
    ((list as { key: string; value: unknown }[] | undefined) ?? []).flatMap(({ key, value }) => {
      const v = plain(value)
      return v === undefined ? [] : [[key, v]]
    }),
  ) as Record<string, Value>
const iso = (nanos: unknown) => {
  const ms = Number(BigInt(String(nanos ?? 0)) / 1_000_000n)
  return new Date(ms > 0 ? ms : Date.now()).toISOString()
}
export function records(body: Json): Record_[] {
  const out: Record_[] = []
  for (const rs of (body.resourceSpans as Json[] | undefined) ?? []) {
    const service = String(attributes((rs.resource as Json | undefined)?.attributes)['service.name'] ?? 'unknown')
    for (const ss of (rs.scopeSpans as Json[] | undefined) ?? [])
      for (const s of (ss.spans as Json[] | undefined) ?? []) {
        const status = (s.status as Json | undefined) ?? {}
        const attrs = attributes(s.attributes)
        if (typeof status.message === 'string' && status.message) attrs['otel.status_message'] = status.message
        out.push({
          service,
          type: 'span',
          name: String(s.name ?? ''),
          id: `${s.traceId ?? ''}:${s.spanId ?? ''}`,
          parent: String(s.parentSpanId ?? ''),
          time: iso(s.endTimeUnixNano || s.startTimeUnixNano),
          attributes: attrs,
          status: Number(status.code ?? 0),
          severity: 0,
        })
      }
  }
  for (const rl of (body.resourceLogs as Json[] | undefined) ?? []) {
    const service = String(attributes((rl.resource as Json | undefined)?.attributes)['service.name'] ?? 'unknown')
    for (const sl of (rl.scopeLogs as Json[] | undefined) ?? [])
      for (const l of (sl.logRecords as Json[] | undefined) ?? []) {
        const attrs = attributes(l.attributes)
        const time = iso(Number(l.timeUnixNano) ? l.timeUnixNano : l.observedTimeUnixNano)
        out.push({
          service,
          type: 'log',
          // Claude Code and Codex name their events in `event.name`; newer SDKs use the record's eventName.
          name: String(l.eventName || attrs['event.name'] || ''),
          id: `${service}:${l.traceId ?? ''}:${l.spanId ?? ''}:${time}`,
          parent: '',
          time,
          attributes: attrs,
          status: 0,
          severity: Number(l.severityNumber ?? 0),
        })
      }
  }
  return out
}

// --- What needs a person. Names, states and error classes only; never bodies, prompts or messages. ---
const slug = (value: unknown) =>
  String(value ?? 'unknown')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'unknown'
const state = (value: unknown) =>
  slug(value)
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40) || undefined
const keep = (attrs: Record<string, Value>, pairs: [string, string][]) =>
  Object.fromEntries(pairs.flatMap(([from, to]) => (attrs[from] === undefined ? [] : [[to, attrs[from]]])))
const healthy = new Set(['running', 'healthy', 'ok', 'ready', 'idle', 'active', 'started'])
const down = new Set(['stopped', 'failed', 'crashed', 'fatal', 'offline', 'dead', 'exited'])
const failed = new Set(['failed', 'failure', 'error', 'timeout', 'timed_out', 'crashed'])

/** One signal for a record that is about an agent's health or a failure; null for everything else. */
export function toSignal(r: Record_, agents: Record<string, string> = {}): Signal | null {
  const a = r.attributes
  const base = (
    kind: string,
    subject: string,
    attention: Signal['attention'],
    summary: string,
    extra: Record<string, Value>,
    s?: string,
    agent?: string,
  ): Signal => ({
    id: observationId(`otel:${r.id}:${kind}`),
    kind,
    subject,
    ...(s ? { state: s } : {}),
    attention,
    summary: summary.slice(0, 280),
    occurredAt: r.time,
    attributes: { service: r.service, ...extra },
    ...(agents[agent ?? r.service] ? { agentId: agents[agent ?? r.service] } : {}),
  })
  if (r.type === 'span' && r.name === 'hermes.gateway_health') {
    const name = String(a['hermes.name'] ?? r.service),
      now = String(a['hermes.new_state'] ?? a['hermes.gateway_state'] ?? 'unknown').toLowerCase()
    const fatal = Number(a['hermes.fatal_platform_count'] ?? 0) > 0
    const attention = down.has(now) ? 'urgent' : healthy.has(now) && !fatal ? 'none' : 'attention'
    return base(
      'agent.health',
      `agent:${slug(name)}`,
      attention,
      `${name} gateway ${now}${fatal ? ', a platform failed' : ''}`,
      keep(a, [
        ['hermes.old_state', 'from'],
        ['hermes.exit_reason', 'exitReason'],
        ['hermes.version', 'version'],
        ['hermes.active_agents', 'activeAgents'],
      ]),
      state(now),
      name,
    )
  }
  if (r.type === 'span' && r.name === 'hermes.gateway_diagnostic') {
    const severity = String(a['hermes.severity'] ?? 'warning').toLowerCase()
    if (!['error', 'critical', 'fatal'].includes(severity)) return null
    const name = String(a['hermes.name'] ?? r.service),
      subsystem = String(a['hermes.subsystem'] ?? 'gateway')
    return base(
      'agent.diagnostic',
      `agent:${slug(name)}:${slug(subsystem)}`,
      severity === 'error' ? 'attention' : 'urgent',
      `${name} ${subsystem}: ${a['hermes.error_class'] ?? 'error'}`,
      keep(a, [
        ['hermes.error_code', 'errorCode'],
        ['hermes.platform', 'platform'],
        ['hermes.version', 'version'],
      ]),
      state(a['hermes.error_class']),
      name,
    )
  }
  if (r.type === 'span' && r.name === 'hermes.cron_execution') {
    const status = String(a['hermes.status'] ?? 'unknown').toLowerCase(),
      job = String(a['hermes.job_key'] ?? 'job')
    return base(
      'agent.cron',
      `cron:${slug(job)}`,
      failed.has(status) ? 'attention' : 'none',
      `${r.service} cron ${job} ${status}${a['hermes.error_class'] ? `: ${a['hermes.error_class']}` : ''}`,
      keep(a, [
        ['hermes.duration_ms', 'durationMs'],
        ['hermes.delivery_outcome', 'delivery'],
      ]),
      state(status),
    )
  }
  if (r.type === 'span' && (a['gen_ai.operation.name'] === 'invoke_agent' || r.name.startsWith('invoke_agent'))) {
    const agent = String(a['gen_ai.agent.name'] ?? r.service),
      error = r.status === 2 || a['error.type'] !== undefined
    return base(
      'agent.run',
      `agent:${slug(agent)}`,
      error ? 'attention' : 'none',
      error ? `${agent} run failed: ${a['error.type'] ?? 'error'}` : `${agent} run finished`,
      keep(a, [
        ['gen_ai.request.model', 'model'],
        ['error.type', 'errorType'],
        ['gen_ai.usage.input_tokens', 'inputTokens'],
        ['gen_ai.usage.output_tokens', 'outputTokens'],
      ]),
      error ? 'failed' : 'ok',
      agent,
    )
  }
  if (r.type === 'log') {
    const error =
      r.severity >= 17 || /(^|[._])(api_)?error$/.test(r.name) || a.success === false || a.success === 'false'
    if (!error || !r.name) return null
    return base(
      'agent.error',
      `agent:${slug(r.service)}:${slug(r.name)}`,
      'attention',
      `${r.service}: ${r.name}${a.status_code ? ` (${a.status_code})` : ''}${a['error.type'] ? `: ${a['error.type']}` : ''}`,
      keep(a, [
        ['status_code', 'statusCode'],
        ['error.type', 'errorType'],
        ['model', 'model'],
        ['tool_name', 'tool'],
      ]),
      'error',
    )
  }
  return null
}

/** Signals for one OTLP request body; the latest per kind and subject wins, so a burst is one change. */
export function signalsFrom(body: Json, agents: Record<string, string> = {}): Signal[] {
  const latest = new Map<string, Signal>()
  for (const r of records(body)) {
    const signal = toSignal(r, agents)
    if (!signal) continue
    const key = `${signal.kind}|${signal.subject}`,
      seen = latest.get(key)
    if (!seen || seen.occurredAt <= signal.occurredAt) latest.set(key, signal)
  }
  return [...latest.values()]
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.TIMELINE_OTEL_PORT ?? 4318)
  // Optional `{"service or agent name": "<agent uuid>"}` so a signal names the agent it is about.
  const agents = JSON.parse(process.env.TIMELINE_OTEL_AGENTS ?? '{}') as Record<string, string>
  const server = createServer((request, response) => {
    const route = request.url?.split('?')[0]
    if (request.method !== 'POST' || (route !== '/v1/traces' && route !== '/v1/logs')) {
      response.writeHead(404).end()
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 4 * 1024 * 1024) request.destroy()
      else chunks.push(chunk)
    })
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks),
          json = String(request.headers['content-type'] ?? '').includes('json')
        const body = json
          ? (JSON.parse(raw.toString('utf8')) as Json)
          : route === '/v1/traces'
            ? decodeTraces(raw)
            : decodeLogs(raw)
        for (const signal of signalsFrom(body, agents)) process.stdout.write(`${JSON.stringify(signal)}\n`)
        // An empty success tells the exporter everything was accepted, in its own encoding.
        response.writeHead(200, { 'content-type': json ? 'application/json' : 'application/x-protobuf' })
        response.end(json ? '{}' : Buffer.alloc(0))
      } catch (error) {
        console.error(`otel: refused a request: ${(error as Error).message}`)
        response.writeHead(400).end()
      }
    })
  })
  server.listen(port, '127.0.0.1', () => console.error(`otel: listening on http://127.0.0.1:${port} (traces, logs)`))
}
