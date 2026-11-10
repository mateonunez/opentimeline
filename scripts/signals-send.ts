import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { renewTokenFile } from '@opentimeline/events/credential'

type Post = (batch: unknown[]) => Promise<{ status: number; code?: string }>
const idle = Symbol('idle')
/**
 * Report signals read one JSON object per line (ADR 0031). Lines go out in batches of up to 50, or as soon as the
 * input pauses, so a live tail reaches Needs you within a second. A refused batch is logged and skipped; a rate
 * limit or an unreachable API keeps the batch and waits, so nothing is lost while Timeline restarts.
 */
export async function sendSignals(
  lines: AsyncIterable<string>,
  post: Post,
  options: { wait?: (ms: number) => Promise<unknown>; pauseMs?: number; log?: (line: string) => void } = {},
) {
  const wait = options.wait ?? sleep
  const log = options.log ?? ((line: string) => console.error(line))
  let batch: unknown[] = []
  let sent = 0
  const flush = async () => {
    for (let delay = 1000; batch.length; delay = Math.min(delay * 2, 60000)) {
      const result = await post(batch).catch(() => ({ status: 0, code: 'UNREACHABLE' }))
      if (result.status === 201) {
        sent += batch.length
        batch = []
      } else if (result.status === 429 || result.status === 0 || result.status >= 500) {
        log(`signals: ${result.code ?? result.status}, retrying ${batch.length} in ${delay / 1000}s`)
        await wait(result.status === 429 ? 60000 : delay)
      } else {
        log(`signals: refused ${batch.length} (${result.code ?? result.status})`)
        batch = []
      }
    }
  }
  const iterator = lines[Symbol.asyncIterator]()
  let pending = iterator.next()
  for (;;) {
    const next = batch.length
      ? await Promise.race([pending, sleep(options.pauseMs ?? 500).then((): typeof idle => idle)])
      : await pending
    if (next === idle) {
      await flush()
      continue
    }
    if (next.done) break
    pending = iterator.next()
    if (!next.value.trim()) continue
    try {
      batch.push(JSON.parse(next.value))
    } catch {
      log('signals: skipped a line that is not JSON')
      continue
    }
    if (batch.length === 50) await flush()
  }
  await flush()
  return sent
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory] = process.argv.slice(2)
  if (!directory) throw new Error('Usage: pnpm signals:send .local/clients/<system> < signals.jsonl')
  const apiUrl = process.env.TIMELINE_API_URL ?? 'http://127.0.0.1:4431'
  const tokenFile = resolve(directory, 'token')
  let { token } = await renewTokenFile({ apiUrl, tokenFile })
  let renewedAt = Date.now()
  const post: Post = async (batch) => {
    if (Date.now() - renewedAt > 6 * 60 * 60 * 1000) {
      token = (await renewTokenFile({ apiUrl, tokenFile })).token
      renewedAt = Date.now()
    }
    const response = await fetch(new URL('/v1/signals', apiUrl), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ signals: batch }),
    })
    const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null
    return { status: response.status, code: body?.error?.code }
  }
  const sent = await sendSignals(createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY }), post)
  console.error(`signals: sent ${sent}`)
}
