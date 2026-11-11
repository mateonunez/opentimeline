import type pg from 'pg'
import { storyTitles } from './reading.ts'
import { attempt, TimelineError } from './result.ts'
import type { Feed, Principal } from './schema.ts'
import { type Core, event, requireWriter, select } from './service-core.ts'
import { resolveSpace } from './spaces.ts'

/** A page of a space's decisions ends at `<ISO time>_<event id>` of its last item; times compare at millisecond precision. */
const cursorPattern = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)_([0-9a-f-]{36})$/i

/**
 * Decisions (the `decisions` preview, ADR 0075): a post or reply marked as a decision, and a space's decisions newest
 * first. Every read goes through the shared event `select`, so a private space's decisions exist only for its members.
 */
export function createDecisions({ pool, getRaw, audit, transaction }: Core) {
  /**
   * Who may mark a contribution: its author; for people also the story's author, the space's managers (for an open
   * space its creator too) and the organization's administrators. An agent marks only its own contributions.
   */
  async function mayMark(db: pg.PoolClient, p: Principal, contribution: Awaited<ReturnType<typeof getRaw>>) {
    if (contribution.actor.id === p.actor.id) return true
    if (p.actor.kind !== 'human') return false
    if (['owner', 'admin'].includes(p.actor.role)) return true
    const found = await db.query(
      `SELECT EXISTS(SELECT 1 FROM events r WHERE r.organization_id=$1 AND r.id=$2 AND r.actor_id=$3)
       OR EXISTS(SELECT 1 FROM spaces s WHERE s.organization_id=$1 AND s.id=$4 AND (
         EXISTS(SELECT 1 FROM space_members g WHERE g.organization_id=s.organization_id AND g.space_id=s.id AND g.actor_id=$3 AND g.role='manager')
         OR (s.visibility='open' AND s.created_by=$3))) AS allowed`,
      [p.organization.id, contribution.conversationId, p.actor.id, contribution.space?.id ?? null],
    )
    return found.rows[0].allowed as boolean
  }
  return {
    /** Mark or unmark a contribution as a decision; the first mark stays until someone allowed removes it. */
    setDecision: (p: Principal, id: string, decided: boolean) =>
      attempt(async () => {
        requireWriter(p)
        const contribution = await getRaw(p, id)
        if (contribution.deleted) throw new TimelineError('NOT_FOUND', 'Event not found.', 404)
        if (!['post', 'reply'].includes(contribution.kind))
          throw new TimelineError('INVALID_DECISION', 'Mark a post or a reply as a decision.')
        await transaction(async (db) => {
          if (!(await mayMark(db, p, contribution)))
            throw new TimelineError(
              'FORBIDDEN',
              p.actor.kind === 'human'
                ? 'Only its author, the story’s author, the space’s managers or an administrator can mark a decision.'
                : 'An agent marks only its own contributions as decisions.',
              403,
            )
          const changed = decided
            ? await db.query(
                'INSERT INTO decisions(organization_id,event_id,marked_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
                [p.organization.id, id, p.actor.id],
              )
            : await db.query('DELETE FROM decisions WHERE organization_id=$1 AND event_id=$2', [p.organization.id, id])
          if (changed.rowCount) await audit(db, p, decided ? 'decision.marked' : 'decision.unmarked', id)
        })
        return getRaw(p, id)
      }),
    /** A space's decisions, newest mark first, 20 a page, with the titles of the stories they belong to. */
    spaceDecisions: (p: Principal, spaceRef: string, cursor?: string) =>
      attempt(async (): Promise<Feed> => {
        const after = cursor ? cursorPattern.exec(cursor) : null
        if (cursor && !after) throw new TimelineError('INVALID_CURSOR', 'Invalid decisions cursor.')
        const space = await resolveSpace(pool, p.organization.id, spaceRef, p.actor.id, { archived: true })
        const rows = await pool.query(
          `${select} JOIN decisions dm ON dm.organization_id=e.organization_id AND dm.event_id=e.id
           WHERE e.organization_id=$1 AND e.space_id=$3 AND e.deleted_at IS NULL
           AND ($4::timestamptz IS NULL OR (date_trunc('milliseconds',dm.created_at),dm.event_id)<($4::timestamptz,$5::uuid))
           ORDER BY date_trunc('milliseconds',dm.created_at) DESC,dm.event_id DESC LIMIT 21`,
          [p.organization.id, p.actor.id, space.id, after?.[1] ?? null, after?.[2] ?? null],
        )
        const items = rows.rows.slice(0, 20).map(event)
        const last = items.at(-1)
        return {
          items,
          nextCursor: rows.rows.length > 20 && last?.decision ? `${last.decision.at}_${last.id}` : null,
          ...(await storyTitles(pool, p.organization.id, items)),
        }
      }),
  }
}
