// Search evaluation (ADR 0055): recall@10 and MRR@10 of a query set against a running API, one result per story.
// The query set is private data ([{kind,q,expect:[conversationId]}]); keep it outside the repository.
// Usage: TIMELINE_TOKEN_FILE=… node scripts/search-eval.ts <queries.json> [api origin]
import { readFile } from 'node:fs/promises'

const [file, origin = 'http://127.0.0.1:4431'] = process.argv.slice(2)
if (!file || !process.env.TIMELINE_TOKEN_FILE)
  throw new Error('Usage: TIMELINE_TOKEN_FILE=… search-eval.ts <queries.json>')
const token = (await readFile(process.env.TIMELINE_TOKEN_FILE, 'utf8')).trim()
const queries: { kind: string; q: string; expect: string[] }[] = JSON.parse(await readFile(file, 'utf8'))
const byKind = new Map<string, { n: number; found: number; rr: number }>()
const misses: string[] = []
for (const { kind, q, expect } of queries) {
  const params = new URLSearchParams({ q, order: 'relevance', collapse: 'story', limit: '10' })
  const response = await fetch(`${origin}/v1/search?${params}`, { headers: { authorization: `Bearer ${token}` } })
  if (!response.ok) throw new Error(`${q}: HTTP ${response.status}`)
  const body = (await response.json()) as { items: { conversationId: string }[]; search: { mode?: string } }
  const rank = body.items.findIndex((item) => expect.includes(item.conversationId)) + 1
  const row = byKind.get(kind) ?? { n: 0, found: 0, rr: 0 }
  row.n++
  if (rank) {
    row.found++
    row.rr += 1 / rank
  } else misses.push(`${kind}: ${q}${body.search.mode ? ` (${body.search.mode})` : ''}`)
  byKind.set(kind, row)
}
const total = [...byKind.values()].reduce((a, r) => ({ n: a.n + r.n, found: a.found + r.found, rr: a.rr + r.rr }), {
  n: 0,
  found: 0,
  rr: 0,
})
console.table(
  Object.fromEntries(
    [...byKind, ['all', total] as const].map(([kind, r]) => [
      kind,
      { queries: r.n, 'recall@10': (r.found / r.n).toFixed(2), 'MRR@10': (r.rr / r.n).toFixed(2) },
    ]),
  ),
)
if (misses.length) console.log(`Not in the top 10:\n- ${misses.join('\n- ')}`)
