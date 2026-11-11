import type pg from 'pg'
import { attempt, TimelineError } from './result.ts'
import type { PersonalRelevance, Principal, RelevanceValue } from './schema.ts'
import { visible } from './service-core.ts'

export function createRelevance(pool: pg.Pool) {
  async function conversation(p: Principal, id: string): Promise<string> {
    const rows = await pool.query(
      `SELECT e.conversation_id FROM events e JOIN memberships m ON m.organization_id=e.organization_id
       AND m.actor_id=$2 AND m.active WHERE e.organization_id=$1 AND e.id=$3 AND ${visible('e', '$2')}`,
      [p.organization.id, p.actor.id, id],
    )
    if (!rows.rowCount) throw new TimelineError('NOT_FOUND', 'Event not found.', 404)
    return rows.rows[0].conversation_id
  }
  return {
    relevance: (p: Principal, id: string) =>
      attempt(async (): Promise<PersonalRelevance> => {
        const conversationId = await conversation(p, id)
        const rows = await pool.query(
          'SELECT relevance,relevance_updated_at FROM conversation_states WHERE organization_id=$1 AND actor_id=$2 AND conversation_id=$3',
          [p.organization.id, p.actor.id, conversationId],
        )
        const row = rows.rows[0]
        return {
          conversationId,
          value: row?.relevance ?? null,
          updatedAt: row?.relevance_updated_at?.toISOString() ?? null,
        }
      }),
    setRelevance: (p: Principal, id: string, value: RelevanceValue) =>
      attempt(async (): Promise<PersonalRelevance> => {
        const conversationId = await conversation(p, id)
        const params = [p.organization.id, p.actor.id, conversationId]
        if (value === null) {
          await pool.query(
            'UPDATE conversation_states SET relevance=NULL,relevance_updated_at=NULL WHERE organization_id=$1 AND actor_id=$2 AND conversation_id=$3',
            params,
          )
          return { conversationId, value: null, updatedAt: null }
        }
        const rows = await pool.query(
          `INSERT INTO conversation_states(organization_id,actor_id,conversation_id,relevance,relevance_updated_at)
           VALUES($1,$2,$3,$4,now()) ON CONFLICT(organization_id,actor_id,conversation_id) DO UPDATE
           SET relevance=excluded.relevance,relevance_updated_at=CASE WHEN conversation_states.relevance=excluded.relevance
           THEN conversation_states.relevance_updated_at ELSE excluded.relevance_updated_at END RETURNING relevance_updated_at`,
          [...params, value],
        )
        return { conversationId, value, updatedAt: rows.rows[0].relevance_updated_at.toISOString() }
      }),
  }
}
