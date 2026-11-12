import type pg from 'pg'
import { attempt, TimelineError } from './result.ts'
import {
  type AttentionAck,
  type AttentionItem,
  admission,
  deploymentTier,
  type Principal,
  redactLeaks,
  type Signal,
  type SignalLookup,
  type SignalWrite,
  signalIssue,
} from './schema.ts'
import { inTimeline } from './service-core.ts'

type Transaction = <T>(fn: (db: pg.PoolClient) => Promise<T>) => Promise<T>
/** Per reporting system; a burst above it is refused, not queued. */
export const signalsPerHour = admission.signalsPerSystemHour
const columns = `s.id,s.sequence::text,s.system_id,sys.name AS system_name,s.agent_id,ag.name AS agent_name,s.kind,s.subject,
  s.state,s.attention,s.summary,s.url,s.attributes,s.occurred_at,s.received_at`
const from = `FROM system_signals s JOIN actors sys ON sys.id=s.system_id LEFT JOIN actors ag ON ag.id=s.agent_id`

function signal(row: Record<string, unknown>): Signal {
  return {
    id: row.id as string,
    sequence: row.sequence as string,
    system: { id: row.system_id as string, name: row.system_name as string },
    ...(row.agent_id ? { agent: { id: row.agent_id as string, name: row.agent_name as string } } : {}),
    kind: row.kind as string,
    subject: row.subject as string,
    ...(row.state ? { state: row.state as string } : {}),
    attention: row.attention as Signal['attention'],
    summary: row.summary as string,
    ...(row.url ? { url: row.url as string } : {}),
    attributes: row.attributes as Signal['attributes'],
    occurredAt: (row.occurred_at as Date).toISOString(),
    receivedAt: (row.received_at as Date).toISOString(),
  }
}

/** Signals (ADR 0031): systems report what they observed; people read them and see what needs them. */
export function createSignals(pool: pg.Pool, transaction: Transaction) {
  return {
    reportSignals: (p: Principal, signals: SignalWrite[]) =>
      attempt(() =>
        transaction(async (db) => {
          const responsible = p.actor.agent?.responsible.id
          if (p.actor.kind !== 'agent' || !responsible || !p.credential?.scopes?.includes('signal'))
            throw new TimelineError(
              'FORBIDDEN',
              'Only a system identity whose credential has the signal scope can report signals.',
              403,
            )
          for (const s of signals) {
            const issue = signalIssue(s)
            if (issue) throw new TimelineError('INVALID_SIGNAL', issue)
          }
          // Serializes this system's reports so the hourly budget holds under concurrency.
          await db.query('SELECT 1 FROM memberships WHERE organization_id=$1 AND actor_id=$2 FOR UPDATE', [
            p.organization.id,
            p.actor.id,
          ])
          const agents = [...new Set(signals.flatMap((s) => (s.agentId ? [s.agentId] : [])))]
          if (agents.length) {
            // A system may only name agents its own responsible person operates.
            const known = await db.query(
              'SELECT actor_id FROM memberships WHERE organization_id=$1 AND actor_id=ANY($2::uuid[]) AND responsible_actor_id=$3',
              [p.organization.id, agents, responsible],
            )
            if (known.rowCount !== agents.length)
              throw new TimelineError(
                'UNKNOWN_AGENT',
                'A signal can only name an agent operated by this system’s responsible person.',
              )
          }
          const recent = await db.query(
            "SELECT count(*)::int AS n FROM system_signals WHERE organization_id=$1 AND system_id=$2 AND received_at>now()-interval '1 hour'",
            [p.organization.id, p.actor.id],
          )
          if (recent.rows[0].n + signals.length > signalsPerHour)
            throw new TimelineError(
              'SIGNAL_LIMIT',
              `A system can report at most ${signalsPerHour} signals an hour. Send only changes of state.`,
              429,
            )
          // Leak guard (ADR 0034): a machine cannot rewrite what it saw, so secrets are redacted on every
          // deployment and private data wherever Timeline is shared.
          const redact = (text: string) =>
            redactLeaks(text, deploymentTier() === 'local' ? ['secret'] : ['secret', 'private'])
          const accepted: { id: string; sequence: string; duplicate: boolean }[] = []
          for (const s of signals) {
            const inserted = await db.query(
              `INSERT INTO system_signals(organization_id,id,system_id,responsible_id,agent_id,kind,subject,state,attention,summary,url,attributes,occurred_at)
               VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(organization_id,id) DO NOTHING RETURNING sequence::text`,
              [
                p.organization.id,
                s.id,
                p.actor.id,
                responsible,
                s.agentId ?? null,
                s.kind,
                s.subject,
                s.state ?? null,
                s.attention,
                redact(s.summary.trim()),
                s.url ?? null,
                JSON.stringify(
                  Object.fromEntries(
                    Object.entries(s.attributes ?? {}).map(([k, v]) => [k, typeof v === 'string' ? redact(v) : v]),
                  ),
                ),
                s.occurredAt,
              ],
            )
            if (inserted.rowCount) {
              accepted.push({ id: s.id, sequence: inserted.rows[0].sequence, duplicate: false })
              continue
            }
            // A retried ID is a duplicate only for the system that first reported it.
            const existing = await db.query(
              'SELECT sequence::text,system_id FROM system_signals WHERE organization_id=$1 AND id=$2',
              [p.organization.id, s.id],
            )
            if (existing.rows[0]?.system_id !== p.actor.id)
              throw new TimelineError('SIGNAL_CONFLICT', 'Another system already reported this signal ID.', 409)
            accepted.push({ id: s.id, sequence: existing.rows[0].sequence, duplicate: true })
          }
          return { signals: accepted }
        }),
      ),
    signals: (p: Principal, query: SignalLookup) =>
      attempt(async () => {
        const limit = query.limit ?? 50
        const rows = await pool.query(
          `SELECT ${columns} ${from} WHERE s.organization_id=$1
             AND ($2::text IS NULL OR s.subject=$2) AND ($3::text IS NULL OR s.kind=$3) AND ($4::uuid IS NULL OR s.system_id=$4)
             AND ($5::bigint IS NULL OR s.sequence<$5) ORDER BY s.sequence DESC LIMIT $6`,
          [
            p.organization.id,
            query.subject ?? null,
            query.kind ?? null,
            query.systemId ?? null,
            query.cursor ?? null,
            limit + 1,
          ],
        )
        const page = rows.rows.slice(0, limit).map(signal)
        return { signals: page, nextCursor: rows.rows.length > limit ? page.at(-1)!.sequence : null }
      }),
    attention: (p: Principal) =>
      attempt(async (): Promise<{ items: AttentionItem[] }> => {
        // The latest signal per key is the condition; it needs this person while its attention is set and it is
        // newer than their ACK. Only the 30-day window is read, as maintenance removes older signals.
        const rows = await pool.query(
          `WITH latest AS (
             SELECT DISTINCT ON (s.system_id,s.kind,s.subject) s.* FROM system_signals s
             WHERE s.organization_id=$1 AND s.responsible_id=$2 AND s.received_at>now()-interval '30 days'
             ORDER BY s.system_id,s.kind,s.subject,s.occurred_at DESC,s.sequence DESC)
           SELECT ${columns},(SELECT count(*)::int FROM system_signals x WHERE x.organization_id=$1 AND x.system_id=s.system_id
               AND x.kind=s.kind AND x.subject=s.subject AND x.attention<>'none'
               AND x.sequence>COALESCE(a.through_sequence,0)) AS pending
           FROM latest s JOIN actors sys ON sys.id=s.system_id LEFT JOIN actors ag ON ag.id=s.agent_id
           LEFT JOIN attention_acks a ON a.organization_id=$1 AND a.actor_id=$2 AND a.system_id=s.system_id
             AND a.kind=s.kind AND a.subject=s.subject
           WHERE s.attention<>'none' AND s.sequence>COALESCE(a.through_sequence,0)
           ORDER BY (s.attention='urgent') DESC,s.occurred_at DESC LIMIT 50`,
          [p.organization.id, p.actor.id],
        )
        const signals: AttentionItem[] = rows.rows.map((row) => ({ signal: signal(row), pending: row.pending }))
        // An agent's open Ask to this person (ADR 0039) sits after urgent signals: someone is waiting on an answer.
        const asks =
          p.actor.kind === 'human'
            ? await pool.query(
                `SELECT q.id,q.question_id,q.conversation_id,q.options,q.created_at,q.expires_at,
                   a.id AS requester_id,a.name AS requester_name,a.kind AS requester_kind,left(e.search_text,300) AS question
                 FROM ask_requests q
                 JOIN events e ON e.organization_id=q.organization_id AND e.id=q.question_id AND e.deleted_at IS NULL AND ${inTimeline('e')}
                 JOIN actors a ON a.id=q.requester_actor_id
                 WHERE q.organization_id=$1 AND q.target_actor_id=$2 AND q.state='queued' AND q.expires_at>now()
                 ORDER BY q.expires_at LIMIT 20`,
                [p.organization.id, p.actor.id],
              )
            : { rows: [] }
        const waiting: AttentionItem[] = asks.rows.map((row) => ({
          ask: {
            id: row.id,
            questionId: row.question_id,
            conversationId: row.conversation_id,
            requester: { id: row.requester_id, name: row.requester_name, kind: row.requester_kind },
            question: row.question,
            options: row.options,
            createdAt: (row.created_at as Date).toISOString(),
            expiresAt: (row.expires_at as Date).toISOString(),
          },
        }))
        const urgent = signals.filter((item) => 'signal' in item && item.signal.attention === 'urgent')
        return { items: [...urgent, ...waiting, ...signals.slice(urgent.length)] }
      }),
    acknowledgeAttention: (p: Principal, ack: AttentionAck) =>
      attempt(async () => {
        const seen = await pool.query(
          `INSERT INTO attention_acks(organization_id,actor_id,system_id,kind,subject,through_sequence)
           SELECT $1,$2,$3,$4,$5,$6 WHERE EXISTS(SELECT 1 FROM system_signals WHERE organization_id=$1 AND responsible_id=$2
             AND system_id=$3 AND kind=$4 AND subject=$5 AND sequence=$6)
           ON CONFLICT(organization_id,actor_id,system_id,kind,subject) DO UPDATE
             SET through_sequence=GREATEST(attention_acks.through_sequence,excluded.through_sequence),updated_at=now()
           RETURNING through_sequence::text`,
          [p.organization.id, p.actor.id, ack.systemId, ack.kind, ack.subject, ack.through],
        )
        if (!seen.rowCount) throw new TimelineError('NOT_FOUND', 'Signal not found.', 404)
        return { ...ack, through: seen.rows[0].through_sequence }
      }),
  }
}
