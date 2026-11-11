import type pg from 'pg'
import { attempt, type Result, TimelineError } from './result.ts'
import type { Principal, Signal, SignalLookup, TimelineEvent } from './schema.ts'
import { visible } from './service-core.ts'

const refPattern = /^[a-z][a-z0-9._-]{0,47}:\S{1,200}$/
/**
 * The ref a URL names (ADR 0033): GitHub pull requests and issues share `github:owner/repo#n`, runs, releases,
 * commits and repositories have their own shape, and any other HTTP(S) URL is `url:host/path`.
 */
export function refOf(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  const path = parsed.pathname.replace(/\/+$/, '')
  const github =
    host === 'github.com' &&
    path.match(/^\/([\w.-]+)\/([\w.-]+)(?:\/(pull|issues|actions\/runs|releases\/tag|commit)\/([^/]+))?/)
  if (github) {
    const [, owner, repo, kind, id] = github
    const base = `github:${owner.toLowerCase()}/${repo.toLowerCase()}`
    if (!kind) return base
    if (kind === 'pull' || kind === 'issues') return /^\d+$/.test(id) ? `${base}#${id}` : base
    if (kind === 'commit') return `${base}@${id.slice(0, 12).toLowerCase()}`
    return `${base}/${kind === 'actions/runs' ? 'runs' : 'releases'}/${id}`
  }
  const ref = `url:${host}${path}`
  return ref.length <= 249 ? ref : null
}
/** What to look for in contributions: the ref itself and the URL forms that name it. */
export function refNeedles(ref: string): string[] {
  const github = ref.match(/^github:([\w.-]+)\/([\w.-]+)(?:(#)(\d+)|(@)([0-9a-f]{7,40})|\/(runs|releases)\/(.+))?$/)
  if (github) {
    const [, owner, repo, hash, number, at, sha, kind, id] = github
    const base = `github.com/${owner}/${repo}`
    if (hash) return [ref, `${base}/pull/${number}`, `${base}/issues/${number}`]
    if (at) return [ref, `${base}/commit/${sha}`]
    if (kind) return [ref, `${base}/${kind === 'runs' ? 'actions/runs' : 'releases/tag'}/${id}`]
    return [ref, base]
  }
  if (ref.startsWith('url:')) return [ref.slice(4)]
  return [ref]
}
// A needle matches as a whole token: pull/12 does not match pull/120, and lane:farm does not match xlane:farm.
const token = (needle: string) => `(?<![0-9A-Za-z_])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9A-Za-z_])`

export interface RefStory {
  ref: string
  contributions: TimelineEvent[]
  signals: Signal[]
  /** The latest signal per system and kind about this ref: its current state. */
  conditions: Signal[]
}
/** Everything about one ref (ADR 0033): the contributions that name it, and what systems observed about it. */
export function createRefs(
  pool: pg.Pool,
  getMany: (p: Principal, ids: string[]) => Promise<TimelineEvent[]>,
  signals: (p: Principal, query: SignalLookup) => Promise<Result<{ signals: Signal[] }>>,
) {
  return {
    about: (p: Principal, value: string) =>
      attempt(async (): Promise<RefStory> => {
        const ref = /^https?:\/\//i.test(value) ? refOf(value) : value
        if (!ref || !refPattern.test(ref))
          throw new TimelineError(
            'INVALID_REF',
            'Use a ref such as github:owner/repo#12 or lane:farm, or an HTTP(S) URL.',
          )
        // shortcut: a case-insensitive regex scan of live contributions; an indexed ref table can replace it at scale.
        const [system, ...rest] = ref.split(':')
        const ids = await pool.query(
          `SELECT e.id FROM events e WHERE e.organization_id=$1 AND e.deleted_at IS NULL AND ${visible('e', '$5')}
             AND (e.content::text ~* ANY($2::text[]) OR e.presentation::text ~* ANY($2::text[])
               OR (e.origin->>'system'=$3 AND e.origin->>'externalId'=$4))
           ORDER BY e.sequence DESC LIMIT 50`,
          [p.organization.id, refNeedles(ref).map(token), system, rest.join(':'), p.actor.id],
        )
        const observed = await signals(p, { subject: ref, limit: 50 })
        if (!observed.ok) throw observed.error
        const conditions = new Map<string, Signal>()
        for (const s of observed.value.signals) {
          const key = `${s.system.id}:${s.kind}`
          const known = conditions.get(key)
          if (!known || s.occurredAt > known.occurredAt) conditions.set(key, s)
        }
        return {
          ref,
          contributions: await getMany(
            p,
            ids.rows.map((row) => row.id),
          ),
          signals: observed.value.signals,
          conditions: [...conditions.values()],
        }
      }),
  }
}
