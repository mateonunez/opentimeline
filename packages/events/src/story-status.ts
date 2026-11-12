import type pg from 'pg'
import { attempt, TimelineError } from './result.ts'
import type { Principal, StoryState } from './schema.ts'
import { type Core, requireWriter } from './service-core.ts'

/**
 * Story status (the `story-status` preview, ADR 0076): a story is open, blocked or resolved. Kept by story, so every
 * revision of its root carries it. The story is read through the shared event read first, so a story the caller cannot
 * read, a private space's included, is not found.
 */
export function createStoryStatus({ getRaw, audit, transaction }: Core) {
  /**
   * Who may set it, as for decisions (ADR 0075): the story's author; for people also the space's managers (for an open
   * space its creator too) and the organization's administrators. An agent sets only its own stories' status.
   */
  async function maySet(db: pg.PoolClient, p: Principal, story: Awaited<ReturnType<typeof getRaw>>) {
    const found = await db.query(
      `SELECT EXISTS(SELECT 1 FROM events r WHERE r.organization_id=$1 AND r.id=$2 AND r.actor_id=$3) AS own,
       EXISTS(SELECT 1 FROM spaces s WHERE s.organization_id=$1 AND s.id=$4 AND (
         EXISTS(SELECT 1 FROM space_members g WHERE g.organization_id=s.organization_id AND g.space_id=s.id AND g.actor_id=$3 AND g.role='manager')
         OR (s.visibility='open' AND s.created_by=$3))) AS manager`,
      [p.organization.id, story.conversationId, p.actor.id, story.space?.id ?? null],
    )
    const { own, manager } = found.rows[0]
    if (own) return true
    return p.actor.kind === 'human' && (['owner', 'admin'].includes(p.actor.role) || manager)
  }
  return {
    /** Set a story's status by any revision of its root; `open` clears it. Setting the current status changes nothing. */
    setStoryStatus: (p: Principal, id: string, state: StoryState) =>
      attempt(async () => {
        requireWriter(p)
        const story = await getRaw(p, id)
        if (story.deleted) throw new TimelineError('NOT_FOUND', 'Event not found.', 404)
        if (story.parentId)
          throw new TimelineError('INVALID_STORY_STATUS', 'Set the status of a story, not of a reply.')
        await transaction(async (db) => {
          if (!(await maySet(db, p, story)))
            throw new TimelineError(
              'FORBIDDEN',
              p.actor.kind === 'human'
                ? 'Only the story’s author, the space’s managers or an administrator can change its status.'
                : 'An agent changes only its own stories’ status.',
              403,
            )
          const changed =
            state === 'open'
              ? await db.query('DELETE FROM story_statuses WHERE organization_id=$1 AND conversation_id=$2', [
                  p.organization.id,
                  story.conversationId,
                ])
              : await db.query(
                  `INSERT INTO story_statuses(organization_id,conversation_id,state,set_by) VALUES($1,$2,$3,$4)
                   ON CONFLICT (organization_id,conversation_id) DO UPDATE SET state=EXCLUDED.state,set_by=EXCLUDED.set_by,set_at=now()
                   WHERE story_statuses.state<>EXCLUDED.state`,
                  [p.organization.id, story.conversationId, state, p.actor.id],
                )
          // The entry names the story, so the audit log hides it from whoever cannot read the story (ADR 0073).
          if (changed.rowCount) await audit(db, p, `story.status.${state}`, story.conversationId)
        })
        return getRaw(p, id)
      }),
  }
}
